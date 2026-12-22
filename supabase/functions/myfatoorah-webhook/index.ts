// MyFatoorah Webhook v2 receiver (PAYMENT_STATUS_CHANGED).
// Public endpoint (verify_jwt = false) — secured via HMAC-SHA256 signature.
import { handleOptions, jsonError, jsonResponse } from "../_shared/cors.ts";
import { getAdminClient } from "../_shared/supabase-admin.ts";
import { getMyFatoorahConfig } from "../_shared/myfatoorah.ts";
import { verifyMyFatoorahSignature } from "../_shared/payment-security.ts";
import { recordIntegrationPayment } from "../_shared/integration-payment.ts";
import { mapMyFatoorahStatus } from "../_shared/payment-status.ts";
import { dispatchOrderNotifications, extractDetails, findOrder } from "../_shared/apply-payment.ts";

Deno.serve(async (req) => {
  const preflight = handleOptions(req);
  if (preflight) return preflight;

  try {
    if (req.method !== "POST") {
      return jsonError(req, "method_not_allowed", "Method not allowed.", 405);
    }

    const raw = await req.text();
    let event: { Data?: { Invoice?: { ExternalIdentifier?: string; UserDefinedField?: string } }; Event?: { Reference?: string; Name?: string; Code?: number } };
    try {
      event = JSON.parse(raw);
    } catch {
      return jsonResponse(
        req,
        { success: false, error: { code: "invalid_json", message: "Invalid JSON" } },
        400,
      );
    }

    const data = event?.Data ?? {};
    const eventInfo = event?.Event ?? {};
    const config = getMyFatoorahConfig();

    // Verify signature over the Data object.
    const signature = req.headers.get("myfatoorah-signature");
    const valid = await verifyMyFatoorahSignature(data, signature, config.webhookSecret);
    if (!valid) {
      return jsonError(req, "invalid_signature", "Invalid signature", 401);
    }

    // Only handle PAYMENT_STATUS_CHANGED (Code 1).
    const eventName = eventInfo?.Name ?? "";
    if (eventName !== "PAYMENT_STATUS_CHANGED" && eventInfo?.Code !== 1) {
      return jsonResponse(
        req,
        { success: true, processed: false, ignored: eventName || "unknown" },
        200,
      );
    }

    const admin = getAdminClient();
    const d = extractDetails(data);

    const ext = data?.Invoice?.ExternalIdentifier || data?.Invoice?.UserDefinedField || null;
    const order = await findOrder(admin, {
      paymentId: d.paymentId,
      invoiceId: d.invoiceId,
      externalId: ext,
    });

    // Every delivery reaches the shared payment owner, which is idempotent.
    // Skipping on the reference alone dropped later status changes: MyFatoorah
    // reuses one Reference when a failed payment is retried and succeeds.
    const receipt = await recordIntegrationPayment(admin, data, "signed_webhook");
    const mapped = mapMyFatoorahStatus(data);
    const providerStatus = mapped.providerStatus;
    if (order && receipt?.payment_status === "paid") await dispatchOrderNotifications(admin, order.id);

    // One audit row per status of a payment. A repeated delivery is dropped by
    // the unique (provider, event_reference) index instead of failing the
    // request, and a new status under the same Reference gets its own row.
    // That index is partial (rows that have a reference), so it is no upsert
    // target: this is a plain insert and its duplicate-key error is expected.
    const reference = eventInfo?.Reference
      ? `webhook:${eventInfo.Reference}:${d.paymentId ?? ""}:${providerStatus}`
      : null;
    const processed = receipt !== null && receipt?.handled !== false;
    const processingError = receipt?.handled === false
      ? receipt.reason
      : receipt === null
        ? (order ? "payment_unbound" : "order_not_found")
        : null;

    const { error: eventError } = await admin.from("payment_events").insert({
      order_id: order?.id ?? null,
      provider: "myfatoorah",
      event_source: "webhook",
      event_type: eventName || "PAYMENT_STATUS_CHANGED",
      event_reference: reference,
      invoice_id: d.invoiceId,
      payment_id: d.paymentId,
      transaction_id: d.transactionId,
      status: providerStatus,
      is_success: mapped.isSuccess,
      raw_payload: event,
      signature_valid: true,
      processed,
      processing_error: processingError,
    });

    // 23505: another delivery of this same event stored the row first.
    if (eventError && eventError.code !== "23505") throw new Error("payment_event_storage_unavailable");
    return jsonResponse(req, { success: true, processed }, 200);
  } catch (error) {
    console.error(
      "myfatoorah-webhook: unhandled_error:",
      error instanceof Error ? error.message : String(error),
    );
    // Return 200 to avoid unnecessary retries on our internal errors? No —
    // signal failure so MyFatoorah retries per dashboard config.
    return jsonError(req, "unhandled_error", "Unexpected server error.", 500);
  }
});
