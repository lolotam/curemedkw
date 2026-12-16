import { supabase } from "@/integrations/supabase/clientRuntime";
import { z } from "zod";

export const MAIL_QUERY_KEY = ["order-inbox"];
export const MAIL_POLL_INTERVAL = 5_000;
export const MAIL_SENDER = "orders@notify.curemedkw.com";
export const BODY_LIMIT = 10_000;
export const HEADER_LIMIT = 240;

export type InboxFilter = "all" | "inbox" | "unread" | "failed" | "held" | "sent" | "trash";
export type ReplyStatus = "sent" | "sending" | "failed" | "uncertain";
type MessageStatus = ReplyStatus | "received" | "held";

export interface InboxThread {
  id: string;
  order_number: string | null;
  customer_name: string;
  email: string;
  subject: string;
  updated_at: string;
  unread: boolean;
  status: MessageStatus | "confirmed";
  last_id: string | null;
  message_ids: string[];
}

export interface InboxMessage {
  id: string;
  kind: "confirmation" | "reply" | "inbound" | "compose" | "forward" | "test";
  provider?: OutboundProvider;
  subject: string;
  body: string;
  status: MessageStatus;
  created_at: string;
  attachments: string[];
  request_id?: string | null;
}

export interface InboxList {
  enabled: boolean;
  threads: InboxThread[];
  more: boolean;
  unread: number;
  held: number;
}

export interface InboxDetail {
  thread: InboxThread;
  email: string;
  can_reply: boolean;
  order: { total: string; currency: string; cod: boolean; items: { name: string; quantity: number }[] } | null;
  messages: InboxMessage[];
}

export interface MailAttachment {
  filename: string;
  content: string;
}

export type AiMode = "suggest" | "rewrite";
export interface AiPreview {
  text: string;
  token: string;
  model: string;
}

export interface DraftPayload {
  mode: "compose" | "reply" | "forward";
  to: string;
  subject: string;
  body: string;
  threadId?: string;
  reattach?: boolean;
}

export interface MailDraft {
  id: string;
  payload: unknown;
  updated_at: string;
}

export type SendRequest = {
  body: string;
  request_id: string;
  draft_id?: string;
  files?: MailAttachment[];
} & (
  | { action: "reply"; id: string }
  | { action: "compose" | "forward"; to: string; subject: string }
);

const outboundProvider = z.enum(["gmail", "resend"]);
const outboundProviderState = z.object({
  mode: z.enum(["legacy", "paused", "inbox"]),
  provider: outboundProvider,
  revision: z.number().int().nonnegative(),
  ready: z.object({ gmail: z.boolean(), resend: z.boolean() }),
});

export type OutboundProvider = z.infer<typeof outboundProvider>;

type InboxRequest =
  | { action: "provider" }
  | { action: "setProvider"; provider: OutboundProvider; revision: number }
  | { action: "list"; search: string; filter: InboxFilter; offset: number }
  | { action: "open"; id: string; trash?: boolean }
  | { action: "read"; id: string; last_id: string | null }
  | { action: "delivery"; request_id: string; draft_id?: string }
  | { action: "trash" | "restore"; ids: string[] }
  | { action: "download"; id: string; index: number }
  | { action: "drafts" }
  | { action: "saveDraft"; id: string; payload: DraftPayload }
  | { action: "deleteDraft"; id: string }
  | { action: "aiPreview"; mode: AiMode; text: string; id?: string }
  | { action: "aiApply"; mode: AiMode; text: string; token: string }
  | SendRequest;

export async function requestOrderInbox<T>(body: InboxRequest): Promise<T> {
  const { data, error } = await supabase.functions.invoke("order-inbox", { body });
  if (error) {
    const envelope = error.context instanceof Response
      ? await error.context.json().catch(() => null)
      : null;
    const code: unknown = envelope?.error?.code;
    throw new Error(typeof code === "string" && /^[a-z0-9_-]{1,64}$/i.test(code) ? code : "request_failed");
  }
  return data;
}

export async function requestOutboundProvider(
  body: Extract<InboxRequest, { action: "provider" | "setProvider" }>,
) {
  return outboundProviderState.parse(await requestOrderInbox<unknown>(body));
}

export function subscribeToMailChanges(onChange: () => void) {
  const channel = supabase.channel("admin-order-inbox-signal")
    .on("postgres_changes", { event: "*", schema: "public", table: "order_inbox_signal" }, onChange)
    .subscribe();
  return () => { void supabase.removeChannel(channel); };
}

export function validMailRecipient(value: string, maxLength = HEADER_LIMIT) {
  const email = value.trim().toLowerCase();
  const atom = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
  const dns = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
  const address = new RegExp("^(" + atom + "(?:\\." + atom + ")*)@(" + dns + "(?:\\." + dns + ")+)$", "i");
  const match = address.exec(email);
  if (!match || email.length > maxLength || match[1].length > 64) return false;
  const mailbox = match[1].split("+", 1)[0].replace(/\./g, "") + "@" + match[2];
  return mailbox !== MAIL_SENDER && mailbox !== "info@curemedkw.com";
}

export function readDraftPayload(payload: unknown): DraftPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const { mode, to, subject, body, threadId, reattach } = payload as Partial<DraftPayload>;
  if (mode !== "compose" && mode !== "reply" && mode !== "forward") return null;
  if (typeof to !== "string" || typeof subject !== "string" || typeof body !== "string") return null;
  if (mode === "reply" && (typeof threadId !== "string" || !threadId)) return null;
  return { mode, to, subject, body, threadId: typeof threadId === "string" ? threadId : undefined, reattach: reattach === true };
}
