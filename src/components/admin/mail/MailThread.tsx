import { useAdminText } from "@/lib/adminText";
import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Download, Forward, Inbox, Paperclip, Reply, RotateCcw, Trash2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { requestOrderInbox, type InboxDetail, type InboxMessage, type InboxThread, type MailAttachment } from "@/lib/orderInbox";
import { cn } from "@/lib/utils";
import { downloadAttachment } from "./attachments";

const STATUS_LABELS: Record<InboxThread["status"], string> = {
  confirmed: "Confirmed", failed: "Failed", held: "Held", received: "Received",
  sending: "Delivery pending", sent: "Sent", uncertain: "Delivery uncertain",
};

const MESSAGE_LABELS: Record<InboxMessage["kind"], string> = {
  confirmation: "Order confirmation", inbound: "Incoming email", reply: "Reply",
  compose: "Outgoing email", forward: "Forwarded email", test: "Test email",
};

export function MailStatus({ status }: { status: InboxThread["status"] }) {
  const tr = useAdminText();
  return <Badge variant={status === "failed" ? "destructive" : "outline"}
    title={status === "sent" ? tr("Accepted by the email provider. Inbox delivery is not confirmed.") : undefined}
    className={cn((status === "uncertain" || status === "held" || status === "sending") && "border-amber-500/40 text-amber-800 dark:text-amber-300")}>
    {tr(STATUS_LABELS[status])}
  </Badge>;
}

export function MailTime({ value, compact }: { value: string; compact?: boolean }) {
  const date = new Date(value);
  return <time dateTime={value} title={date.toLocaleString()}>
    {compact ? date.toLocaleDateString(undefined, { month: "short", day: "numeric" }) : date.toLocaleString()}
  </time>;
}

