import type { Order } from "@/lib/db";
import type { ShipaParcelDraft } from "@/lib/shipaSettings";
import { z } from "zod";
import { supabase } from "@/integrations/supabase/clientRuntime";
import { readBoundedHttpErrorJson } from "@/lib/boundedHttpErrorJson";
import { isValidShipaOrderId } from "../../../supabase/functions/_shared/shipa-contract";
import { SHIPA_ADMIN_FUNCTION_NAME } from "@/lib/shipaAdmin";
type Parcel = ShipaParcelDraft & { count: 1 };
type ReviewConfirmation = {
  reviewReason: string;
  acknowledgePricing: boolean;
  packedConfirmed: true;
};

export function canReviewPacking(order: Pick<Order, "paymentStatus" | "orderStatus">) {
  return order.paymentStatus === "paid" &&
    order.orderStatus !== "cancelled" &&
    order.orderStatus !== "delivered" &&
    order.orderStatus !== "shipped";
}

export const packingReasonLabels = {
  catalog_missing: "A product is missing from the catalog.",
  catalog_price_mismatch: "A paid item price differs from the catalog.",
  item_total_mismatch: "An item total is inconsistent.",
  items_missing: "Order items are missing.",
  subtotal_mismatch: "The subtotal is inconsistent.",
  coupon_requires_review: "The coupon needs review.",
  discount_mismatch: "The discount needs review.",
  order_total_mismatch: "The order total is inconsistent.",
  unsupported_fee_or_tax: "The order includes an unsupported fee or tax.",
  unsupported_currency: "The order currency is unsupported.",
  destination_incomplete: "The order destination is incomplete. Correct it before booking.",
  origin_or_service_incomplete: "Complete the Shipa sandbox pickup and service settings.",
  parcel_incomplete: "Complete the parcel weight and dimensions.",
} as const;

const uuid = z.string().uuid();
const shipmentState = z.enum(["queued", "submitting", "created", "rejected", "needs_review", "unknown"]);
const nonBlankString = z.string().refine((value) => value.trim().length > 0);
const previewSchema = z.object({
  accepted: z.boolean(),
  reasons: z.array(z.custom<keyof typeof packingReasonLabels>((value) =>
    typeof value === "string" && Object.prototype.hasOwnProperty.call(packingReasonLabels, value)
  )),
  inputFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  settingsRevision: z.number().int().min(0).max(2147483647),
  destination: z.object({ city: nonBlankString, address: nonBlankString }).strict().optional(),
}).strict().refine(({ accepted, reasons, destination }) =>
  accepted === (reasons.length === 0) &&
  new Set(reasons).size === reasons.length &&
  (!accepted || destination !== undefined)
);

export type PackingPreview = z.infer<typeof previewSchema>;
export type PackingReceipt = {
  status: "created" | "uncertain" | "not_started";
  shipmentId?: string;
  reference?: string;
};

const success = z.object({ success: z.literal(true), data: z.unknown() }).strict();
const errorResponse = z.object({
  success: z.literal(false),
  error: z.object({
    code: z.string(),
    intent: z.object({ id: uuid, state: shipmentState }).strict().optional(),
  }),
});
const summary = z.object({
  shipmentId: uuid,
  environment: z.literal("sandbox"),
  orderId: uuid,
  state: shipmentState,
});
const createdSummary = z.object({
  shipmentId: uuid,
  state: z.literal("created"),
  shipaRef: z.string().refine(isValidShipaOrderId),
});
const createResponse = z.object({
  shipment: summary,
  dispatch: z.discriminatedUnion("status", [
    z.object({ status: z.literal("created"), code: z.literal("created"), summary: createdSummary }),
    z.object({ status: z.literal("not_started"), code: z.string() }),
    z.object({ status: z.literal("uncertain"), code: z.string() }),
    z.object({ status: z.literal("persistence_uncertain"), code: z.literal("persistence_uncertain") }),
  ]),
});

const refusalMessages = {
  conflict: "The order or Shipa settings changed. Review the parcel again before booking.",
  invalid_request: "Shipa refused the packing details. Check them and review again.",
  forbidden: "Your account cannot book a Shipa shipment.",
  unauthenticated: "Sign in again to book a Shipa shipment.",
  not_eligible: "This order is currently ineligible for sandbox booking.",
  not_found: "Shipa could not find the order or its settings.",
} as const;

async function invoke(body: object) {
  try {
    const { data, error } = await supabase.functions.invoke(SHIPA_ADMIN_FUNCTION_NAME, { body, timeout: 30_000 });
    if (!error) return data;
    if (error.context instanceof Response) return await readBoundedHttpErrorJson(error.context);
  } catch {
    return undefined;
  }
}

