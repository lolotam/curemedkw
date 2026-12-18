import { useCallback, useEffect, useRef } from "react";
import { ChevronLeft, ChevronRight, Instagram } from "lucide-react";
import { instagramReelLink, localized, safeLandingMedia, type LandingItem } from "@/lib/landingBuilder";
import { useI18n } from "@/lib/i18n";
import { useLandingMedia } from "./useLandingMedia";
import { useLandingPreview } from "./LandingPreviewContext";
import { useLandingReducedMotion } from "./useLandingReducedMotion";
import { LandingVideo } from "./LandingVideo";

const minimumVisible = 0.65;
const scrollSettleMs = 120;
const touchQuery = "(hover: none) and (pointer: coarse)";

function visibleVideos(rail: HTMLDivElement) {
  const videos = Array.from(rail.querySelectorAll("video"));
  if (!videos.length) return [];
  let left = 0, right = document.documentElement.clientWidth;
  let top = 0, bottom = document.documentElement.clientHeight;

  // The editor preview is itself a scroll container. Include it and the rail in the clipping bounds.
  for (let node: HTMLElement | null = rail; node && node !== document.body; node = node.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(node);
    if (overflowX === "visible" && overflowY === "visible") continue;
    const rect = node.getBoundingClientRect();
    if (overflowX !== "visible") {
      left = Math.max(left, rect.left + node.clientLeft);
      right = Math.min(right, rect.left + node.clientLeft + node.clientWidth);
    }
    if (overflowY !== "visible") {
      top = Math.max(top, rect.top + node.clientTop);
      bottom = Math.min(bottom, rect.top + node.clientTop + node.clientHeight);
    }
  }

  return videos.flatMap((video) => {
    const rect = video.getBoundingClientRect();
    const width = Math.max(0, Math.min(rect.right, right) - Math.max(rect.left, left));
    const height = Math.max(0, Math.min(rect.bottom, bottom) - Math.max(rect.top, top));
    const ratio = width * height / (rect.width * rect.height);
    const distance = Math.abs((rect.left + rect.right) / 2 - (left + right) / 2);
    return ratio >= minimumVisible ? [{ video, ratio, distance }] : [];
  }).sort((a, b) => b.ratio - a.ratio || a.distance - b.distance).map(({ video }) => video);
}

