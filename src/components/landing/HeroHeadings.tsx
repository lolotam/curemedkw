import { useEffect, useMemo, useState } from "react";

// The project's ES2020 typings predate Intl.Segmenter.
type Segmenter = new () => { segment: (text: string) => Iterable<{ segment: string }> };

function splitClusters(text: string) {
  const Graphemes = (Intl as typeof Intl & { Segmenter?: Segmenter }).Segmenter;
  // Older browsers reveal whole words, preserving flags, joined emoji,
  // Arabic diacritics and the original whitespace without a polyfill.
  if (!Graphemes) return text.match(/\s+|\S+/gu) ?? [];
  return Array.from(new Graphemes().segment(text), (part) => part.segment);
}

// Keep both runs in flow for stable line wrapping and Arabic joining. The
// heading's accessible name is always complete, even on the first frame.
function reveal(clusters: string[], count: number) {
  return <span aria-hidden="true">{clusters.slice(0, count).join("")}<span
    style={{ visibility: "hidden" }}>{clusters.slice(count).join("")}</span></span>;
}

type Props = { title: string; description: string; animate: boolean; interval: number };

export function HeroHeadings({ title, description, animate, interval }: Props) {
  const headline = useMemo(() => splitClusters(title), [title]);
  const subtitle = useMemo(() => splitClusters(description), [description]);
  const [elapsed, setElapsed] = useState(0);
  // Leave at least 40% of each automatic slide for reading. Manual slides
  // use the same upper bound as the standard four-second interval.
  const duration = Math.min(2100, interval > 0 ? interval * 600 : 2100);
  const titleMs = subtitle.length ? duration * 0.45 : Math.min(duration, 1100);
  const end = subtitle.length ? duration : titleMs;

  useEffect(() => {
    if (!animate) return;
    const start = performance.now();
    setElapsed(0);
    const timer = window.setInterval(() => {
      const ms = performance.now() - start;
      setElapsed(ms);
      if (ms >= end) window.clearInterval(timer);
    }, 30);
    return () => window.clearInterval(timer);
  }, [animate, end]);

  if (!animate || elapsed >= end) return <>
    <h1>{title}</h1>
    {description && <h2>{description}</h2>}
  </>;
  const first = Math.ceil(headline.length * elapsed / titleMs);
  const second = subtitle.length && Math.ceil(subtitle.length * Math.max(0, elapsed - titleMs) / (duration - titleMs));
  return <>
    <h1 aria-label={title}>{reveal(headline, first)}</h1>
    {description && <h2 aria-label={description}>{reveal(subtitle, second)}</h2>}
  </>;
}
