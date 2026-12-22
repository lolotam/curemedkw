// Shared logic to apply a resolved MyFatoorah payment outcome to an order.
// Used by both verify (callback) and webhook functions so downgrade-protection
// rules stay identical. Success is final and never overwritten.
import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { dispatchOrderNotifications } from "./confirmed-order.ts";
import { paymentAttestation, recordIntegrationPayment } from "./integration-payment.ts";
import { mapMyFatoorahStatus, type MappedStatus } from "./payment-status.ts";

export interface ResolvedDetails {
  invoiceId?: string | null;
  invoiceReference?: string | null;
  paymentId?: string | null;
  transactionId?: string | null;
  referenceId?: string | null;
  trackId?: string | null;
  paymentMethod?: string | null;
  cardBrand?: string | null;
  cardLast4?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

/** Extracts a tidy ResolvedDetails from a GET-payments or webhook Data object. */
export function extractDetails(data: unknown): ResolvedDetails {
  const d = (data ?? {}) as Record<string, any>;
  const invoice = d.Invoice ?? {};
  const txn = d.Transaction ?? {};
  const card = txn.Card ?? {};
  const error = txn.Error ?? {};
  const number: string = card.Number ?? "";
  const last4 = number ? number.replace(/[^0-9]/g, "").slice(-4) : null;
  return {
    invoiceId: invoice.Id ?? null,
    invoiceReference: invoice.Reference ?? null,
    paymentId: txn.PaymentId ?? null,
    transactionId: txn.Id ?? null,
    referenceId: txn.ReferenceId ?? null,
    trackId: txn.TrackId ?? null,
    paymentMethod: txn.PaymentMethod ?? null,
    cardBrand: card.Brand ?? null,
    cardLast4: last4,
    errorCode: error.Code || null,
    errorMessage: error.Message || null,
  };
}


export interface ApplyResult {
  mapped: MappedStatus;
  orderId: string;
  alreadyPaid: boolean;
  changed: boolean;
  /**
   * The order's payment status as the shared payment owner left it. This, not
   * the mapped provider answer, is the order's status: the owner keeps `paid`
   * whatever a later provider answer says.
   */
  paymentStatus: string;
}

/**
 * Applies the mapped status to the order row with downgrade protection.
 * `orderRow` must already be loaded (at least id + payment_status).
 */
export async function applyPaymentToOrder(
  admin: SupabaseClient,
  orderRow: { id: string; payment_status: string | null; order_status?: string | null },
  data: unknown,
): Promise<ApplyResult> {
  const mapped = mapMyFatoorahStatus(data);
  if (paymentAttestation(data).external_identifier !== orderRow.id) throw new Error("payment_order_mismatch");
  const receipt = await recordIntegrationPayment(admin, data, "verified_callback");
  if (!receipt) throw new Error("payment_receipt_missing");
  const alreadyPaid = orderRow.payment_status === "paid";
  if (receipt.payment_status === "paid") await dispatchOrderNotifications(admin, orderRow.id);
  return {
    mapped,
    orderId: orderRow.id,
    alreadyPaid,
    changed: receipt.changed === true,
    paymentStatus: String(receipt.payment_status),
  };
}

export { dispatchOrderNotifications };

/** Find an order by any of the known MyFatoorah references. */
export async function findOrder(
  admin: SupabaseClient,
  opts: { paymentId?: string | null; invoiceId?: string | null; externalId?: string | null; orderId?: string | null },
) {
  const tryGet = async (col: string, value: string | null | undefined) => {
    if (!value) return null;
    const { data } = await admin.from("orders").select("*").eq(col, value).maybeSingle();
    return data ?? null;
  };
  return (
    (await tryGet("myfatoorah_payment_id", opts.paymentId)) ||
    (await tryGet("myfatoorah_invoice_id", opts.invoiceId)) ||
    (await tryGet("id", opts.externalId)) ||
    (await tryGet("id", opts.orderId))
  );
}
