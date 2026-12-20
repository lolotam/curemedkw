import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { ImageZoom } from "@/components/site/ImageZoom";
import { Bubbles } from "@/components/site/FlexitolDecor";
import { useI18n } from "@/lib/i18n";

export type FlexitolGalleryMode = "pack" | "photo" | "card";

interface Props {
  /** Main image first. Blanks and repeats are ignored. */
  images: string[];
  alt: string;
  productId: string;
  /**
   * pack: the image floats in the water hero (Aqua).
   * photo: a gallery image fills the frame with the pack in a medallion;
   *        the main image on its own is shown as the pack (Care routine).
   * card: the image sits in a square product card (Quick shop).
   */
  mode: FlexitolGalleryMode;
  botanical?: boolean;
  cover?: string;
  seal?: { value: string; label: string } | null;
}

/**
 * Hero artwork with selectable thumbnails and click-to-zoom.
 *
 * The picked image belongs to the product it was picked on: switching
 * products starts again from that product's own opening image.
 */
export function FlexitolGallery({ images, alt, productId, mode, seal, botanical, cover }: Props) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const sources = Array.from(
    new Set(
      images.filter((src): src is string => typeof src === "string" && src !== ""),
    ),
  );
  // Care routine opens on the first lifestyle shot, with the pack in the
  // medallion; the other styles open on the pack itself.
  const first = mode === "photo" && sources.length > 1 ? 1 : 0;
  const [selection, setSelection] = useState(() => ({ productId, index: first }));
  const [failed, setFailed] = useState<ReadonlySet<string>>(() => new Set());
  if (selection.productId !== productId) {
    setSelection({ productId, index: first });
    setFailed(new Set());
  }

  // Keep the source index so a failed thumbnail before the selection
  // never changes the photo the shopper is looking at.
  const list = botanical ? sources.filter(url => !failed.has(url)) : sources;
  const active = botanical
    ? Math.max(0, list.indexOf(sources[selection.index]))
    : Math.min(selection.index, list.length - 1);
  const pick = (index: number) => setSelection({ productId, index: sources.indexOf(list[index]) });
  const src = list[active] ?? "";
  const withMedallion = mode === "photo" && active > 0;
  const withSeal = !!seal && active === 0;

  return (
    <div
      className="fx-hero-art"
      onErrorCapture={botanical ? event => {
        const url = event.target instanceof HTMLImageElement && event.target.getAttribute("src");
        if (url && sources.includes(url)) {
          setFailed(prev => prev.has(url) ? prev : new Set(prev).add(url));
        }
      } : undefined}
    >
      <div className={`fx-art ${withMedallion ? "fx-art--photo" : "fx-art--pack"}`}>
        {mode === "pack" && (
          <>
            <Bubbles />
            <span className="fx-art-shadow" aria-hidden />
          </>
        )}
        {withMedallion && (
          <div className="fx-art-photo">
            <ImageZoom src={src} alt={alt} className="fx-zoom" badgePosition="end" />
          </div>
        )}
        {!withMedallion && src && (
          <div className={`fx-art-media${active === 0 ? " fx-main-pack" : ""}${src === cover ? " fx-cover" : ""}`}>
            <ImageZoom src={src} alt={alt} className="fx-zoom" badgePosition={withSeal || botanical ? "start" : undefined} />
          </div>
        )}
        {withMedallion && list[0] && (
          <div className="fx-medallion">
            <ImageZoom src={list[0]} alt="" className="fx-zoom" badgePosition="circle" />
          </div>
        )}
        {withSeal && (
          <p className={`fx-seal${seal.value.length > 6 ? " fx-seal--long" : ""}`}>
            <bdi>{seal.value}</bdi>
            <span>{seal.label}</span>
          </p>
        )}
        {botanical && list.length > 1 && (
          <button
            type="button"
            className="abc-next"
            aria-label={isAr ? "الصورة التالية" : "Next image"}
            onClick={() => pick((active + 1) % list.length)}
          >
            <ChevronRight className="rtl:rotate-180" aria-hidden />
          </button>
        )}
      </div>
      {list.length > 1 && (
        <div
          className="fx-thumbs"
          role="group"
          aria-label={isAr ? "صور المنتج" : "Product images"}
        >
          {list.map((image, index) => (
            <button
              key={image}
              type="button"
              className="fx-thumb"
              aria-pressed={index === active}
              aria-label={isAr ? `صورة ${index + 1}` : `Image ${index + 1}`}
              onClick={() => pick(index)}
            >
              <img src={image} alt="" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
