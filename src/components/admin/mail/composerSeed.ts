import { BODY_LIMIT, HEADER_LIMIT, MAIL_QUERY_KEY, MAIL_SENDER, requestOrderInbox, type DraftPayload, type InboxDetail, type InboxMessage } from "@/lib/orderInbox";
export interface ComposerSeed {
  id: string;
  payload: DraftPayload;
  saved?: boolean;
  quoteTrimmed?: boolean;
  forwardFiles?: Pick<InboxMessage, "id" | "attachments">;
}

export function openMail(threadId: string, trash: boolean) {
  return requestOrderInbox<InboxDetail>({ action: "open", id: threadId, ...(trash ? { trash: true } : {}) });
}

export function mailDetailKey(id: string | null, trash: boolean) {
  return [...MAIL_QUERY_KEY, "open", id, trash];
}

export function forwardSeed(subject: string, message: InboxMessage, email: string): ComposerSeed {
  const prefix = "---------- Forwarded message ----------\n";
  const quote = [message.subject || subject, "From " + (message.kind === "inbound" ? email : MAIL_SENDER), new Date(message.created_at).toLocaleString(), "", message.body]
    .join("\n").split(/\r?\n/).map((line) => "> " + line).join("\n");
  const raw = "\n\n" + prefix + quote;
  const forwardSubject = /^fwd:/i.test(subject) ? subject : "Fwd: " + subject;
  return {
    id: crypto.randomUUID(),
    payload: { mode: "forward", to: "", subject: forwardSubject.slice(0, HEADER_LIMIT), body: raw.slice(0, BODY_LIMIT - 300) },
    forwardFiles: message,
    quoteTrimmed: raw.length > BODY_LIMIT - 300,
  };
}
