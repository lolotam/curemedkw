import { useAdminText } from "@/lib/adminText";
import { Fragment, useId, useRef, useState } from "react";
import { Bold, Heading, Italic, Link2, List, ListOrdered, Quote, Underline, WrapText } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { BODY_LIMIT } from "@/lib/orderInbox";

const MARKS = /\[([^\]\n]+)\]\((https?:\/\/[^\s()]+)\)|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|\+\+([^+\n]+)\+\+/g;

function safeHref(href: string) {
  try {
    const url = new URL(href);
    if (url.protocol === "https:" || url.protocol === "http:") return url.href;
  } catch {
    // Invalid URLs appear as their original text.
  }
  return null;
}

function inline(text: string) {
  let start = 0;
  const parts: React.ReactNode[] = [];
  for (const match of text.matchAll(MARKS)) {
    const [raw, label, url, bold, italic, underline] = match;
    const index = match.index!;
    parts.push(text.slice(start, index));
    start = index + raw.length;
    const href = url && safeHref(url);
    if (href) parts.push(<a key={index} className="text-primary underline" href={href} target="_blank" rel="noopener noreferrer">{label}</a>);
    else if (bold) parts.push(<strong key={index}>{bold}</strong>);
    else if (italic) parts.push(<em key={index}>{italic}</em>);
    else if (underline) parts.push(<u key={index}>{underline}</u>);
    else parts.push(raw);
  }
  parts.push(text.slice(start));
  return parts;
}

export function MailPreview({ body }: { body: string }) {
  const tr = useAdminText();
  const lines = body.split(/\r?\n/);
  const blocks: React.ReactNode[] = [];
  let index = 0;
  while (index < lines.length) {
    const key = index;
    const line = lines[index++];
    const heading = /^(#{1,3}) (.*)$/.exec(line);
    const marker = /^(-|\d+\.) (.*)$/.exec(line);
    if (heading) {
      const HeadingTag = (["h2", "h3", "h4"] as const)[heading[1].length - 1];
      blocks.push(<HeadingTag key={key} className="mt-1 text-base font-semibold">{inline(heading[2])}</HeadingTag>);
    } else if (marker) {
      const ordered = marker[1] !== "-";
      const pattern = ordered ? /^\d+\. (.*)$/ : /^- (.*)$/;
      const ListTag = ordered ? "ol" : "ul";
      const items = [marker[2]];
      for (let item = pattern.exec(lines[index] ?? ""); item; item = pattern.exec(lines[index] ?? "")) {
        items.push(item[1]);
        index++;
      }
      blocks.push(<ListTag key={key} className={ordered ? "list-decimal ps-6" : "list-disc ps-6"}>{items.map((item, i) => <li key={i}>{inline(item)}</li>)}</ListTag>);
    } else if (line.startsWith("> ")) {
      blocks.push(<blockquote key={key} className="border-s-2 ps-3 text-muted-foreground">{inline(line.slice(2))}</blockquote>);
    } else {
      blocks.push(<Fragment key={key}>{inline(line)}<br /></Fragment>);
    }
  }
  return <div dir="auto" className="min-h-32 whitespace-pre-wrap break-words rounded-lg border bg-muted/25 p-3 text-sm leading-relaxed">{body ? blocks : tr("Nothing to preview yet.")}</div>;
}

const TOOLS = [
  { label: "Bold", icon: Bold, start: "**", end: "**", sample: "bold text" },
  { label: "Italic", icon: Italic, start: "*", end: "*", sample: "italic text" },
  { label: "Underline", icon: Underline, start: "++", end: "++", sample: "underlined text" },
  { label: "Link", icon: Link2, start: "[", end: "](https://example.com)", sample: "link text" },
  { label: "Heading", icon: Heading, start: "## ", end: "", sample: "Heading", block: true },
  { label: "Bulleted list", icon: List, start: "- ", end: "", sample: "List item", block: true },
  { label: "Numbered list", icon: ListOrdered, start: "1. ", end: "", sample: "List item", block: true },
  { label: "Quote", icon: Quote, start: "> ", end: "", sample: "Quoted text", block: true },
  { label: "Line break", icon: WrapText, start: "\n", end: "", sample: "" },
];

export function MailEditor({ value, onChange, disabled, label }: {
  value: string; onChange: (value: string) => void; disabled: boolean; label: string;
}) {
  const tr = useAdminText();
  const id = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [preview, setPreview] = useState(false);

  function format(tool: typeof TOOLS[number]) {
    const field = input.current;
    if (!field) return;
    const { selectionStart, selectionEnd } = field;
    const start = tool.block ? value.lastIndexOf("\n", selectionStart - 1) + 1 : selectionStart;
    const selected = value.slice(start, selectionEnd) || tool.sample;
    const insertion = tool.block ? selected.split("\n").map((line) => tool.start + line).join("\n") : tool.start + selected + tool.end;
    const next = value.slice(0, start) + insertion + value.slice(selectionEnd);
    if (next.length > BODY_LIMIT) return;
    onChange(next);
    window.requestAnimationFrame(() => {
      field.focus();
      field.setSelectionRange(start + tool.start.length, start + insertion.length - tool.end.length);
    });
  }

  return <div className="space-y-2">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <label htmlFor={preview ? undefined : id} className="text-sm font-medium">{label}</label>
      <Button type="button" variant="ghost" size="sm" aria-pressed={preview} onClick={() => setPreview(!preview)}>
        {preview ? tr("Edit message") : tr("Preview formatting")}
      </Button>
    </div>
    {preview ? <MailPreview body={value} /> : <>
      <div className="flex flex-wrap gap-1 rounded-lg border bg-muted/25 p-1" role="group" aria-label={tr("Message formatting")}>
        {TOOLS.map((tool) => <Button key={tool.label} type="button" variant="ghost" size="icon" className="h-8 w-8"
          aria-label={tr(tool.label)} title={tr(tool.label)} disabled={disabled} onClick={() => format(tool)}>
          <tool.icon aria-hidden="true" className="h-4 w-4" />
        </Button>)}
      </div>
      <Textarea ref={input} id={id} dir="auto" value={value} maxLength={BODY_LIMIT} disabled={disabled} rows={6}
        aria-describedby={id + "-count"} className="resize-y [unicode-bidi:plaintext]" onChange={(event) => onChange(event.target.value)} />
    </>}
    <p id={id + "-count"} className="text-xs tabular-nums text-muted-foreground">{value.length} / {BODY_LIMIT}</p>
  </div>;
}
