import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { createResend, validCustomer } from "./order-mail-resend.ts";
import { type MailFile, validateFiles } from "./order-mail-files.ts";
import { formatOrderMail } from "./order-mail-format.ts";

export type MailProvider = ReturnType<typeof createResend>;
export type MailRpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;

export function mailProvider(): MailProvider {
  const env = (name: string) => Deno.env.get(name) ?? "";
  return createResend({
    sendKey: env("ORDER_RESEND_SEND_KEY"),
    readKey: env("ORDER_RESEND_READ_KEY"),
    webhookSecret: env("ORDER_RESEND_WEBHOOK_SECRET"),
  });
}

export function mailStorage(admin: SupabaseClient): MailRpc {
  return async (name, args = {}) => {
    const { data, error } = await admin.rpc(name, args);
    if (name === "omi_reserve" && error?.code === "22023" && error.message === "request_mismatch") {
      throw new Error("draft_conflict");
    }
    if (error) throw new Error("order_mail_storage_unavailable");
    return data;
  };
}

type Outgoing =
  | { kind: "confirmation"; orderId: string; text: string; html: string; subject: string }
  | ({ actor: string; requestId: string; draftId?: string; text: string; files?: MailFile[] } &
    ({ kind: "reply"; threadId: string } | { kind: "compose" | "forward"; to: string; subject: string }));
type Status = "sent" | "sending" | "failed" | "uncertain";
interface Reservation {
  id?: string;
  status?: Status;
  to: string;
  subject: string;
  text: string;
  parent: string | null;
}

async function saveMessageId(rpc: MailRpc, provider: MailProvider, id: string) {
  const messageId = await provider.sentMessageId(id);
  if (messageId) await rpc("omi_link", { p_provider_id: id, p_message_id: messageId });
}

// GET may lag acceptance. The scheduler also checks stale reservations, and
// can recover the threading header without ever issuing a second POST.
export async function reconcileOrderMail(rpc: MailRpc, provider: MailProvider) {
  const id = await rpc("omi_reconcile");
  if (typeof id === "string") await saveMessageId(rpc, provider, id);
}

export async function resumeOrderMail(rpc: MailRpc, invoke: (id: string) => Promise<void>, canStart: () => boolean) {
  // Drain oldest first, within the same scheduler budget as new orders.
  // Skip failures for this run so one unavailable order cannot starve others.
  const seen: string[] = [];
  let failed = false;
  while (seen.length < 10 && canStart()) {
    const id = await rpc("omi_due", { p_exclude: [...seen] });
    if (typeof id !== "string" || seen.includes(id)) break;
    seen.push(id);
    try { await invoke(id); }
    catch { failed = true; }
  }
  if (failed) throw new Error("deferred_mail_unavailable");
}

export async function deliverOrderMail(rpc: MailRpc, provider: MailProvider, mail: Outgoing): Promise<Status | null> {
  const files = mail.kind === "confirmation" ? [] : validateFiles(mail.files ?? []);
  if ("to" in mail && !validCustomer(mail.to)) throw new Error("invalid_recipient");
  const claim = await rpc("omi_reserve", {
    p_thread: mail.kind === "confirmation" ? mail.orderId : mail.kind === "reply" ? mail.threadId : null,
    p_kind: mail.kind, p_to: "to" in mail ? mail.to : null, p_files: files,
    p_actor: "actor" in mail ? mail.actor : null, p_request_id: "requestId" in mail ? mail.requestId : null,
    p_draft_id: "draftId" in mail ? mail.draftId ?? null : null,
    p_subject: "subject" in mail ? mail.subject : null, p_body: mail.text,
  }) as Reservation | null;
  if (!claim) return null;
  if (!claim.id) return claim.status ?? "uncertain";

  try {
    const receipt = validCustomer(claim.to)
      ? await provider.send({ id: claim.id, to: claim.to, text: claim.text, subject: claim.subject,
        html: mail.kind === "confirmation" ? mail.html : formatOrderMail(claim.text),
        files, inReplyTo: claim.parent ?? undefined })
      : { status: "failed" as const, provider_id: undefined };
    const saved = await rpc("omi_finish", {
      p_id: claim.id, p_status: receipt.status, p_provider_id: receipt.provider_id ?? null,
    });
    if (saved !== true) return "uncertain";
    if (receipt.status === "sent" && receipt.provider_id) {
      try { await saveMessageId(rpc, provider, receipt.provider_id); }
      catch { console.warn("order_mail_reference_pending"); }
    }
    return receipt.status;
  } catch {
    // A receipt write can fail even after acceptance. Never fall back to SMTP.
    return "uncertain";
  }
}
