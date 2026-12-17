import { useAdminText } from "@/lib/adminText";
import { useId, useState } from "react";
import { ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BODY_LIMIT, requestOrderInbox, type AiMode, type AiPreview } from "@/lib/orderInbox";

export function MailAiPanel({ mode, source, threadId, onInsert, onClose }: {
  mode: AiMode; source: string; threadId?: string; onInsert: (text: string) => void; onClose: () => void;
}) {
  const tr = useAdminText();
  const id = useId();
  const [text, setText] = useState(source.slice(0, BODY_LIMIT));
  const [preview, setPreview] = useState<AiPreview | null>(null);
  const [proposal, setProposal] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function reviewRedaction() {
    setBusy(true);
    setError("");
    try {
      setPreview(await requestOrderInbox<AiPreview>({ action: "aiPreview", mode, text, ...(threadId ? { id: threadId } : {}) }));
    } catch {
      setError("Could not prepare the redacted preview.");
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!preview || busy) return;
    setBusy(true);
    setError("");
    try {
      const { text, token } = preview;
      const result = await requestOrderInbox<{ text: string }>({ action: "aiApply", mode, text, token });
      setPreview(null);
      if (!result.text?.trim()) setError("The assistant returned an empty proposal.");
      else setProposal(result.text);
    } catch {
      setPreview(null);
      setError("Could not generate a proposal. Prepare a new redacted preview to try again.");
    } finally {
      setBusy(false);
    }
  }

  return <section aria-labelledby={id} className="space-y-3 rounded-xl border bg-muted/25 p-3 sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 id={id} className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck aria-hidden="true" className="h-4 w-4" />
        {mode === "suggest" ? tr("Suggest a reply") : tr("Rewrite message")}
      </h3>
      <Button type="button" size="sm" variant="ghost" onClick={onClose}>{tr("Close assistant")}</Button>
    </div>
    {!preview && !proposal && <>
      <label htmlFor={id + "-source"} className="block text-sm">{tr("Edit the text you want to submit for redaction")}</label>
      <p className="text-xs text-muted-foreground">{tr("Keep only the excerpt you need. Remove names and medical details. Automatic redaction can miss sensitive wording.")}</p>
      <Textarea id={id + "-source"} value={text} dir="auto" maxLength={BODY_LIMIT} disabled={busy} onChange={(event) => setText(event.target.value)} />
      <Button type="button" size="sm" variant="outline" disabled={busy || !text.trim()} onClick={() => void reviewRedaction()}>
        {busy ? tr("Preparing preview…") : tr("Preview redaction")}
      </Button>
    </>}
    {preview && <>
      <p className="text-sm font-medium">{tr("Review the redacted text before sending it to")} {preview.model}.</p>
      <p dir="auto" className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border bg-background p-3 text-sm">{preview.text}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" disabled={busy || !preview.text.trim()} onClick={() => void approve()}>
          {busy ? tr("Generating proposal…") : tr("Approve redacted text and generate")}
        </Button>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => setPreview(null)}>{tr("Edit source")}</Button>
      </div>
    </>}
    {proposal && <>
      <p className="text-sm font-medium">{tr("Proposed message")}</p>
      <p dir="auto" className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-lg border bg-background p-3 text-sm">{proposal}</p>
      {proposal.length > BODY_LIMIT && <p role="alert" className="text-sm text-destructive">{tr("The proposal exceeds the message limit.")}</p>}
      <Button type="button" size="sm" disabled={proposal.length > BODY_LIMIT} onClick={() => onInsert(proposal)}>{tr("Use proposal in message")}</Button>
    </>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
