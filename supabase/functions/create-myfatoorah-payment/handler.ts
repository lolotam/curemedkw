// Create a MyFatoorah hosted payment page (v3) for an order.
//
// One hosted, multi-method invoice per payment attempt. The database claims the
// attempt and stores the exact request body before the first provider call, so
// a retry always replays that body under the same Idempotency-Key (MyFatoorah
// caches a key for 250 minutes). The logic lives here, separate from
// Deno.serve, so it can be exercised directly.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { z } from "npm:zod@3";
import { handleOptions, jsonError, jsonResponse } from "../_shared/cors.ts";
import { verifyGuestToken } from "../_shared/hash.ts";
import {
  getMyFatoorahConfig,
  myfatoorahRequest,
  MyFatoorahConfig,
  MyFatoorahError,
  paymentExpiryUtc,
  readPaymentExpiryMinutes,
} from "../_shared/myfatoorah.ts";
import { getAdminClient } from "../_shared/supabase-admin.ts";

export const BodySchema = z.object({
  order_id: z.string().uuid(),
  /**
   * The shopper's preference, accepted for older storefronts. It is recorded
   * on the attempt and never sent to MyFatoorah: the method is chosen on the
   * hosted page, so switching method never forks the invoice.
   */
  payment_method: z.enum(["KNET", "CARD", "APPLE_PAY", "GOOGLE_PAY"]).optional(),
  payment_session_token: z.string().min(8).max(200).optional(),
});

export interface HostedPaymentInput {
  orderId: string;
  /** Order total in KWD, read from the stored order. */
  amountKwd: number;
  customerName: string | null | undefined;
  customerEmail: string | null | undefined;
  redirectionUrl: string;
  currency: string;
  /** Fixed UTC instant (MyFatoorah v3 `PaymentExpiry`); omitted when null. */
  paymentExpiryUtc?: string | null;
}

/** The provider answer for a created hosted invoice. */
export interface CreatePaymentData {
  InvoiceId: string;
  PaymentId: string | null;
  PaymentURL: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Display name for the provider payload only. MyFatoorah v3 refuses a name
 * that contains "/" (seen for slash-separated family names), so runs of
 * whitespace and slashes become one space. The stored order row is never
 * changed. Returns null when nothing usable is left.
 */
export function providerCustomerName(name: string | null | undefined): string | null {
  const cleaned = String(name ?? "").replace(/[\s/]+/gu, " ").trim().slice(0, 100);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Builds the hosted-invoice request. `PaymentMethod` is absent from the result
 * (never null or undefined), which makes MyFatoorah return one payment page
 * with every method enabled on the account. The customer block carries the
 * name and email only.
 */
export function buildHostedPaymentRequest(input: HostedPaymentInput): Record<string, unknown> {
  const requestBody: Record<string, unknown> = {
    Order: {
      Amount: Number(input.amountKwd.toFixed(3)),
      Currency: input.currency,
      ExternalIdentifier: input.orderId,
    },
    UserDefinedField: input.orderId,
    NotificationOption: "LINK",
    IntegrationUrls: { Redirection: input.redirectionUrl },
  };
  if (input.paymentExpiryUtc) requestBody.PaymentExpiry = input.paymentExpiryUtc;
  const customer: Record<string, string> = {};
  const name = providerCustomerName(input.customerName);
  const email = String(input.customerEmail ?? "").trim();
  if (name) customer.Name = name;
  if (email) customer.Email = email;
  if (Object.keys(customer).length > 0) requestBody.Customer = customer;
  return requestBody;
}

/**
 * Reads the provider answer. A success without a usable invoice id and link
 * says nothing about what the provider created, so it is an uncertain outcome.
 */
export function readCreatedPayment(data: unknown): CreatePaymentData {
  const d = (data ?? {}) as Record<string, unknown>;
  const rawInvoice = d.InvoiceId ?? d.InvoiceID;
  const invoice = typeof rawInvoice === "number" || typeof rawInvoice === "string" ? String(rawInvoice).trim() : "";
  const paymentId = typeof d.PaymentId === "string" ? d.PaymentId.trim() : "";
  const url = typeof d.PaymentURL === "string" ? d.PaymentURL.trim() : "";
  if (!/^\S{1,200}$/.test(invoice) || !/^https?:\/\/\S+$/i.test(url)) {
    throw new MyFatoorahError("MyFatoorah returned no payable invoice", null, "uncertain");
  }
  return { InvoiceId: invoice, PaymentId: paymentId || null, PaymentURL: url };
}

/**
 * Exact money comparison in KWD without silent rounding: the candidate must
 * be a finite number that lands on the expected amount's whole fils — so
 * `21.2504` against `21.250` is refused, not rounded into agreement.
 */
function exactKwdMatches(candidate: unknown, expectedKwd: number): boolean {
  if (typeof candidate !== "number" || !Number.isFinite(candidate)) return false;
  const expectedFils = Math.round(expectedKwd * 1000);
  if (Math.abs(expectedKwd * 1000 - expectedFils) > 1e-6) return false;
  return Math.abs(candidate * 1000 - expectedFils) < 1e-6;
}

/**
 * True when a claimed request body charges exactly this order: the amount
 * and the currency stored on the attempt must match the order this request
 * already verified, and the external identifier must be present and equal —
 * a body that carries no identifier is never accepted — before any link
 * leaves the server and before any stored body is replayed to the provider.
 * The claim SQL enforces the same facts under a lock; this repeats them
 * defensively against the values read here.
 */
export function claimPayloadMatchesOrder(
  payload: unknown,
  orderId: string,
  amountKwd: number,
  currency: string,
): boolean {
  if (!isRecord(payload) || !isRecord(payload["Order"])) return false;
  const order = payload["Order"];
  if (!exactKwdMatches(order["Amount"], amountKwd)) return false;
  if (order["Currency"] !== currency) return false;
  return order["ExternalIdentifier"] === orderId;
}

/** A database refusal; `code` is the SQL message the payment RPC raised. */
export class PaymentRpcError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = "PaymentRpcError";
    this.code = code;
  }
}