export async function previewPacking(orderId: string, parcel: Parcel): Promise<PackingPreview | null> {
  const raw = await invoke({ action: "shipment.preview", orderId, request: {
    environment: "sandbox", overrides: { parcel },
  } });
  const envelope = success.safeParse(raw);
  const preview = previewSchema.safeParse(envelope.success ? envelope.data.data : undefined);
  return preview.success ? preview.data : null;
}

export async function createPacking(
  orderId: string,
  parcel: Parcel,
  preview: PackingPreview,
  confirmation: ReviewConfirmation,
): Promise<{ receipt: PackingReceipt } | { refusal: string }> {
  const request = {
    environment: "sandbox",
    overrides: { parcel },
    expectedSettingsRevision: preview.settingsRevision,
    expectedInputFingerprint: preview.inputFingerprint,
    reviewReason: confirmation.reviewReason,
    acknowledgePricing: confirmation.acknowledgePricing,
    packedConfirmed: confirmation.packedConfirmed,
  };
  const raw = await invoke({ action: "shipment.create", orderId, request });
  const envelope = success.safeParse(raw);
  const result = createResponse.safeParse(envelope.success ? envelope.data.data : undefined);
  if (result.success && result.data.shipment.orderId === orderId) {
    const { dispatch, shipment } = result.data;
    if (dispatch.status === "created" && dispatch.summary.shipmentId === shipment.shipmentId) {
      return { receipt: { status: "created", shipmentId: shipment.shipmentId, reference: dispatch.summary.shipaRef } };
    }
    return { receipt: {
      status: dispatch.status === "not_started" ? "not_started" : "uncertain",
      shipmentId: shipment.shipmentId,
    } };
  }

  const problem = errorResponse.safeParse(raw);
  if (problem.success) {
    const { code, intent } = problem.data.error;
    if (intent) return { receipt: { status: "uncertain", shipmentId: intent.id } };
    if (Object.prototype.hasOwnProperty.call(refusalMessages, code)) {
      return { refusal: refusalMessages[code as keyof typeof refusalMessages] };
    }
  }
  return { receipt: { status: "uncertain" } };
}

export async function readPacking(orderId: string, shipmentId?: string) {
  if (!shipmentId) {
    try {
      const lookup = supabase.rpc.bind(supabase) as unknown as (
        name: "shipa_sandbox_dashboard", args: { _page: number; _search: string; _filter: "order" }
      ) => PromiseLike<{ data: unknown; error: unknown }>;
      const { data, error } = await lookup("shipa_sandbox_dashboard", {
        _page: 1, _search: orderId, _filter: "order",
      });
      const row = z.object({ rows: z.array(z.object({
        order_id: z.literal(orderId), shipment_id: uuid,
      })).length(1) }).safeParse(data);
      if (error || !row.success) return null;
      shipmentId = row.data.rows[0].shipment_id;
    } catch {
      return null;
    }
  }
  const raw = await invoke({ action: "shipment.read", shipmentId });
  const envelope = success.safeParse(raw);
  const result = summary.extend({
    shipaRef: createdSummary.shape.shipaRef.nullable(),
    attemptCount: z.number().int().nonnegative().optional(),
  })
    .safeParse(envelope.success ? envelope.data.data : undefined);
  if (!result.success || result.data.orderId !== orderId || result.data.shipmentId !== shipmentId) return null;
  if ((result.data.state === "created") !== (result.data.shipaRef !== null)) return null;
  return result.data;
}

const receiptSchema = z.object({
  status: z.enum(["created", "uncertain", "not_started"]),
  shipmentId: uuid.optional(),
  reference: createdSummary.shape.shipaRef.optional(),
});
const receipts = new Map<string, PackingReceipt | null>();
const receiptListeners = new Set<() => void>();

export function subscribePackingReceipts(listener: () => void) {
  receiptListeners.add(listener);
  return () => { receiptListeners.delete(listener); };
}
const receiptKey = (orderId: string) => `shipa.sandbox.packing.${orderId}`;

export function getPackingReceipt(orderId: string): PackingReceipt | null {
  if (receipts.has(orderId)) return receipts.get(orderId) ?? null;
  try {
    const raw = sessionStorage.getItem(receiptKey(orderId));
    const result = receiptSchema.safeParse(raw === null ? null : JSON.parse(raw));
    if (result.success && result.data.status) {
      const { status, shipmentId, reference } = result.data;
      const receipt = { status, shipmentId, reference };
      receipts.set(orderId, receipt);
      return receipt;
    }
  } catch {
    // Keep the in-memory lock when browser storage is unavailable.
  }
  return receipts.get(orderId) ?? null;
}

export function setPackingReceipt(orderId: string, receipt: PackingReceipt | null) {
  receipts.set(orderId, receipt);
  try {
    if (receipt) sessionStorage.setItem(receiptKey(orderId), JSON.stringify(receipt));
    else sessionStorage.removeItem(receiptKey(orderId));
  } catch {
    // The in-memory lock is already updated.
  }
  receiptListeners.forEach((listener) => listener());
}
