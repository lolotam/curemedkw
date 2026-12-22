import { capturedHandlers, restoreServe } from "./_capture-serve.ts";
import "../../myfatoorah-webhook/index.ts";
import "../../verify-myfatoorah-payment/index.ts";
import { assertEquals } from "jsr:@std/assert@1.0.19";
import { createClient } from "npm:@supabase/supabase-js@2";
import { applyPaymentToOrder } from "../../_shared/apply-payment.ts";
import { readPaymentExpiryMinutes, paymentExpiryUtc } from "../../_shared/myfatoorah.ts";
import { buildPaymentStatusSignatureString } from "../../_shared/payment-security.ts";

const ORDER_ID = "87000000-0000-4000-8000-000000000001";
const OWNER_ID = "87000000-0000-4000-8000-000000000002";
const WEBHOOK_SECRET = "test-webhook-secret";
const RAW_PAID = {
  Invoice: { Id: "inv-1", ExternalIdentifier: ORDER_ID, Status: "PAID" },
  Transaction: { PaymentId: "pay-1", Status: "SUCCESS" },
  Amount: { BaseCurrency: "KWD", ValueInBaseCurrency: "10.000" },
};

async function signWebhook(data: unknown, secret = WEBHOOK_SECRET): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(buildPaymentStatusSignatureString(data)));
  let bin = "";
  for (const b of new Uint8Array(sig)) bin += String.fromCharCode(b);
  return btoa(bin);
}

function makeAdmin(paymentStatus: string) {
  return createClient("https://fixture.supabase.test", "fixture-key", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: async (input) => {
        const path = new URL(String(input)).pathname;
        if (path.endsWith("wa_find_canonical_payment_attempt")) {
          return Response.json({ state: "found", attempt_id: ORDER_ID, order_id: ORDER_ID });
        }
        if (path.endsWith("wa_record_provider_payment_outcome")) {
          return Response.json({
            outcome_id: ORDER_ID,
            owner_snapshot: {},
            changed: false,
            payment_status: paymentStatus,
            order_status: "confirmed",
            verification_pending: false,
          });
        }
        if (path.endsWith("oc_claim")) return Response.json(null);
        return Response.json(null);
      },
    },
  });
}

Deno.test("applyPaymentToOrder returns actual paymentStatus from payment owner (not hardcoded paid)", async () => {
  for (const status of ["paid", "refunded", "partially_refunded"]) {
    const res = await applyPaymentToOrder(
      makeAdmin(status),
      { id: ORDER_ID, payment_status: status },
      RAW_PAID,
    );
    assertEquals(res.paymentStatus, status);
  }
});

Deno.test("readPaymentExpiryMinutes and paymentExpiryUtc validate bounds and format UTC", () => {
  const origGet = Deno.env.get;
  try {
    Deno.env.get = () => "";
    assertEquals(readPaymentExpiryMinutes(), null);

    Deno.env.get = () => "30";
    assertEquals(readPaymentExpiryMinutes(), 30);

    assertEquals(
      paymentExpiryUtc(30, new Date("2026-12-22T16:00:00.123Z")),
      "2026-12-22T16:30:00Z",
    );
  } finally {
    Deno.env.get = origGet;
  }
});

const [webhookHandler, verifyHandler] = capturedHandlers();
restoreServe();

const EDGE_ENV: Record<string, string> = {
  SUPABASE_URL: "https://fixture.supabase.test",
  SUPABASE_SERVICE_ROLE_KEY: "fixture-service-role-key",
  MYFATOORAH_TOKEN: "fixture-token",
  MYFATOORAH_BASE_URL: "https://apitest.myfatoorah.com",
  MYFATOORAH_CURRENCY: "KWD",
  MYFATOORAH_COUNTRY_ISO: "KWT",
  APP_PUBLIC_URL: "https://curemed.test",
  MYFATOORAH_WEBHOOK_SECRET: WEBHOOK_SECRET,
  MYFATOORAH_MODE: "test",
};