async function paymentRpc(admin: SupabaseClient, name: string, args: Record<string, unknown>): Promise<unknown> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new PaymentRpcError(error.message || "payment_storage_unavailable");
  return data;
}

/** Refusals the shopper can act on. Anything else is an unexpected server error. */
const RPC_REFUSALS: Record<string, { status: number; message: string }> = {
  ordering_disabled: { status: 503, message: "Online ordering is temporarily unavailable." },
  checkout_superseded: { status: 409, message: "This checkout was replaced by a newer one. Please place the order again." },
  coupon_no_longer_valid: { status: 409, message: "The coupon is no longer valid. Please review your order and confirm the new total." },
  payment_order_missing: { status: 404, message: "Order not found." },
  checkout_amount_mismatch: { status: 400, message: "Order amount could not be verified." },
  checkout_total_not_positive: { status: 400, message: "Invalid order amount." },
};

const ORDER_REFUSALS = {
  order_already_paid: { status: 409, message: "This order has already been paid." },
  order_cancelled: { status: 409, message: "This order has been cancelled." },
  verification_pending: { status: 409, message: "Your payment is being verified. Please check the order status." },
  checkout_superseded: { status: 409, message: "This checkout was replaced by a newer one. Please place the order again." },
  ordering_disabled: { status: 503, message: "Online ordering is temporarily unavailable." },
} as const;

function refusal(req: Request, code: keyof typeof ORDER_REFUSALS) {
  return jsonError(req, code, ORDER_REFUSALS[code].message, ORDER_REFUSALS[code].status);
}

/** Best effort: a failure to record an error must not hide the original one. */
async function recordPaymentError(
  admin: SupabaseClient,
  attemptId: string,
  claimToken: string,
  errorClass: "rejected_before_create" | "outcome_unknown",
) {
  try {
    await admin.rpc("checkout_record_payment_error", {
      p_attempt_id: attemptId,
      p_claim_token: claimToken,
      p_error_class: errorClass,
    });
  } catch { /* The attempt keeps its lease; the next claim replays or closes it. */ }
}

