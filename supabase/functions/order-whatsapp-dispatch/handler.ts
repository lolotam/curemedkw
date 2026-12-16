import { type EvolutionInboxClient, inboxMessage } from "../_shared/evolution-inbox.ts";
import { isPlainObject } from "../_shared/evolution-pairing.ts";
import { staffAlert } from "../_shared/order-staff-alert.ts";
import { constantTimeSecretEquals } from "../_shared/shipa-auth.ts";
import {
  ORDER_WHATSAPP_KINDS, type OrderWhatsAppKind, type OrderWhatsAppTokens, renderWhatsAppTemplate, resolveWhatsAppTemplate,
} from "../_shared/order-whatsapp-template.ts";

/** The header the scheduler sends its dedicated dispatch token in. */
export const ORDER_WHATSAPP_TOKEN_HEADER = "x-order-whatsapp-token";
const CLAIM_LIMIT = 10;
// The caller times out after 75s. Leave room for one 15s Evolution request and its receipt.
const START_BUDGET_MS = 50_000;

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: unknown }>;

interface DispatchOptions {
  rpc: Rpc;
  drain: (canStart: () => boolean) => Promise<void>;
  now?: () => number;
  /** Built per run so a missing Evolution configuration answers 503 instead of failing at boot. */
  provider: () => EvolutionInboxClient;
  schedulerToken: string;
}

interface ClaimedMessage {
  cod?: boolean;
  id: string; kind: OrderWhatsAppKind; language: "ar" | "en"; recipient: string; tokens: OrderWhatsAppTokens;
}

async function storageRpc(rpc: Rpc, name: string, args: Record<string, unknown>) {
  const { data, error } = await rpc(name, args);
  if (error) throw new Error("dispatch_storage_unavailable");
  return data;
}

function readClaim(raw: unknown): { messages: ClaimedMessage[]; templates: unknown } {
  if (!isPlainObject(raw) || !Array.isArray(raw.messages)) throw new Error("invalid_claim");
  const messages = raw.messages.map(item => {
    if (!isPlainObject(item) || typeof item.id !== "string" || !ORDER_WHATSAPP_KINDS.includes(item.kind as OrderWhatsAppKind) ||
      (item.language !== "ar" && item.language !== "en") || typeof item.recipient !== "string" || !isPlainObject(item.tokens)) {
      throw new Error("invalid_claim");
    }
    return item as unknown as ClaimedMessage;
  });
  return { messages, templates: raw.templates };
}

/**
 * Sends one claimed message. It is attempted once: any doubt about whether WhatsApp delivered it is
 * recorded as uncertain and never retried, because a retry could reach the customer twice.
 */
async function sendClaimed(options: DispatchOptions, provider: EvolutionInboxClient, message: ClaimedMessage, templates: unknown) {
  const template = message.cod && message.kind === "confirmation"
    ? message.language === "ar"
      ? "مرحباً {{customer_name}}، تم تأكيد طلبك رقم #{{order_number}}. الدفع عند الاستلام: {{total}} {{currency}}.\n{{order_url}}"
      : "Hi {{customer_name}}, order #{{order_number}} is confirmed for cash on delivery. Total: {{total}} {{currency}}.\n{{order_url}}"
    : resolveWhatsAppTemplate(templates, `${message.kind}_${message.language}`);
  const body = renderWhatsAppTemplate(template, message.tokens);
  let row: ReturnType<typeof inboxMessage> = null;
  try {
    row = inboxMessage(await provider("text", { number: `${message.recipient}@s.whatsapp.net`, text: body }), false);
  } catch { /* recorded as uncertain below */ }
  await storageRpc(options.rpc, "owa_finish", { p_message_id: message.id, p_status: row ? "sent" : "uncertain",
    p_body: body, p_provider_message_id: row?.provider_message_id ?? null });
  if (!row) return "uncertain";
  // Shows the message in the inbox thread. The webhook echo stores it too, so a failure here loses nothing.
  await options.rpc("wa_ingest_messages", { p_rows: [{ ...row, normalized_phone: row.normalized_phone ?? message.recipient,
    direction: "outbound", body, message_type: "text" }] }).catch(() => undefined);
  return "sent";
}

async function sendStaffAlerts(options: DispatchOptions, provider: EvolutionInboxClient, canStart: () => boolean) {
  const outcomes = { sent: 0, uncertain: 0 };
  for (let i = 0; i < CLAIM_LIMIT && canStart(); i++) {
    const job = await storageRpc(options.rpc, "osa_claim", {});
    if (job === null) break;
    if (!isPlainObject(job) || typeof job.id !== "string" || typeof job.recipient !== "string" ||
      !/^[1-9][0-9]{8,14}$/.test(job.recipient)) throw new Error("invalid_staff_claim");
    let accepted = false;
    try {
      const response = await provider("text", { number: `${job.recipient}@s.whatsapp.net`, text: staffAlert(job) });
      accepted = Boolean(inboxMessage(response, false));
    } catch { /* No retry once the provider may have accepted the message. */ }
    const status = accepted ? "sent" : "uncertain";
    const saved = await storageRpc(options.rpc, "osa_finish", { p_id: job.id, p_status: status });
    if (saved !== true) throw new Error("staff_receipt_unavailable");
    outcomes[status]++;
  }
  return outcomes;
}

async function deliverWhatsApp(options: DispatchOptions, canStart: () => boolean) {
  const provider = options.provider();
  const status = await provider("status");
  if (!isPlainObject(status) || !isPlainObject(status.instance) || status.instance.state !== "open") {
    return { session: "disconnected", sent: 0, uncertain: 0 };
  }
  const customers = async () => {
    const outcomes = { sent: 0, uncertain: 0 };
    for (let i = 0; i < CLAIM_LIMIT && canStart(); i++) {
      const claim = readClaim(await storageRpc(options.rpc, "oc_claim_customers", { p_limit: 1 }));
      if (!claim.messages.length) break;
      outcomes[await sendClaimed(options, provider, claim.messages[0], claim.templates)]++;
    }
    return outcomes;
  };
  const [customer, staff] = await Promise.allSettled([customers(), sendStaffAlerts(options, provider, canStart)]);
  if (customer.status === "rejected" || staff.status === "rejected") throw new Error("whatsapp_dispatch_failed");
  return { sent: customer.value.sent + staff.value.sent, uncertain: customer.value.uncertain + staff.value.uncertain };
}

export function createOrderWhatsAppDispatchHandler(options: DispatchOptions) {
  return async (request: Request): Promise<Response> => {
    if (request.method !== "POST") return Response.json({ code: "method_not_allowed" }, { status: 405 });
    const presented = request.headers.get(ORDER_WHATSAPP_TOKEN_HEADER);
    if (presented === null || !constantTimeSecretEquals(presented, options.schedulerToken)) {
      return Response.json({ code: "unauthenticated" }, { status: 401 });
    }
    try {
      const now = options.now ?? (() => performance.now());
      const limit = now() + START_BUDGET_MS;
      const canStart = () => now() < limit;
      const [email, wa] = await Promise.allSettled([options.drain(canStart), deliverWhatsApp(options, canStart)]);
      if (email.status === "rejected" || wa.status === "rejected") throw new Error("dispatch_failed");
      return Response.json({ success: true, ...wa.value }, { headers: { "Cache-Control": "no-store" } });
    } catch {
      // Provider and database errors can carry customer numbers; none of it is echoed.
      return Response.json({ code: "dispatch_unavailable" }, { status: 503 });
    }
  };
}
