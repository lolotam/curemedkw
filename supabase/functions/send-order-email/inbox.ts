import { deliverOrderMail, type MailProvider, type MailRpc } from "../_shared/order-mail-delivery.ts";
import { type Leg, type OrderEmailSettings, planLegs } from "../_shared/order-email-plan.ts";
import { validCustomer } from "../_shared/order-mail-resend.ts";

interface Input {
  mode: "order" | "test";
  orderId?: string;
  audience: "customer" | "admin" | "both";
  langOverride?: "ar" | "en";
  testTo?: string;
  actor?: string;
  requestId?: string;
  customerEmail: string;
  cfg: OrderEmailSettings;
  render: (leg: Leg) => { text: string; html: string; subject: string };
}

// One reserved transport replaces legacy delivery for the entire captured event. A
// dashboard test must be explicit and may use only the built-in sample.
export async function inboxConfirmation(input: Input, rpc: MailRpc, provider: MailProvider) {
  const { mode, orderId, cfg, testTo, audience } = input;
  if (mode === "test" && (orderId || !testTo || !validCustomer(testTo) || !input.actor || !input.requestId)) {
    return { success: true, skipped: true, reason: "sample_and_test_recipient_required" };
  }
  const plan = planLegs({ ...input, cfg: {
    ...cfg, admin_emails: [], cc: [], to: "",
    notify_admins: mode === "test" && audience === "admin" && cfg.notify_admins !== false,
  } });
  const leg = plan.legs[0];
  if (!leg) return { success: true, skipped: true, results: plan.skipped, reason: plan.skipped[0]?.reason };
  const rendered = input.render(leg);
  const outcome = mode === "test"
    ? await deliverOrderMail(rpc, provider, { kind: "test", ...rendered, actor: input.actor!,
      requestId: input.requestId!, to: leg.to[0].trim().toLowerCase() })
    : await deliverOrderMail(rpc, provider, { kind: "confirmation", ...rendered, orderId: orderId! });
  const status = outcome === "sending" ? "uncertain" : outcome ?? "skipped";
  return {
    success: status === "sent",
    skipped: status === "skipped",
    error: status === "uncertain" ? { message: "Delivery uncertain. Check the inbox before retrying." }
      : status === "failed" ? { message: "Order email failed." } : undefined,
    results: [...plan.skipped, { audience: leg.audience, lang: leg.lang, status,
      error: status === "failed" ? "Order email failed." : null }],
  };
}
