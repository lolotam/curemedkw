import type { ReactNode } from "react";

// The product importer and rewrite tool emit a small Markdown subset.
// Keep the original copy as text, including any literal HTML.
function inline(text: string) {
  return text.replace(/&nbsp;/g, "\u00a0").split(/(\*\*[^*]+\*\*|\*[^*]+\*)/g).map((part, i) => {
    if (i % 2 === 0) return part;
    return part.startsWith("**")
      ? <strong key={i}>{part.slice(2, -2)}</strong>
      : <em key={i}>{part.slice(1, -1)}</em>;
  });
}

const bullet = /^[-*+•]\s+(.+)$/;
const step = /^\d+[.)]\s+(.+)$/;

export function ProductDescription({ text }: { text: string }) {
  const lines = text.split(/\r?\n/).map(line => line.trim());
  const blocks: ReactNode[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line) continue;
    const heading = /^(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      const Tag = heading[1].length <= 2 ? "h3" : "h4";
      blocks.push(<Tag key={i} className="font-bold text-foreground pt-2">{inline(heading[2])}</Tag>);
    } else if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) {
      blocks.push(<hr key={i} />);
    } else if (step.test(line) || bullet.test(line)) {
      const ordered = step.test(line);
      const marker = ordered ? step : bullet;
      const List = ordered ? "ol" : "ul";
      const start = i;
      const items: ReactNode[] = [];
      while (i < lines.length && marker.test(lines[i])) {
        items.push(<li key={i}>{inline(lines[i].replace(marker, "$1"))}</li>);
        i++;
      }
      i--;
      blocks.push(
        <List key={start} className={ordered ? "ps-5 list-decimal space-y-1" : "ps-5 list-disc space-y-1"}>
          {items}
        </List>,
      );
    } else {
      blocks.push(<p key={i}>{inline(line)}</p>);
    }
  }
  return blocks.length ? <div className="space-y-3 leading-relaxed [overflow-wrap:anywhere]">{blocks}</div> : null;
}