Deno.test("myfatoorah-webhook handles 23505 duplicate, non-23505 error, and unbound processing_error", async () => {
  const handler = webhookHandler;
  const origEnv = Deno.env.get;
  const origFetch = globalThis.fetch;
  Deno.env.get = (name: string) => (name in EDGE_ENV ? EDGE_ENV[name] : origEnv(name));

  const sig = await signWebhook(RAW_PAID);
  const makeReq = () =>
    new Request("https://curemed.test/functions/v1/myfatoorah-webhook", {
      method: "POST",
      headers: { "Content-Type": "application/json", "myfatoorah-signature": sig },
      body: JSON.stringify({
        Event: { Name: "PAYMENT_STATUS_CHANGED", Code: 1, Reference: "ref-1" },
        Data: RAW_PAID,
      }),
    });

  try {
    const scenarios = [
      {
        name: "duplicate_23505",
        bound: true,
        orderExists: true,
        insertStatus: 409,
        insertBody: { code: "23505", message: "duplicate key" },
        expectedStatus: 200,
        expectedProcessed: true,
        expectedError: null,
      },
      {
        name: "storage_error_500",
        bound: true,
        orderExists: true,
        insertStatus: 500,
        insertBody: { code: "XX000", message: "disk full" },
        expectedStatus: 500,
        expectedProcessed: undefined,
        expectedError: null,
      },
      {
        name: "unbound_with_order",
        bound: false,
        orderExists: true,
        insertStatus: 201,
        insertBody: {},
        expectedStatus: 200,
        expectedProcessed: false,
        expectedError: "payment_unbound",
      },
      {
        name: "unbound_missing_order",
        bound: false,
        orderExists: false,
        insertStatus: 201,
        insertBody: {},
        expectedStatus: 200,
        expectedProcessed: false,
        expectedError: "order_not_found",
      },
    ];

    for (const s of scenarios) {
      let insertedRow: Record<string, unknown> | null = null;
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? "GET";
        if (url.pathname.endsWith("/rest/v1/orders") && method === "GET") {
          return Response.json(
            s.orderExists ? { id: ORDER_ID, order_number: "CM-1", payment_status: "pending_payment", order_status: "pending" } : null,
          );
        }
        if (url.pathname.endsWith("/rpc/wa_find_canonical_payment_attempt")) {
          return Response.json(s.bound ? { state: "found", attempt_id: ORDER_ID, order_id: ORDER_ID } : { state: "missing" });
        }
        if (url.pathname.endsWith("/rpc/wa_record_unbound_payment_status")) {
          return Response.json({ pending_id: ORDER_ID });
        }
        if (url.pathname.endsWith("/rpc/wa_record_provider_payment_outcome")) {
          return Response.json({
            outcome_id: ORDER_ID,
            owner_snapshot: {},
            changed: true,
            payment_status: "paid",
            order_status: "confirmed",
            verification_pending: false,
          });
        }
        if (url.pathname.endsWith("/rpc/oc_claim")) {
          return Response.json(null);
        }
        if (url.pathname.endsWith("/rest/v1/payment_events") && method === "POST") {
          insertedRow = init?.body ? JSON.parse(String(init.body)) : null;
          return Response.json(s.insertBody, { status: s.insertStatus });
        }
        return Response.json(null);
      };

      const res = await handler(makeReq());
      assertEquals(res.status, s.expectedStatus, s.name);
      const body = await res.json();
      if (s.expectedProcessed !== undefined) assertEquals(body.processed, s.expectedProcessed, s.name);
      if (s.expectedError !== null) {
        assertEquals(insertedRow?.["processing_error"], s.expectedError, s.name);
      }
    }
  } finally {
    Deno.env.get = origEnv;
    globalThis.fetch = origFetch;
  }
});

Deno.test("verify-myfatoorah-payment tolerates 23505 silently and logs non-23505 without failing verification", async () => {
  const handler = verifyHandler;
  const origEnv = Deno.env.get;
  const origFetch = globalThis.fetch;
  const origError = console.error;
  Deno.env.get = (name: string) => (name in EDGE_ENV ? EDGE_ENV[name] : origEnv(name));

  try {
    for (const errCase of [
      { code: "23505", status: 409, expectLog: false },
      { code: "XX000", status: 500, expectLog: true },
    ]) {
      const errors: string[] = [];
      console.error = (...args: unknown[]) => {
        errors.push(args.map(String).join(" "));
      };
      globalThis.fetch = async (input, init) => {
        const url = new URL(String(input));
        const method = init?.method ?? "GET";
        if (url.hostname === "apitest.myfatoorah.com") {
          return Response.json({ IsSuccess: true, Message: "ok", Data: RAW_PAID });
        }
        if (url.pathname.endsWith("/auth/v1/user")) {
          return Response.json({ id: OWNER_ID, email: "owner@example.test" });
        }
        if (url.pathname.endsWith("/rest/v1/orders") && method === "GET") {
          return Response.json({
            id: ORDER_ID,
            user_id: OWNER_ID,
            order_number: "CM-100",
            payment_status: "pending_payment",
            order_status: "pending",
          });
        }
        if (url.pathname.endsWith("/rpc/wa_find_canonical_payment_attempt")) {
          return Response.json({ state: "found", attempt_id: ORDER_ID, order_id: ORDER_ID });
        }
        if (url.pathname.endsWith("/rpc/wa_record_provider_payment_outcome")) {
          return Response.json({
            outcome_id: ORDER_ID,
            owner_snapshot: {},
            changed: true,
            payment_status: "paid",
            order_status: "confirmed",
            verification_pending: false,
          });
        }
        if (url.pathname.endsWith("/rpc/oc_claim")) {
          return Response.json(null);
        }
        if (url.pathname.endsWith("/rest/v1/payment_events") && method === "POST") {
          return Response.json({ code: errCase.code, message: "insert failed" }, { status: errCase.status });
        }
        return Response.json(null);
      };

      const res = await handler(
        new Request("https://curemed.test/functions/v1/verify-myfatoorah-payment", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer test-jwt" },
          body: JSON.stringify({ payment_id: "pay-1", order_id: ORDER_ID }),
        }),
      );
      assertEquals(res.status, 200);
      const body = await res.json();
      assertEquals(body.payment_status, "paid");
      const logged = errors.some((m) => m.includes("payment_event_storage_unavailable"));
      assertEquals(logged, errCase.expectLog, `code=${errCase.code}`);
    }
  } finally {
    Deno.env.get = origEnv;
    globalThis.fetch = origFetch;
    console.error = origError;
  }
});
