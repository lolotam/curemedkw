import { useEffect, useRef, useState, type HTMLAttributes } from "react";
import { Pause, Play } from "lucide-react";
import { useLandingReducedMotion } from "@/components/landing/useLandingReducedMotion";
import { GALLERY_INTERVAL_MS } from "@/lib/galleryAutoplay";
import { useI18n } from "@/lib/i18n";
import { galleryImages } from "./FlexitolLandingContent";

const pauseKey = "curemed.galleryPaused";

// Each gallery is keyed by product. Keep the selected URL when an earlier
// thumbnail fails, and never advance onto a known broken image.
export function useProductGallery(images: string[], enabled: boolean, startOnPhoto = false) {
  const { lang } = useI18n();
  const reduced = useLandingReducedMotion();
  const [failed, setFailed] = useState<string[]>([]);
  const list = galleryImages("", images).filter(src => !failed.includes(src));
  const [selected, select] = useState(() => (startOnPhoto && list[1]) || list[0]);
  const active = Math.max(0, list.indexOf(selected));
  const src = list[active];
  const next = list[active + 1] ?? list[0];
  const [hover, setHover] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  const [zoomed, setDialogOpen] = useState(false);
  const setZoomed = (open: boolean) => {
    // A modal can take the pointer without a leave event on the original image.
    if (open) {
      setHover(false);
      setFocused(false);
    }
    setDialogOpen(open);
  };
  const [hidden, setHidden] = useState(() => typeof document !== "undefined" && document.hidden);
  const [paused, setPaused] = useState(() => {
    try { return sessionStorage.getItem(pauseKey) === "1"; } catch { return false; }
  });
  const pointerFocus = useRef(false);
  const [interaction, restart] = useState(0);
  const canPlay = enabled && !reduced && list.length > 1;
  const running = canPlay && !paused && !hover && !pressed && !focused && !zoomed && !hidden;

  useEffect(() => {
    const visibility = () => setHidden(document.hidden);
    const release = () => {
      pointerFocus.current = false;
      setPressed(false);
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pointerup", release, true);
    window.addEventListener("pointercancel", release, true);
    window.addEventListener("blur", release);
    return () => {
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pointerup", release, true);
      window.removeEventListener("pointercancel", release, true);
      window.removeEventListener("blur", release);
    };
  }, []);

  useEffect(() => {
    if (!running) return;
    const timer = window.setTimeout(() => select(next), GALLERY_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [running, src, next, interaction]);

  const handlers: HTMLAttributes<HTMLDivElement> = {
    "aria-live": "off",
    onPointerEnter: e => {
      if (e.pointerType === "mouse" && e.currentTarget.contains(e.target as Node)) setHover(true);
    },
    onPointerLeave: e => { if (e.pointerType === "mouse") setHover(false); },
    onPointerDownCapture: () => {
      pointerFocus.current = true;
      setFocused(false);
      setPressed(true);
    },
    // Touch can leave a thumbnail focused indefinitely after release.
    // The portalled zoom dialog also bubbles React events through the gallery.
    // Its focus must not leave the gallery paused after the dialog unmounts.
    onFocusCapture: e => {
      if (e.target instanceof Element && e.currentTarget.contains(e.target) &&
          !pointerFocus.current && e.target.matches(":focus-visible")) {
        setFocused(true);
      }
    },
    onKeyDownCapture: e => { if (e.currentTarget.contains(e.target as Node)) setFocused(true); },
    onBlurCapture: () => setFocused(false),
    onClickCapture: () => restart(n => n + 1),
    onErrorCapture: e => {
      const url = e.target instanceof HTMLImageElement && e.target.getAttribute("src");
      if (url && list.includes(url)) setFailed(prev => prev.includes(url) ? prev : [...prev, url]);
    },
  };

  const label = paused
    ? (lang === "ar" ? "استئناف عرض صور المنتج" : "Resume product slideshow")
    : (lang === "ar" ? "إيقاف عرض صور المنتج مؤقتًا" : "Pause product slideshow");
  const control = canPlay && (
    <button type="button" aria-label={label} title={label}
      className="gallery-playback absolute top-3 end-3 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/60 text-white shadow-sm hover:bg-black/80 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2"
      onClick={() => {
        setPaused(!paused);
        try { sessionStorage.setItem(pauseKey, paused ? "0" : "1"); } catch { /* Local pause still works. */ }
      }}>
      {paused ? <Play size={16} aria-hidden /> : <Pause size={16} aria-hidden />}
    </button>
  );
  return { list, active, src, select, handlers, control, setZoomed };
}
