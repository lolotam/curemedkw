import { getAdminClient } from "../_shared/supabase-admin.ts";
import { mailStorage, reconcileOrderMail, resumeOrderMail } from "../_shared/order-mail-delivery.ts";
import { createResend } from "../_shared/order-mail-resend.ts";
import { drainOrderConfirmations } from "../_shared/confirmed-order.ts";
import { createEvolutionInboxClient } from "../_shared/evolution-inbox.ts";
import { createOrderWhatsAppDispatchHandler } from "./handler.ts";

const admin = getAdminClient();
const env = (name: string) => Deno.env.get(name) ?? "";

Deno.serve(createOrderWhatsAppDispatchHandler({
  rpc: (name, args) => Promise.resolve(admin.rpc(name, args)),
  drain: async (canStart) => {
    const [confirmations, references, deferred] = await Promise.allSettled([
      drainOrderConfirmations(admin, canStart),
      reconcileOrderMail(mailStorage(admin), createResend({
        readKey: env("ORDER_RESEND_READ_KEY"), sendKey: "", webhookSecret: "",
      })),
      resumeOrderMail(mailStorage(admin), async (order_id) => {
        if (!canStart()) return;
        const { error } = await admin.functions.invoke("send-order-email", {
          headers: { Authorization: "Bearer " + env("SUPABASE_SERVICE_ROLE_KEY") },
          body: { mode: "order", audience: "customer", order_id },
        });
        if (error) throw new Error("deferred_mail_unavailable");
      }, canStart),
    ]);
    if (deferred.status === "rejected") console.error("order_mail_resume_unavailable");
    if (references.status === "rejected") console.error("order_mail_reference_unavailable");
    if (confirmations.status === "rejected") throw confirmations.reason;
  },
  provider: () => createEvolutionInboxClient({ origin: env("CUREMED_EVOLUTION_URL"), apiKey: env("CUREMED_EVOLUTION_API_KEY") }),
  schedulerToken: env("ORDER_WHATSAPP_DISPATCH_TOKEN"),
}));
