import { useAdminText } from "@/lib/adminText";
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Paperclip, Save, Send, Sparkles, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import {
  BODY_LIMIT, HEADER_LIMIT, MAIL_POLL_INTERVAL, MAIL_QUERY_KEY, MAIL_SENDER, requestOrderInbox, validMailRecipient,
  type AiMode, type DraftPayload, type InboxMessage, type MailAttachment, type ReplyStatus, type SendRequest,
} from "@/lib/orderInbox";
import { attachmentError, decodeFile, encodeFile, FILE_ACCEPT, allowedFile } from "./attachments";
import { getDelivery, recordDelivery, setDelivery, type PendingDelivery } from "./delivery";
import { MailAiPanel } from "./MailAiPanel";
import { MailEditor } from "./MailEditor";
import { mailDetailKey, openMail, type ComposerSeed } from "./composerSeed";

const TITLES = { compose: "New message", reply: "Reply", forward: "Forward email" };

export function MailComposer({ seed, enabled, onClose, notify }: {
  seed: ComposerSeed; enabled: boolean; onClose: () => void; notify: (message: string) => void;
}) {
  const tr = useAdminText();
  const client = useQueryClient();
  const [payload, setPayload] = useState(seed.payload);
  const [saved, setSaved] = useState(seed.saved === true);
  const [clean, setClean] = useState(true);
  const [confirmClose, setConfirmClose] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [forwardIndices, setForwardIndices] = useState<number[]>([]);
  const [working, setWorking] = useState<"save" | "send" | "check" | null>(null);
  const retryAttempt = useRef<PendingDelivery | null>(null);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [aiMode, setAiMode] = useState<AiMode | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const actionLock = useRef(false);
  const returnFocus = useRef(document.activeElement);

  const replyThread = payload.mode === "reply" ? payload.threadId : undefined;
  const lockKey = replyThread ? "reply:" + replyThread : "draft:" + seed.id;
  const [pending, setPending] = useState(() => getDelivery<PendingDelivery>(lockKey));
  const [alreadySent, setAlreadySent] = useState(() => getDelivery<ReplyStatus>("completed-draft:" + seed.id) === "sent");
  const details = useQuery({
    queryKey: mailDetailKey(replyThread ?? null, false), queryFn: () => openMail(replyThread!, false),
    enabled: !!replyThread, refetchInterval: MAIL_POLL_INTERVAL, retry: false, gcTime: 0,
  });

  useEffect(() => {
    const messages = details.data?.messages ?? [];
    recordDelivery(messages);
    if (!pending) return;
    const receipt = getDelivery<ReplyStatus>("receipt:" + pending.id);
    if (receipt !== "sent" && receipt !== "failed") return;
    setDelivery(lockKey, null);
    setPending(null);
    if (receipt === "sent") {
      if (pending.composerId === seed.id) setAlreadySent(true);
      if (pending.draftId) {
        setDelivery("completed-draft:" + pending.draftId, "sent");
        if (pending.draftId === seed.id) setAlreadySent(true);
        const draftId = pending.draftId;
        void requestOrderInbox<{ ok: boolean }>({ action: "deleteDraft", id: draftId }).then(({ ok }) => {
          if (ok) void client.invalidateQueries({ queryKey: [...MAIL_QUERY_KEY, "drafts"] });
          else setError("The sent draft could not be removed.");
        }, () => setError("The sent draft could not be removed."));
      }
      setNotice("Message sent.");
    } else {
      setError("Delivery failed. Your message is still available.");
    }
  }, [client, details.data, lockKey, pending, seed.id]);

  const held = details.data?.thread.status === "held" || details.data?.messages.some(({ status }) => status === "held");
  const to = replyThread ? details.data?.email ?? payload.to : payload.to;
  const canReply = !replyThread || (details.isSuccess && details.data.can_reply && !held);
  const otherPendingReply = !!replyThread && details.data?.messages.some((message) =>
    message.kind === "reply" && (message.status === "sending" || message.status === "uncertain"));
  const locked = pending || otherPendingReply;
  const remotePending = pending && details.data?.messages.find((message) => message.request_id === pending.id);
  const deliveryPending = remotePending ? remotePending.status === "sending" : pending?.status === "sending";
  const validBody = payload.body.length <= BODY_LIMIT && !payload.body.includes("\0");
  const validSubject = payload.subject.length <= HEADER_LIMIT && !/[\r\n\u2028\u2029]/u.test(payload.subject) && !payload.subject.includes("\0");
  const canSend = enabled && !working && !locked && !alreadySent && canReply && validMailRecipient(to)
    && validBody && payload.body.trim() && (replyThread || (validSubject && payload.subject.trim()));
  const selectedNames = forwardIndices.map((index) => seed.forwardFiles!.attachments[index]);

  function update(fields: Partial<DraftPayload>) {
    setClean(false);
    setNotice("");
    setPayload((current) => ({ ...current, ...fields }));
  }

  function addFiles(incoming: File[]) {
    const next = [...files, ...incoming];
    const problem = attachmentError([...next, ...selectedNames.map((name) => ({ name, size: 0 }))]);
    setError(problem);
    if (!problem) {
      setFiles(next);
      setClean(false);
    }
  }

  function toggleForwardFile(index: number) {
    const next = forwardIndices.includes(index) ? forwardIndices.filter((item) => item !== index) : [...forwardIndices, index];
    const problem = attachmentError([...files, ...next.map((item) => ({ name: seed.forwardFiles!.attachments[item], size: 0 }))]);
    setError(problem);
    if (!problem) {
      setForwardIndices(next);
      setClean(false);
    }
  }

  async function saveDraft(closeAfterSave = false) {
    if (actionLock.current || alreadySent) return;
    if (!validBody || !validSubject || payload.to.length > HEADER_LIMIT) {
      setError("Check the message and header length before saving.");
      return;
    }
    const reattach = !!(files.length || forwardIndices.length || payload.reattach);
    const draft = { ...payload, to: replyThread ? "" : payload.to, reattach };
    const serialized = new TextEncoder().encode(JSON.stringify(draft));
    if (serialized.byteLength > 40_000) {
      setError("This draft exceeds 40 KB. Shorten the message to save it.");
      return;
    }
    actionLock.current = true;
    setWorking("save");
    setError("");
    try {
      const result = await requestOrderInbox<{ ok: boolean }>({ action: "saveDraft", id: seed.id, payload: draft });
      if (!result.ok) throw new Error("save_failed");
      if (pending) {
        const savedPending = { ...pending, draftId: seed.id };
        setDelivery(lockKey, savedPending);
        setPending(savedPending);
      }
      setSaved(true);
      setClean(true);
      setConfirmClose(false);
      setNotice(reattach ? "Draft saved. Reattach files when reopening it." : "Draft saved.");
      void client.invalidateQueries({ queryKey: [...MAIL_QUERY_KEY, "drafts"] });
      if (closeAfterSave) onClose();
    } catch {
      setError("Could not save the draft. Your edits are still open.");
    } finally {
      actionLock.current = false;
      setWorking(null);
    }
  }

  function close() {
    if (actionLock.current) return;
    if (!clean) setConfirmClose(true);
    else onClose();
  }

  async function checkDelivery() {
    if (!pending || actionLock.current) return;
    actionLock.current = true;
    setWorking("check");
    setError("");
    try {
      const { status } = await requestOrderInbox<{ status: ReplyStatus | null }>({
        action: "delivery", request_id: pending.id, draft_id: pending.draftId,
      });
      if (status === null) {
        // A delayed original request can still arrive. Reuse the original
        // reservation key even when the server hasn't seen the message yet.
        retryAttempt.current = pending;
        setDelivery(lockKey, null);
        setPending(null);
        setNotice("No delivery attempt found. Check the draft and try again.");
      } else if (status === "sent" || status === "failed") {
        setDelivery("receipt:" + pending.id, status);
        setDelivery("tracking:" + pending.id, null);
        setPending({ ...pending });
      } else {
        setNotice("Delivery is still unconfirmed. No new email was sent.");
      }
    } catch {
      setError("Could not check delivery. Sending remains paused.");
    } finally {
      setWorking(null);
      actionLock.current = false;
    }
  }

  async function send() {
    if (!canSend || actionLock.current || getDelivery(lockKey)) return;
    actionLock.current = true;
    setWorking("send");
    setError("");
    setNotice("");
    let status: ReplyStatus;
    try {
      const forwarded = seed.forwardFiles ? await Promise.all(forwardIndices.map(async (index) =>
        decodeFile(await requestOrderInbox<MailAttachment>({ action: "download", id: seed.forwardFiles!.id, index })))) : [];
      const allFiles = [...files, ...forwarded];
      const problem = attachmentError(allFiles);
      if (problem) {
        setError(problem);
        return;
      }
      const attachments = await Promise.all(allFiles.map(encodeFile));
      // A confirmed failure is retryable. A pending or uncertain attempt stays locked.
      const requestId = retryAttempt.current?.id ?? crypto.randomUUID();
      // The composer ID is also the ID of any future saved draft. Bind it
      // from the very first attempt, even if the draft is saved after a timeout.
      const draftId = retryAttempt.current?.draftId ?? seed.id;
      retryAttempt.current = null;
      const content = { request_id: requestId, draft_id: draftId,
        body: payload.body, ...(attachments.length ? { files: attachments } : {}) };
      const request: SendRequest = replyThread
        ? { ...content, action: "reply", id: replyThread }
        : { ...content, action: payload.mode === "forward" ? "forward" : "compose", to: to.trim(), subject: payload.subject.trim() };
      const lock: PendingDelivery = { id: requestId, composerId: seed.id, status: "sending", draftId };
      setDelivery(lockKey, lock);
      setDelivery("tracking:" + requestId, "sending");
      try {
        const result = await requestOrderInbox<{ status: ReplyStatus }>(request);
        status = result.status;
      } catch (cause) {
        const code = cause instanceof Error ? cause.message : "";
        const rejected = {
          draft_conflict: "Another version of this draft has already been submitted. Check All mail before composing a new message.",
          invalid_files: "The server rejected one or more attachments. Replace them and try again.",
          invalid_recipient: "The server rejected the recipient address.",
          invalid_request: "The server rejected the message. Check the recipient, subject and message.",
          reply_disabled: "Sending is unavailable for this conversation.",
        } as const;
        if (Object.prototype.hasOwnProperty.call(rejected, code)) {
          setDelivery(lockKey, null);
          setDelivery("tracking:" + requestId, null);
          setError(rejected[code as keyof typeof rejected]);
          return;
        }
        // An interrupted request cannot establish whether the provider accepted the message.
        status = "uncertain";
      }
      if (status === "sent" || status === "failed") {
        setDelivery(lockKey, null);
        setDelivery("tracking:" + requestId, null);
      } else {
        const unresolved: PendingDelivery = { ...lock, status: status === "sending" ? "sending" : "uncertain" };
        setDelivery(lockKey, unresolved);
        setPending(unresolved);
      }
      void client.invalidateQueries({ queryKey: MAIL_QUERY_KEY });
      if (status === "sent") {
        let message = replyThread ? "Reply sent." : "Message sent.";
        if (saved) {
          setDelivery("completed-draft:" + seed.id, "sent");
          try {
            const result = await requestOrderInbox<{ ok: boolean }>({ action: "deleteDraft", id: seed.id });
            if (!result.ok) throw new Error("delete_failed");
            void client.invalidateQueries({ queryKey: [...MAIL_QUERY_KEY, "drafts"] });
          } catch {
            message += " The saved draft could not be removed.";

          }
        }
        notify(message);
        onClose();
      } else if (status === "failed") {
        setError(replyThread ? "Reply failed. Your draft is still available." : "Delivery failed. Your message is still available.");
      }
    } catch {
      setError("Could not prepare the selected attachments. Check the files and try again.");
    } finally {
      actionLock.current = false;
      setWorking(null);
    }
  }

  const incoming = details.data?.messages.filter((message) => message.kind === "inbound" && message.status === "received");
  const latestIncoming = incoming?.reduce<InboxMessage | undefined>((latest, message) =>
    !latest || message.created_at > latest.created_at ? message : latest, undefined);

  return <Dialog open onOpenChange={(open) => { if (!open) close(); }}>
    <DialogContent className="max-h-[95dvh] w-[calc(100%-1rem)] max-w-2xl gap-0 overflow-y-auto rounded-xl p-0"
      onCloseAutoFocus={(event) => {
        if (returnFocus.current instanceof HTMLElement && returnFocus.current.isConnected) {
          event.preventDefault();
          returnFocus.current.focus();
        }
      }}>
      <header className="border-b bg-muted/40 px-4 py-4 pe-12 sm:px-6">
        <DialogTitle>{tr(TITLES[payload.mode])}</DialogTitle>
        <DialogDescription className="mt-1">{tr("From and Reply-To")} <bdi className="break-all font-medium">{MAIL_SENDER}</bdi></DialogDescription>
      </header>
      <form className="min-w-0 space-y-4 p-4 sm:p-6" onSubmit={(event) => event.preventDefault()}>
        <div className="grid gap-3 text-sm">
          {replyThread ? <p className="break-all"><span className="font-medium">{tr("To")}</span> <bdi>{to || tr("Loading recipient…")}</bdi></p>
            : <label className="grid gap-1.5 font-medium">{tr("To")}
              <Input type="email" value={payload.to} autoComplete="off" maxLength={HEADER_LIMIT} disabled={!!working}
                placeholder="name@example.com" onChange={(event) => update({ to: event.target.value })} />
              {payload.to.trim() && !validMailRecipient(payload.to) && <span className="font-normal text-destructive">{tr("Enter one external recipient address.")}</span>}
            </label>}
          {!replyThread && <label className="grid gap-1.5 font-medium">{tr("Subject")}
            <Input value={payload.subject} maxLength={HEADER_LIMIT} disabled={!!working} dir="auto" onChange={(event) => update({ subject: event.target.value })} />
          </label>}
        </div>
        {seed.quoteTrimmed && <p role="status" className="text-sm text-muted-foreground">{tr("The quoted email was shortened to fit the message limit.")}</p>}
        {replyThread && !canReply && <p role="status" className="text-sm text-muted-foreground">
          {details.isPending ? tr("Checking reply availability…") : tr("Replying is unavailable for this conversation.")}
        </p>}
        <MailEditor value={payload.body} onChange={(body) => update({ body })} disabled={!!working}
          label={replyThread ? tr("Reply message") : tr("Message")} />
        <div className="flex flex-wrap items-center gap-2">
          <input ref={input} type="file" multiple accept={FILE_ACCEPT} hidden onChange={(event) => {
            addFiles(Array.from(event.target.files ?? []));
            event.target.value = "";
          }} />
          <Button type="button" size="sm" variant="outline" onClick={() => input.current?.click()} disabled={!!working}>
            <Paperclip aria-hidden="true" className="mr-2 h-4 w-4" /> {tr("Attach files")}
          </Button>
          <span className="text-xs text-muted-foreground">{files.length + forwardIndices.length} {tr("/ 10 files · 10 MB total")}</span>
        </div>
        {payload.reattach && <p className="text-sm text-muted-foreground">{tr("This draft previously had attachments. Reattach any files you want to send.")}</p>}
        {files.length > 0 && <ul className="flex flex-wrap gap-2" aria-label={tr("Attached files")}>{files.map((file, index) =>
          <li key={index} className="flex min-w-0 max-w-full items-center gap-2 rounded-lg border bg-muted/25 px-2 text-sm">
            <bdi className="truncate">{file.name}</bdi><Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0"
              disabled={!!working} aria-label={"Remove " + file.name} onClick={() => { setFiles(files.filter((_, i) => i !== index)); setClean(false); setError(""); }}>
              <X aria-hidden="true" className="h-4 w-4" />
            </Button>
          </li>)}</ul>}
        {seed.forwardFiles && seed.forwardFiles.attachments.length > 0 && <fieldset className="space-y-2 text-sm" disabled={!!working}>
          <legend className="mb-1 font-medium">{tr("Include original attachments")}</legend>
          {seed.forwardFiles.attachments.map((name, index) =>
            <label key={index} className="flex items-start gap-2 break-all">
              <input className="mt-1 accent-primary" type="checkbox" checked={forwardIndices.includes(index)}
                disabled={!allowedFile(name)} onChange={() => toggleForwardFile(index)} />
              <bdi>{name}</bdi>{!allowedFile(name) && <span className="text-muted-foreground">{tr("(unsupported)")}</span>}
            </label>)}
        </fieldset>}
        {!aiMode && enabled && canReply && <div className="flex flex-wrap gap-2">
          {latestIncoming && <Button type="button" size="sm" variant="ghost" disabled={!!working} onClick={() => setAiMode("suggest")}>
            <Sparkles aria-hidden="true" className="mr-2 h-4 w-4" /> {tr("Suggest a reply")}
          </Button>}
          <Button type="button" size="sm" variant="ghost" disabled={!!working || !payload.body.trim()} onClick={() => setAiMode("rewrite")}>
            <Sparkles aria-hidden="true" className="mr-2 h-4 w-4" /> {tr("Rewrite with AI")}
          </Button>
        </div>}
        {aiMode && canReply && <MailAiPanel mode={aiMode} source={aiMode === "suggest" ? latestIncoming?.body ?? "" : payload.body}
          threadId={replyThread} onClose={() => setAiMode(null)} onInsert={(body) => { update({ body }); setAiMode(null); }} />}
        {!!locked && <p role="status" className="rounded-lg border bg-muted/40 p-3 text-sm">
          {deliveryPending ? tr("Delivery pending.") : tr("Delivery is pending or uncertain.")} {tr("Sending is paused to avoid a duplicate.")}
          {replyThread ? tr("Check the conversation for updates.") : tr("Check All mail for updates.")}
          {pending && <Button type="button" variant="outline" size="sm" disabled={!!working}
            className="ms-2" onClick={() => void checkDelivery()}>{tr("Check delivery")}</Button>}
        </p>}
        {alreadySent && <p role="status" className="text-sm">{tr("This draft was already sent.")}</p>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {confirmClose && <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3 text-sm" role="group" aria-label={tr("Unsaved changes")}>
          <span>{tr("Close and discard unsaved changes?")}</span>
          <Button type="button" size="sm" disabled={!!working || alreadySent} onClick={() => void saveDraft(true)}>{tr("Save and close")}</Button>
          <Button type="button" size="sm" variant="outline" disabled={!!working} onClick={onClose}>{tr("Discard changes")}</Button>
          <Button type="button" size="sm" variant="ghost" disabled={!!working} onClick={() => setConfirmClose(false)}>{tr("Keep editing")}</Button>
        </div>}
        <footer className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="button" disabled={!canSend} onClick={() => void send()}>
            <Send aria-hidden="true" className="mr-2 h-4 w-4" /> {working === "send" ? tr("Sending…") : tr(replyThread ? "Send reply" : "Send email")}
          </Button>
          <Button type="button" variant="outline" disabled={!!working || alreadySent} onClick={() => void saveDraft()}>
            <Save aria-hidden="true" className="mr-2 h-4 w-4" /> {working === "save" ? tr("Saving…") : tr("Save draft")}
          </Button>
        </footer>
      </form>
    </DialogContent>
  </Dialog>;
}