export function LandingReels({ items }: { items: LandingItem[] }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const rail = useRef<HTMLDivElement>(null);
  const active = useRef<HTMLVideoElement>();
  const manuallyPlaying = useRef<HTMLVideoElement>();
  const manuallyPaused = useRef(new WeakSet<HTMLVideoElement>());
  const hovered = useRef<HTMLVideoElement>();
  const reduced = useLandingReducedMotion();
  const valid = items.filter((item) => instagramReelLink(item.href));
  const hasReels = valid.length > 0;

  const stop = useCallback(() => {
    const previous = active.current;
    active.current = undefined;
    manuallyPlaying.current = undefined;
    previous?.pause();
  }, []);

  const reconcile = useCallback(() => {
    const node = rail.current;
    if (!node || document.hidden) {
      stop();
      return;
    }

    const visible = visibleVideos(node);
    if (active.current && (!active.current.hasAttribute("src") || !visible.includes(active.current))) stop();
    if (reduced || manuallyPlaying.current) return;

    const touch = globalThis.matchMedia?.(touchQuery).matches;
    const candidate = touch ? visible[0] : visible.find((video) => video === hovered.current);
    if (active.current !== candidate) stop();
    if (!candidate?.hasAttribute("src") || manuallyPaused.current.has(candidate) || !candidate.paused) return;

    active.current = candidate;
    candidate.muted = true;
    void candidate.play().catch(() => {});
  }, [reduced, stop]);

  function scroll(direction: number) {
    const node = rail.current;
    const card = node?.querySelector("article");
    if (!node || !card) return;
    node.scrollBy({ left: direction * (card.offsetWidth + 12), behavior: reduced ? "auto" : "smooth" });
  }

  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    let timer: number | undefined;
    const schedule = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(reconcile, scrollSettleMs);
    };
    const intersection = typeof IntersectionObserver === "undefined" ? undefined : new IntersectionObserver((entries) => {
      const playing = entries.find((entry) => entry.target === active.current);
      if (playing && playing.intersectionRatio < minimumVisible) stop();
      schedule();
    }, { threshold: [0, minimumVisible, 1] });
    const observeVideos = () => {
      intersection?.disconnect();
      node.querySelectorAll("video").forEach((video) => intersection?.observe(video));
      schedule();
    };
    const onScroll = (event: Event) => {
      const target = event.target;
      if (target === document || (target instanceof Element && target.contains(node))) schedule();
    };
    const mutations = new MutationObserver(observeVideos);
    mutations.observe(node, { childList: true, subtree: true });
    const pointer = globalThis.matchMedia?.(touchQuery);
    observeVideos();
    document.addEventListener("scroll", onScroll, true);
    document.addEventListener("visibilitychange", reconcile);
    window.addEventListener("resize", schedule);
    pointer?.addEventListener("change", reconcile);
    return () => {
      window.clearTimeout(timer);
      intersection?.disconnect();
      mutations.disconnect();
      document.removeEventListener("scroll", onScroll, true);
      document.removeEventListener("visibilitychange", reconcile);
      window.removeEventListener("resize", schedule);
      pointer?.removeEventListener("change", reconcile);
      stop();
    };
  }, [hasReels, reconcile, stop]);

  if (!hasReels) return null;
  return (
    <div className="lb-reels">
      <div className="lb-reel-controls" dir="ltr">
        <button type="button" onClick={() => scroll(-1)} aria-label={ar ? "تمرير لليسار" : "Scroll left"}><ChevronLeft /></button>
        <button type="button" onClick={() => scroll(1)} aria-label={ar ? "تمرير لليمين" : "Scroll right"}><ChevronRight /></button>
      </div>
      <div className="lb-reel-rail" ref={rail} tabIndex={0}
        role="region" aria-label={ar ? "مقاطع إنستغرام" : "Instagram reels"}
        onCanPlay={reconcile}
        onPlay={(event) => {
          const video = event.target;
          if (!(video instanceof HTMLVideoElement) || video.paused) return;
          if (document.hidden) {
            video.pause();
            return;
          }
          const resumed = manuallyPaused.current.delete(video);
          if (video !== active.current) {
            stop();
            active.current = video;
            manuallyPlaying.current = video;
          } else if (resumed) {
            manuallyPlaying.current = video;
          }
        }}
        onPause={(event) => {
          const video = active.current;
          if (!video?.paused || !video.hasAttribute("src") || event.target !== video) return;
          manuallyPaused.current.add(video);
          manuallyPlaying.current = undefined;
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
          event.preventDefault();
          scroll(event.key === "ArrowLeft" ? -1 : 1);
        }}>
        {valid.map((item) => <Reel key={item.id} item={item} onSourceChange={reconcile} onHover={(video, entered) => {
          if (entered) hovered.current = video;
          else {
            if (hovered.current === video) hovered.current = undefined;
            if (active.current === video && manuallyPlaying.current !== video) stop();
          }
          reconcile();
        }} />)}
      </div>
    </div>
  );
}

function Reel({ item, onHover, onSourceChange }: {
  item: LandingItem; onHover: (video: HTMLVideoElement, entered: boolean) => void; onSourceChange: () => void;
}) {
  const { lang } = useI18n();
  const preview = useLandingPreview();
  const label = localized(item.title, lang) || (lang === "ar" ? "شاهد على إنستغرام" : "Watch on Instagram");
  const reference = safeLandingMedia(item.video);
  const poster = useLandingMedia(reference ? undefined : item.image);
  const link = instagramReelLink(item.href);
  const cover = <>{poster && <img src={poster} alt="" loading="lazy" />}<span><Instagram size={18} />{label}</span></>;
  const target = preview ? undefined : link;
  return (
    <article className="lb-reel">
      {reference ? (
        <>
          <LandingVideo key={reference} reference={reference} image={item.image} label={label}
            reel onHover={onHover} onSourceChange={onSourceChange} />
          <a href={target} target="_blank" rel="noopener noreferrer"><Instagram size={16} />{label}</a>
        </>
      ) : (
        <a className="lb-reel-cover" href={target} target="_blank" rel="noopener noreferrer">{cover}</a>
      )}
    </article>
  );
}