export function MailEmpty({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-52 place-content-center gap-3 p-6 text-center text-sm text-muted-foreground">
    <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-muted"><Inbox aria-hidden="true" className="size-5" /></span>
    {children}
  </div>;
}

function ThreadMessage({ message, held, trash, checked, disabled, sendEnabled, selected, onForward }: {
  message: InboxMessage; held: boolean; trash: boolean; checked: boolean; disabled: boolean; sendEnabled: boolean;
  selected: () => void; onForward: () => void;
}) {
  const tr = useAdminText();
  const [downloading, setDownloading] = useState<number | null>(null);
  const [error, setError] = useState("");
  const isHeld = held || message.status === "held";

  async function download(index: number) {
    setDownloading(index);
    setError("");
    try {
      downloadAttachment(await requestOrderInbox<MailAttachment>({ action: "download", id: message.id, index }));
    } catch {
      setError("Could not download this attachment.");
    } finally {
      setDownloading(null);
    }
  }

  return <article className="rounded-xl border bg-card p-3 sm:p-4">
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs text-muted-foreground">
      <input type="checkbox" className="size-4 accent-primary" aria-label={tr("Select message: ") + (message.subject || tr(MESSAGE_LABELS[message.kind]))}
        checked={checked} disabled={disabled} onChange={selected} />
      <span className="font-semibold text-foreground">{tr(MESSAGE_LABELS[message.kind])}</span>
      {message.provider && <span>{message.provider === "gmail" ? "Gmail SMTP" : "Resend"}</span>}
      <MailStatus status={message.status} />
      <span className="ms-auto"><MailTime value={message.created_at} /></span>
    </div>
    {message.subject && <h3 dir="auto" className="mt-3 break-words text-start text-sm font-semibold">{message.subject}</h3>}
    <p dir="auto" className="mt-2 whitespace-pre-wrap break-words text-start text-sm leading-relaxed [unicode-bidi:plaintext]">{message.body}</p>
    {message.attachments.length > 0 && <ul aria-label={tr("Attachments")} className="mt-3 flex flex-wrap gap-2 border-t pt-3">
      {message.attachments.map((name, index) => <li key={index} className="max-w-full">
        {isHeld ? <span className="inline-flex max-w-full items-center gap-2 break-all rounded-lg border px-2 py-1 text-xs text-muted-foreground">
          <Paperclip aria-hidden="true" className="size-4 shrink-0" /><bdi>{name}</bdi>
        </span> : <Button type="button" size="sm" variant="outline" className="h-auto max-w-full gap-2 whitespace-normal py-1.5 text-start"
          aria-label={tr("Download") + " " + name} disabled={downloading !== null} onClick={() => void download(index)}>
          <Download aria-hidden="true" className="size-4 shrink-0" /><bdi className="break-all">{name}</bdi>
        </Button>}
      </li>)}
    </ul>}
    {error && <p role="alert" className="mt-2 text-sm text-destructive">{error}</p>}
    {!isHeld && !trash && !disabled && sendEnabled && <Button type="button" size="sm" variant="ghost" className="mt-2 gap-2" onClick={onForward}>
      <Forward aria-hidden="true" className="size-4" /> {tr("Forward")}
    </Button>}
  </article>;
}

export function MailThread({ detail, held, loading, error, trash, sendEnabled, busy, selected, onBack, onSelect, onApply, onReply, onForward }: {
  detail?: InboxDetail; held: boolean; loading: boolean; error: boolean; trash: boolean; sendEnabled: boolean; busy: boolean; selected: Set<string>;
  onBack: () => void; onSelect: (id: string) => void; onApply: (ids: string[]) => void; onReply: () => void; onForward: (message: InboxMessage) => void;
}) {
  const tr = useAdminText();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);
  const thread = detail?.thread;
  const selectedMessages = detail?.messages.filter((message) => selected.has(message.id)).map(({ id }) => id) ?? [];
  return <section aria-labelledby="mail-thread-title" className="flex min-w-0 flex-col bg-card">
    <header className="space-y-2 border-b px-4 py-4 sm:px-5">
      <Button variant="ghost" size="sm" className="gap-2 lg:hidden" onClick={onBack}>
        <ArrowLeft aria-hidden="true" className="size-4" /> {tr("Back to conversations")}
      </Button>
      <h2 id="mail-thread-title" tabIndex={-1} ref={heading} className="break-words text-lg font-semibold leading-snug">
        <bdi>{thread ? thread.subject || tr("(No subject)") : tr("Conversation")}</bdi>
      </h2>
      {thread && <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
        <bdi className="break-all">{[thread.order_number && "#" + thread.order_number, thread.customer_name, detail.email].filter(Boolean).join(" · ")}</bdi>
        <MailStatus status={thread.status} />
      </div>}
      {(selectedMessages.length > 0 || (sendEnabled && !held && !trash && detail?.can_reply)) && <div className="flex flex-wrap items-center gap-2 pt-1">
        {sendEnabled && !held && !trash && detail?.can_reply && <Button type="button" size="sm" variant="outline" className="gap-2" onClick={onReply}>
          <Reply aria-hidden="true" className="size-4" /> {tr("Reply")}
        </Button>}
        {selectedMessages.length > 0 && <Button type="button" size="sm" variant="outline" className="gap-2" disabled={busy || selectedMessages.length > 100}
          onClick={() => onApply(selectedMessages)}>
          {trash ? <RotateCcw aria-hidden="true" className="size-4" /> : <Trash2 aria-hidden="true" className="size-4" />}
          {trash ? tr("Restore") : tr("Trash")} {selectedMessages.length} {tr("selected")}
        </Button>}
      </div>}
    </header>
    <div className="min-h-0 flex-1 space-y-4 overflow-y-auto bg-muted/15 p-3 sm:p-5">
      {loading && <p role="status" className="text-sm text-muted-foreground">{tr("Loading conversation…")}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{tr("Could not load the latest conversation. Use Refresh to try again.")}</p>}
      {held && <p className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">{tr("Unverified email is held for view only. Reply, forwarding and attachment downloads are unavailable.")}</p>}
      {!held && !trash && sendEnabled && detail && !detail.can_reply &&
        <p className="text-sm text-muted-foreground">{tr("Reply needs a valid recipient and a message with a confirmed email reference. This conversation refreshes automatically.")}</p>}
      {detail?.order && <section aria-label={tr("Order summary")} className="rounded-xl border bg-card p-3 text-sm sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{tr("Order summary")}</h3>
          <p><bdi>{detail.order.total} {detail.order.currency}</bdi>{detail.order.cod && tr(" · Cash on delivery")}</p>
        </div>
        <ul className="mt-2 space-y-1 text-muted-foreground">
          {detail.order.items.map((item, index) => <li key={index} className="break-words"><bdi>{item.name}</bdi> × {item.quantity}</li>)}
        </ul>
      </section>}
      {detail?.messages.length === 0 && <MailEmpty>{tr("No messages in this folder.")}</MailEmpty>}
      {detail?.messages.map((message) => <ThreadMessage key={message.id} message={message} held={held} trash={trash} checked={selected.has(message.id)}
        disabled={busy} sendEnabled={sendEnabled} selected={() => onSelect(message.id)} onForward={() => onForward(message)} />)}
    </div>
  </section>;
}
