import { useProductGallery } from "./useProductGallery";
import { ChevronRight } from "lucide-react";
import { ImageZoom } from "@/components/site/ImageZoom";
import { Bubbles } from "@/components/site/FlexitolDecor";
import { useI18n } from "@/lib/i18n";

export type FlexitolGalleryMode = "pack" | "photo" | "card";

interface Props {
  /** Main image first. Blanks and repeats are ignored. */
  images: string[];
  alt: string;
  autoplay?: boolean;
  /**
   * pack: the image floats in the water hero (Aqua).
   * photo: a gallery image fills the frame with the pack in a medallion;
   *        the main image on its own is shown as the pack (Care routine).
   * card: the image sits in a square product card (Quick shop).
   */
  mode: FlexitolGalleryMode;
  botanical?: boolean;
  campaignLayout?: boolean;
  cover?: string;
  seal?: { value: string; label: string } | null;
}

/**
 * Hero artwork with selectable thumbnails and click-to-zoom.
 *
 * The picked image belongs to the product it was picked on: switching
 * products starts again from that product's own opening image.
 */
export function FlexitolGallery({ images, alt, autoplay, mode, seal, botanical, campaignLayout, cover }: Props) {
  const { lang } = useI18n();
  const isAr = lang === "ar";
  const { list, active, src, select, handlers, control, setZoomed } =
    useProductGallery(images, !!autoplay, mode === "photo" && images[0] !== cover);
  const pick = (index: number) => select(list[index]);
  const withMedallion = mode === "photo" && active > 0;
  const withSeal = !!seal && active === 0;

  return (
    <div className="fx-hero-art" {...handlers}>
      <div className={`fx-art ${withMedallion ? "fx-art--photo" : "fx-art--pack"}`}>
        {control}
        {mode === "pack" && (
          <>
            <Bubbles />
            <span className="fx-art-shadow" aria-hidden />
          </>
        )}
        {withMedallion && (
          <div className="fx-art-photo">
            <ImageZoom onOpenChange={setZoomed} src={src} alt={alt} className="fx-zoom" badgePosition="end" />
          </div>
        )}
        {!withMedallion && src && (
          <div className={`fx-art-media${active === 0 ? " fx-main-pack" : ""}${src === cover ? " fx-cover" : ""}`}>
            <ImageZoom onOpenChange={setZoomed} src={src} alt={alt} className="fx-zoom" badgePosition={withSeal || botanical || campaignLayout ? "start" : undefined} />
          </div>
        )}
        {withMedallion && list[0] && (
          <div className="fx-medallion">
            <ImageZoom onOpenChange={setZoomed} src={list[0]} alt="" className="fx-zoom" badgePosition="circle" />
          </div>
        )}
        {withSeal && (
          <p className={`fx-seal${seal.value.length > 6 ? " fx-seal--long" : ""}`}>
            <bdi>{seal.value}</bdi>
            <span>{seal.label}</span>
          </p>
        )}
        {(botanical || campaignLayout) && list.length > 1 && (
          <button
            type="button"
            className={campaignLayout ? "campaign-next" : "abc-next"}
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
