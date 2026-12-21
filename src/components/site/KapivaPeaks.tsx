import { useState, type ReactNode } from "react";
import { ChevronLeft, ChevronRight, Leaf, Mountain, Sun } from "lucide-react";
import type { LandingAssets } from "@/lib/landingThemes";
import { useI18n } from "@/lib/i18n";
import { ImageZoom } from "./ImageZoom";
import { ProductDescription } from "./ProductDescription";
import { useProductGallery } from "./useProductGallery";
import "./KapivaPeaks.css";

interface Props {
  autoplay?: boolean;
  name: string;
  brand: string;
  category: string;
  size: string;
  sku: string;
  shortDesc: string;
  longDesc: string;
  usage: string;
  ingredients: string[];
  benefits: string[];
  images: string[];
  assets: LandingAssets;
  buy: ReactNode;
}

function PeaksGallery({ images, name, autoplay }: Pick<Props, "images" | "name" | "autoplay">) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const [expanded, expand] = useState(false);
  const { list, active, src, select, handlers, control, setZoomed } = useProductGallery(images, !!autoplay);
  const other = [...list.slice(active + 1), ...list.slice(0, active)];
  const label = (src: string) => (ar ? "صورة " : "Image ") + (list.indexOf(src) + 1);
  if (!list.length) return null;
  return (
    <div className="kp-gallery" dir="ltr" {...handlers}>
      <div className="kp-grid" data-count={Math.min(3, list.length)}>
        <div className="kp-main">
          <ImageZoom src={src} alt={name} onOpenChange={setZoomed} />
          <div>{control}</div>
          {list.length > 1 && <>
            <button type="button" aria-label={ar ? "الصورة السابقة" : "Previous image"}
              onClick={() => select(other[other.length - 1])}><ChevronLeft /></button>
            <button type="button" aria-label={ar ? "الصورة التالية" : "Next image"}
              onClick={() => select(other[0])}><ChevronRight /></button>
          </>}
        </div>
        {other.slice(0, 2).map((src, i) => {
          const more = i === 1 && list.length > 3 && !expanded;
          return <button type="button" className="kp-preview" key={src}
            aria-label={more ? (ar ? "عرض كل الصور" : "Show all images") : label(src)}
            onClick={() => { select(src); if (more) expand(true); }}>
            <img src={src} alt="" />
            {more && <span>+{list.length - 3}</span>}
          </button>;
        })}
      </div>
      {expanded && list.length > 3 && <div className="kp-rail">
        {list.map(src => <button type="button" key={src} aria-label={label(src)}
          aria-pressed={src === list[active]} onClick={() => select(src)}>
          <img src={src} loading="lazy" alt="" />
        </button>)}
      </div>}
    </div>
  );
}

export function KapivaPeaks({
  autoplay, name, brand, category, size, sku, shortDesc, longDesc, usage, ingredients, benefits, images, assets, buy,
}: Props) {
  const { t } = useI18n();
  const [step, setStep] = useState(0);
  const cover = assets.highlights?.[0];
  const formula = assets.ingredients?.[0];
  const icons = [Mountain, Leaf, Sun];
  const cards = benefits.slice(0, Math.min(3, assets.benefits?.length || 0));
  const lines = benefits.slice(cards.length);
  const highlights = [brand, category, size || (sku ? t("product.sku") + " " + sku : "")].filter(Boolean);
  const usageImage = assets.howToUse?.[step] || assets.howToUse?.[0];
  const title = name.split(/(Gold|جولد)/i);
  return (
    <>
      <section className="kp-hero">
        <div className="fx-inner kp-layout">
          <div className="kp-copy">
            <p className="kp-tag"><Mountain aria-hidden /> {brand}</p>
            <h1>{title.map((part, i) => i % 2 ? <em key={i}>{part}</em> : part)}</h1>
            {shortDesc && <ProductDescription text={shortDesc} />}
            {buy}
            {sku && size && <small>{t("product.sku")} <bdi>{sku}</bdi></small>}
          </div>
          <PeaksGallery autoplay={autoplay} images={images} name={name} />
        </div>
      </section>
      <div className="fx-inner kp-body">
        <section id="highlights" className="kp-highlights" aria-label={t("landing.highlights.title")}>
          <div className="kp-facts">{highlights.map((fact, i) => {
            const Icon = icons[i];
            return <span key={i}><Icon aria-hidden />{fact}</span>;
          })}</div>
          {cover && <img className="kp-banner" src={cover} alt={name} loading="lazy" />}
        </section>
        {benefits.length > 0 && <section id="benefits">
          <p className="kp-tag">{t("product.benefits")}</p>
          <h2>{t("landing.benefits.title")}</h2>
          <div className="kp-cards">
            {cards.map((text, i) => <figure key={i}>
              <img src={assets.benefits[i]} alt="" loading="lazy" />
              <span aria-hidden>0{i + 1}</span>
              <figcaption>{text}</figcaption>
            </figure>)}
          </div>
          {lines.length > 0 && <ul className="kp-list">{lines.map((text,i) => <li key={i}>{text}</li>)}</ul>}
        </section>}
        {(formula || ingredients.length > 0) && <section className="kp-pair" id="ingredients">
          {formula && <img src={formula} alt="" loading="lazy" />}
          <div><h2>{t("product.ingredients")}</h2>
            <ul className="kp-list">{ingredients.map((text, i) => <li key={i}>{text}</li>)}</ul>
          </div>
        </section>}
        {(usage || usageImage) && <section className="kp-pair" id="usage">
          {usageImage && <img src={usageImage} alt="" loading="lazy" />}
          <div><h2>{t("product.usage")}</h2>
            <ProductDescription text={usage} />
            {assets.howToUse?.length > 1 && <div className="kp-steps">
              {assets.howToUse.map((src, i) => <button key={src} type="button"
                aria-pressed={usageImage === src} onClick={() => setStep(i)}>0{i + 1}</button>)}
            </div>}
          </div>
        </section>}
        {longDesc && <section id="description" className="kp-details">
          <details><summary>{t("product.description")}</summary>
            <ProductDescription text={longDesc} />
          </details>
        </section>}
      </div>
    </>
  );
}
