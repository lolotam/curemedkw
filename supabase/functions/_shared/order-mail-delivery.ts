import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { type createResend, validCustomer } from "./order-mail-resend.ts";
import { sha256Hex } from "./hash.ts";
import { type MailFile, validateFiles } from "./order-mail-files.ts";
import { formatOrderMail } from "./order-mail-format.ts";

type Resend = ReturnType<typeof createResend>;
type Reader = Pick<Resend, "sentMessageId">;
export interface MailProvider {
  resend: Resend;
  resendReady: boolean;
  gmail: Pick<Resend, "send"> & { ready: () => boolean; mailboxId: () => string | null };
}
export type MailRpc = (name: string, args?: Record<string, unknown>) => Promise<unknown>;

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
  | { kind: "test"; actor: string; requestId: string; to: string; text: string; html: string; subject: string }
  | ({ actor: string; requestId: string; draftId?: string; text: string; files?: MailFile[] } &
    ({ kind: "reply"; threadId: string } | { kind: "compose" | "forward"; to: string; subject: string }));
type Status = "sent" | "sending" | "failed" | "uncertain";
interface Reservation {
  id?: string;
  status?: Status;
  provider: "gmail" | "resend";
  to: string;
  subject: string;
  text: string;
  parent: string | null;
}

async function saveMessageId(rpc: MailRpc, provider: Reader, id: string) {
  const messageId = await provider.sentMessageId(id);
  if (messageId) await rpc("omi_link", { p_provider_id: id, p_message_id: messageId });
}

// GET may lag acceptance. The scheduler also checks stale reservations, and
// can recover the threading header without ever issuing a second POST.
export async function reconcileOrderMail(rpc: MailRpc, provider: Reader) {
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
  const files = "files" in mail ? validateFiles(mail.files ?? []) : [];
  if ("to" in mail && !validCustomer(mail.to)) throw new Error("invalid_recipient");
  const claim = await rpc("omi_reserve", {
    p_thread: mail.kind === "confirmation" ? mail.orderId : mail.kind === "reply" ? mail.threadId : null,
    p_kind: mail.kind, p_to: "to" in mail ? mail.to : null, p_files: files,
    p_actor: "actor" in mail ? mail.actor : null, p_request_id: "requestId" in mail ? mail.requestId : null,
    p_draft_id: "draftId" in mail ? mail.draftId ?? null : null,
    p_sample_hash: mail.kind === "test" ? await sha256Hex(mail.html) : null,
    p_mailbox_id: provider.gmail.mailboxId(), p_resend_ready: provider.resendReady,
    p_subject: "subject" in mail ? mail.subject : null, p_body: mail.text,
  }) as Reservation | null;
  if (!claim) return null;
  if (!claim.id) return claim.status ?? "uncertain";

  try {
    // Only the locked reservation chooses the transport. Missing or stale
    // configuration is a failure, never permission to try the other sender.
    const selected = claim.provider === "gmail" || claim.provider === "resend" ? claim.provider : null;
    const ready = selected === "gmail" ? provider.gmail.ready() : provider.resendReady;
    const receipt = selected && validCustomer(claim.to) && ready
      ? await provider[selected].send({ id: claim.id, to: claim.to, text: claim.text, subject: claim.subject,
        html: "html" in mail ? mail.html : formatOrderMail(claim.text),
        files, inReplyTo: claim.parent ?? undefined })
      : { status: "failed" as const, provider_id: undefined };
    // Proof may expire during the reservation itself. Only this known
    // pre-contact outcome may release an unused confirmation reservation.
    const defer = mail.kind === "confirmation" && selected === "gmail" && receipt.status === "failed" &&
      (!ready || ("beforeSmtp" in receipt && receipt.beforeSmtp === "identity_unavailable"));
    const saved = await rpc("omi_finish", {
      p_id: claim.id, p_status: defer ? "deferred" : receipt.status, p_provider_id: receipt.provider_id ?? null,
    });
    if (saved !== true) return "uncertain";
    if (defer) return null;
    if (selected === "resend" && receipt.status === "sent" && receipt.provider_id) {
      try { await saveMessageId(rpc, provider.resend, receipt.provider_id); }
      catch { console.warn("order_mail_reference_pending"); }
    }
    return receipt.status;
  } catch {
    // A receipt write can fail even after acceptance. Never switch transports.
    return "uncertain";
  }
}