export interface CreatePaymentDependencies {
  admin: SupabaseClient;
  providerRequest: typeof myfatoorahRequest;
}

export async function handleCreatePayment(
  req: Request,
  deps: Partial<CreatePaymentDependencies> = {},
): Promise<Response> {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    if (req.method !== "POST") {
      console.error("create-myfatoorah-payment: method_not_allowed");
      return jsonError(req, "method_not_allowed", "Method not allowed.", 405);
    }

    let json: unknown;
    try {
      json = await req.json();
    } catch {
      json = undefined;
    }
    const parsed = BodySchema.safeParse(json);
    if (!parsed.success) {
      console.error("create-myfatoorah-payment: invalid_request_body");
      return jsonError(req, "invalid_request_body", "Invalid request body.", 400);
    }
    const { order_id, payment_method, payment_session_token } = parsed.data;

    const admin = deps.admin ?? getAdminClient();

    // A ministry hold has to stop money moving, not just hide the storefront.
    // A row already sitting in pending_payment would otherwise stay payable
    // through a stale link. Mirrors public.ecommerce_ordering_enabled(): only
    // an explicit false closes it. The database repeats this check.
    const { data: modeRow } = await admin
      .from("site_settings")
      .select("value")
      .eq("key", "ecommerce_mode")
      .maybeSingle();
    const ecommerceMode = (modeRow?.value ?? {}) as Record<string, unknown>;
    if (ecommerceMode.shoppingEnabled === false || ecommerceMode.checkoutEnabled === false) {
      console.error(`create-myfatoorah-payment: ordering_disabled order=${order_id}`);
      return jsonError(
        req,
        "ordering_disabled",
        "Online ordering is temporarily unavailable.",
        503,
      );
    }

    // Resolve caller identity (optional — supports guest orders).
    let callerId: string | null = null;
    const authHeader = req.headers.get("Authorization");
    if (authHeader?.startsWith("Bearer ")) {
      const token = authHeader.replace("Bearer ", "");
      const { data: userRes, error: userErr } = await admin.auth.getUser(token);
      if (!userErr && userRes?.user) {
        callerId = userRes.user.id;
      }
    }

    // Load order.
    const { data: order, error: orderErr } = await admin
      .from("orders")
      .select("*")
      .eq("id", order_id)
      .maybeSingle();
    if (orderErr) throw orderErr;
    if (!order) {
      console.error(`create-myfatoorah-payment: order_not_found order=${order_id}`);
      return jsonError(req, "order_not_found", "Order not found.", 404);
    }

    // Ownership: logged-in user must own the order; guest orders require a valid token.
    if (order.user_id) {
      if (!callerId || callerId !== order.user_id) {
        console.error(`create-myfatoorah-payment: unauthorized_order order=${order_id}`);
        return jsonError(
          req,
          "unauthorized_order",
          "You are not authorized to pay for this order.",
          403,
        );
      }
    } else {
      const tokenError = await verifyGuestToken(
        order.payment_session_token_hash,
        payment_session_token,
      );
      if (tokenError) {
        console.error(
          `create-myfatoorah-payment: invalid_guest_payment_token order=${order_id}`,
        );
        return jsonError(
          req,
          "invalid_guest_payment_token",
          tokenError ?? "Invalid payment session token.",
          403,
        );
      }
    }

    // The stored total is the amount charged. The database rebuilds it from the
    // order items and refuses the claim when the two disagree.
    const amount = Math.round(Number(order.total ?? 0) * 1000) / 1000;
    if (!Number.isFinite(amount) || amount <= 0) {
      console.error(
        `create-myfatoorah-payment: invalid_amount order=${order_id} amount=${amount}`,
      );
      return jsonError(req, "invalid_amount", "Invalid order amount.", 400);
    }

    // The fixed expiry is part of the stored request body, so every replay of
    // the attempt sends the same value. Unset: MyFatoorah's account default.
    let config: MyFatoorahConfig;
    let paymentExpiry: string | null = null;
    try {
      config = getMyFatoorahConfig();
      const expiryMinutes = readPaymentExpiryMinutes();
      if (expiryMinutes !== null) paymentExpiry = paymentExpiryUtc(expiryMinutes);
    } catch (error) {
      console.error(
        `create-myfatoorah-payment: missing_secret — ${(error as Error).message}`,
      );
      return jsonError(req, "missing_secret", "Payment provider is not configured.", 500);
    }
    const currency = config.currency;
    const redirection = config.appPublicUrl
      ? `${config.appPublicUrl}/payment/callback?order_id=${order_id}`
      : `${new URL(req.url).origin}/payment/callback?order_id=${order_id}`;

    const requestBody = buildHostedPaymentRequest({
      orderId: order_id,
      amountKwd: amount,
      customerName: order.customer_name,
      customerEmail: order.customer_email,
      redirectionUrl: redirection,
      currency,
      paymentExpiryUtc: paymentExpiry,
    });

    // The claim is one short transaction that ends before any provider call.
    const claimToken = crypto.randomUUID();
    let claim: unknown;
    try {
      claim = await paymentRpc(admin, "checkout_claim_payment", {
        p_order_id: order_id,
        p_requested_method: payment_method ?? null,
        p_claim_token: claimToken,
        p_request_payload: requestBody,
      });
    } catch (error) {
      const code = error instanceof PaymentRpcError ? error.code : "";
      const known = RPC_REFUSALS[code];
      if (!known) throw error;
      console.error(`create-myfatoorah-payment: ${code} order=${order_id}`);
      return jsonError(req, code, known.message, known.status);
    }
    if (!isRecord(claim) || typeof claim.state !== "string") throw new Error("payment_claim_invalid");

    switch (claim.state) {
      case "already_paid":
        return refusal(req, "order_already_paid");
      case "order_cancelled":
        return refusal(req, "order_cancelled");
      case "verification_pending":
        return refusal(req, "verification_pending");
      case "in_progress":
        return jsonError(
          req,
          "payment_creation_in_progress",
          "Payment setup is already in progress. Please try again in a moment.",
          409,
        );
      case "unresolved":
        // The outcome of an earlier request could not be proven. No new
        // invoice is opened automatically for this order.
        console.error(`create-myfatoorah-payment: payment_creation_unresolved order=${order_id}`);
        return jsonError(
          req,
          "payment_creation_unresolved",
          "We could not confirm the payment setup for this order. Please contact support.",
          409,
        );
      case "ready":
        if (typeof claim.payment_url !== "string" || !claim.payment_url) throw new Error("payment_claim_invalid");
        // The stored attempt must charge exactly the order this request read:
        // the amount and the currency the claim returned are verified on their
        // own, and its stored body — returned on this path too — must match as
        // well. Any absence or mismatch refuses the link: no payment URL
        // leaves and no new invoice is opened instead.
        if (!exactKwdMatches(claim.amount, amount) || claim.currency !== currency) {
          console.error(`create-myfatoorah-payment: checkout_amount_mismatch order=${order_id}`);
          return jsonError(
            req,
            "checkout_amount_mismatch",
            RPC_REFUSALS.checkout_amount_mismatch.message,
            RPC_REFUSALS.checkout_amount_mismatch.status,
          );
        }
        if (
          claim.request_payload !== undefined
          && claim.request_payload !== null
          && !claimPayloadMatchesOrder(claim.request_payload, order_id, amount, currency)
        ) {
          console.error(`create-myfatoorah-payment: checkout_amount_mismatch order=${order_id}`);
          return jsonError(
            req,
            "checkout_amount_mismatch",
            RPC_REFUSALS.checkout_amount_mismatch.message,
            RPC_REFUSALS.checkout_amount_mismatch.status,
          );
        }
        return jsonResponse(req, {
          success: true,
          order_id,
          invoice_id: claim.invoice_id ?? null,
          payment_url: claim.payment_url,
          payment_status: "pending_payment",
        });
      case "created":
      case "replay":
        break;
      default:
        throw new Error("payment_claim_invalid");
    }

    const attemptId = String(claim.attempt_id ?? "");
    const idempotencyKey = String(claim.idempotency_key ?? "");
    if (!attemptId || !idempotencyKey || !isRecord(claim.request_payload)) {
      throw new Error("payment_claim_invalid");
    }
    // A stored body is only ever replayed when it charges exactly this
    // order: the amount, the currency and the external identifier must match
    // what this request already verified, or the attempt is refused instead
    // of forwarded.
    if (!claimPayloadMatchesOrder(claim.request_payload, order_id, amount, currency)) {
      console.error(`create-myfatoorah-payment: checkout_amount_mismatch order=${order_id}`);
      return jsonError(
        req,
        "checkout_amount_mismatch",
        RPC_REFUSALS.checkout_amount_mismatch.message,
        RPC_REFUSALS.checkout_amount_mismatch.status,
      );
    }
    const providerRequest = deps.providerRequest ?? myfatoorahRequest;
    try {
      // Always the stored body: the first call and every replay send identical JSON.
      const result = await providerRequest<unknown>(config, "/v3/payments", {
        method: "POST",
        body: claim.request_payload,
        idempotencyKey,
      });
      // An answer without a payable invoice throws a `MyFatoorahError` of kind
      // `uncertain`; the catch below records that once, like a failed call.
      const created = readCreatedPayment(result?.Data);
      const finished = await paymentRpc(admin, "checkout_finish_payment", {
        p_attempt_id: attemptId,
        p_claim_token: claimToken,
        p_result: {
          invoice_id: created.InvoiceId,
          payment_id: created.PaymentId,
          payment_url: created.PaymentURL,
          response: result,
        },
      });
      if (!isRecord(finished) || typeof finished.state !== "string") throw new Error("payment_finish_invalid");
      switch (finished.state) {
        case "ready":
          return jsonResponse(req, {
            success: true,
            order_id,
            invoice_id: created.InvoiceId,
            payment_url: created.PaymentURL,
            payment_status: "pending_payment",
          });
        // The order changed while the provider was answering: the invoice is
        // bound to its attempt, but no payable link leaves the server.
        case "already_paid":
          return refusal(req, "order_already_paid");
        case "order_cancelled":
          return refusal(req, "order_cancelled");
        case "verification_pending":
          return refusal(req, "verification_pending");
        case "checkout_superseded":
          return refusal(req, "checkout_superseded");
        case "ordering_disabled":
          return refusal(req, "ordering_disabled");
        default:
          throw new Error("payment_finish_invalid");
      }
    } catch (error) {
      if (error instanceof PaymentRpcError && (error.code === "checkout_claim_lost" || error.code === "checkout_invoice_conflict")) {
        // Another caller owns the attempt now, or the provider answered with a
        // different invoice. Its stored body is replayed by that caller.
        console.error(`create-myfatoorah-payment: ${error.code} order=${order_id}`);
        return jsonError(
          req,
          "payment_creation_in_progress",
          "Payment setup is already in progress. Please try again in a moment.",
          409,
        );
      }
      if (!(error instanceof MyFatoorahError)) throw error;
      const rejected = error.kind === "rejected";
      await recordPaymentError(admin, attemptId, claimToken, rejected ? "rejected_before_create" : "outcome_unknown");
      console.error(
        `create-myfatoorah-payment: myfatoorah_api_error order=${order_id} kind=${error.kind} msg=${error.message}`,
      );
      if (rejected) return jsonError(req, "myfatoorah_api_error", error.message, 502);
      // The attempt stays open with its key and body: the next attempt replays it.
      return jsonError(
        req,
        "payment_gateway_unreachable",
        "Payment gateway is unreachable. Please try again in a moment.",
        503,
      );
    }
  } catch (error) {
    console.error(
      "create-myfatoorah-payment: unhandled_error:",
      error instanceof Error ? error.message : String(error),
    );
    return jsonError(req, "unhandled_error", "Unexpected server error.", 500);
  }
}
