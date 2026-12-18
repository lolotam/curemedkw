import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import { useLandingMedia } from "./useLandingMedia";

const minimumVisible = 0.01;
// Keep at most one explicit request alive without a visibility signal.
let releaseRequestedVideo: (() => void) | undefined;

export function LandingVideo({ reference, image, label, className, reel = false, onHover, onSourceChange }: {
  reference: string; image?: string; label: string; className?: string; reel?: boolean;
  onHover?: (video: HTMLVideoElement, entered: boolean) => void;
  onSourceChange?: () => void;
}) {
  const { lang } = useI18n();
  const video = useRef<HTMLVideoElement>(null);
  const loadButton = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [requested, setRequested] = useState<string>();
  const uploaded = reference.startsWith("asset:");
  const enabled = !uploaded || visible || requested === reference;
  const source = useLandingMedia(enabled ? reference : undefined);
  const poster = useLandingMedia(enabled || !image?.startsWith("asset:") ? image : undefined);
  const releaseRequest = useCallback(() => {
    if (releaseRequestedVideo === releaseRequest) releaseRequestedVideo = undefined;
    setRequested(undefined);
  }, []);

  useEffect(() => {
    const node = video.current;
    if (!uploaded || !node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const inView = entry.intersectionRatio >= minimumVisible;
      setVisible(inView);
      if (!inView) releaseRequest();
    }, { threshold: minimumVisible });
    observer.observe(node);
    return () => observer.disconnect();
  }, [uploaded, releaseRequest]);

  useEffect(() => () => {
    if (releaseRequestedVideo === releaseRequest) releaseRequestedVideo = undefined;
  }, [releaseRequest]);

  useEffect(() => {
    if (!source) return;
    if (document.activeElement === loadButton.current) video.current?.focus();
    onSourceChange?.();
  }, [source, onSourceChange]);

  return (
    <div className="lb-video"
      onPointerEnter={(event) => {
        if (event.pointerType === "mouse" && video.current) onHover?.(video.current, true);
      }}
      onPointerLeave={(event) => {
        if (event.pointerType === "mouse" && video.current) onHover?.(video.current, false);
      }}>
      <video ref={video} className={className} src={source} poster={poster} playsInline muted={reel} loop={reel}
        controls={Boolean(source)} preload="none" aria-label={label} aria-hidden={!source || undefined} />
      {uploaded && <button ref={loadButton} type="button" hidden={Boolean(source)}
        onClick={() => {
          if (releaseRequestedVideo !== releaseRequest) releaseRequestedVideo?.();
          releaseRequestedVideo = releaseRequest;
          setRequested(reference);
        }}>
        {lang === "ar" ? "تحميل الفيديو" : "Load video"}
      </button>}
    </div>
  );
}
