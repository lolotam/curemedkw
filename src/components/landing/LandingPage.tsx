import { Children, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, ChevronLeft, ChevronRight, Pause, Play } from "lucide-react";
import useEmblaCarousel from "embla-carousel-react";
import { useI18n } from "@/lib/i18n";
import { useProducts, type Product } from "@/lib/db";
import { BRAND_LIST } from "@/lib/brands";
import { SiteLayout } from "@/components/site/SiteLayout";
import { SiteHeader } from "@/components/site/SiteHeader";
import { SiteFooter } from "@/components/site/SiteFooter";
import {
  defaultLandingLimit, instagramReelLink, landingProductPath, landingUsesAutomatic, localized,
  PRODUCT_SHELVES, resolveLandingItemProduct, safeLandingLink, safeLandingMedia, sectionTitles,
  type LandingDocument, type LandingItem, type LandingSection,
} from "@/lib/landingBuilder";
import { LandingAnchor } from "./LandingAnchor";
import { HeroHeadings } from "./HeroHeadings";
import { CategoryTiles, Finder, ProductShelf, RecentlyViewed, Reviews } from "./LandingCatalogSections";
import { LandingPreviewContext, useLandingPreview } from "./LandingPreviewContext";
import { LandingProductCard } from "./LandingProductCard";
import { LandingReels } from "./LandingReels";
import { LandingSearch } from "./LandingSearch";
import { LandingVideo } from "./LandingVideo";
import { useLandingMedia } from "./useLandingMedia";
import { useLandingReducedMotion } from "./useLandingReducedMotion";
import "./landing.css";

export function LandingPage({ document, preview = false, children }: {
  document: LandingDocument; preview?: boolean; children?: ReactNode;
}) {
  return (
    <LandingPreviewContext.Provider value={preview}>
      <LandingFrame document={document} preview={preview}>{children}</LandingFrame>
    </LandingPreviewContext.Provider>
  );
}

function LandingFrame({ document, preview, children }: {
  document: LandingDocument; preview: boolean; children?: ReactNode;
}) {
  const { data: products = [] } = useProducts();
  const { lang, dir } = useI18n();
  // Store identity is resolved by StoreLogo inside the shared header/footer.
  // Legacy header/footer logo references stay inactive and are never fetched.
  const header = <SiteHeader landing={document.header} preview={preview} search={<LandingSearch products={products} />} />;
  const footer = <SiteFooter landing={document.footer} preview={preview} />;
  const body = <>
    {children}
    {!document.sections.some((section) => section.type === "hero" && section.enabled) && <h1 className="sr-only">CureMed Kuwait</h1>}
    {document.sections.filter((section) => section.enabled).map((section) => (
      <LandingBlock key={section.id} section={section} products={products} />
    ))}
  </>;
  return (
    <div className="lb-frame" lang={lang} dir={dir} data-palette={document.theme.palette} data-type={document.theme.typography}
      data-spacing={document.theme.spacing} data-preview={preview || undefined}>
      {preview ? <>{header}<div>{body}</div>{footer}</> : <SiteLayout header={header} footer={footer}>{body}</SiteLayout>}
    </div>
  );
}

function Media({ item, className, allowVideo = false, eager = false, backdrop = false }: {
  item: LandingItem; className?: string; allowVideo?: boolean; eager?: boolean; backdrop?: boolean;
}) {
  const video = allowVideo ? safeLandingMedia(item.video) : undefined;
  const image = useLandingMedia(video ? undefined : item.image);
  const { lang } = useI18n();
  const name = localized(item.title, lang) || (lang === "ar" ? "فيديو كيورميد" : "CureMed video");
  if (video) return <LandingVideo key={video} reference={video} image={item.image} label={name} className={className} />;
  if (!image) return null;
  return <>
    {backdrop && <img className="lb-hero-backdrop" aria-hidden="true" src={image} alt="" />}
    <img className={className} src={image} alt="" loading={eager ? "eager" : "lazy"} {...(eager && { fetchpriority: "high" })} />
  </>;
}

function heroContent(item: LandingItem | undefined, section: LandingSection, products: Product[], lang: "en" | "ar") {
  const product = item && resolveLandingItemProduct(item, products);
  const ar = lang === "ar";
  const slideTitle = localized(item?.title, lang) || (product && ((ar && product.nameAr) || product.name));
  const title = slideTitle || localized(section.settings.title ?? sectionTitles.hero, lang);
  const description = localized(item?.description, lang) || localized(section.settings.description, lang)
    || (!item && (ar ? "تصفّح منتجات وعلامات كيورميد في الكويت." : "Explore CureMed products and brands in Kuwait.")) || "";
  const href = safeLandingLink(item?.href || (product && landingProductPath(product)) || (!item ? "#categories" : ""));
  const label = localized(item?.label, lang) || (ar ? "تصفّح" : "Explore");
  const media = item && (item.image || item.video || product?.mainImage || item.mobile?.image);
  const imageOnly = media && !slideTitle && !description && !href;
  return { title, description, href, label, media, imageOnly, product };
}

function Hero({ section, products, slides }: { section: LandingSection; products: Product[]; slides: LandingItem[] }) {
  const { lang, dir } = useI18n();
  const [active, setActive] = useState(0);
  const [interacting, setInteracting] = useState(false);
  const [paused, setPaused] = useState(false);
  const reduced = useLandingReducedMotion();
  const index = slides.length ? active % slides.length : 0;
  const item = slides[index];
  const heroRef = useRef<HTMLElement>(null);
  const [mobile, setMobile] = useState<boolean>();
  // The editor can show a phone-sized landing container inside a desktop window.
  useEffect(() => {
    const frame = heroRef.current?.closest(".lb-frame");
    if (!frame || typeof ResizeObserver === "undefined") {
      setMobile(false);
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      setMobile(entry.contentRect.width <= 42 * rem);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);
  const interval = section.settings.interval ?? 0;
  function move(delta: number) {
    setActive((current) => (current + delta + slides.length) % slides.length);
  }
  useEffect(() => {
    if (slides.length < 2 || interval < 3 || reduced || paused || interacting || item?.video) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setActive((current) => (current + 1) % slides.length);
    }, interval * 1000);
    return () => window.clearInterval(timer);
  }, [slides.length, interval, reduced, paused, interacting, item?.video, index, lang]);
  const ar = lang === "ar";
  const content = useMemo(() => slides.map((slide) => heroContent(slide, section, products, lang)),
    [slides, section, products, lang]);
  const { title, description, href, label, media, imageOnly, product } =
    content[index] ?? heroContent(undefined, section, products, lang);
  const animateCopy = Boolean(media && !imageOnly && !reduced && !paused);
  useLayoutEffect(() => {
    // Remounting the copy to restart an animation would discard keyboard focus on the link.
    if (!animateCopy || !heroRef.current) return;
    const parts = heroRef.current.querySelectorAll(".lb-hero-copy > :is(h1, h2, .lb-button)");
    const animations = Array.from(parts, (part, i) => part === document.activeElement ? undefined : part.animate?.(
      { opacity: [0, 1], transform: ["translateY(.5rem)", "translateY(0)"] },
      { duration: 420, delay: i * 120, easing: "ease-out", fill: "backwards" },
    ));
    return () => animations.forEach((animation) => animation?.cancel());
  }, [item?.id, lang, animateCopy]);
  const mobileArt = !item?.video ? item?.mobile?.image : undefined;
  const desktopArt = item?.image || product?.mainImage || mobileArt;
  // Wait for the first container measurement before requesting either variant.
  const image = mobileArt && mobile === undefined ? undefined : (mobile && mobileArt) || desktopArt;
  return (
    <section ref={heroRef} id="hero" className={`lb-hero ${media ? "lb-hero-with-media" : ""} ${imageOnly ? "lb-hero-media-only" : ""}`}
      onMouseEnter={() => setInteracting(true)} onMouseLeave={() => setInteracting(false)}
      onFocusCapture={() => setInteracting(true)} onBlurCapture={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setInteracting(false);
      }}
      onKeyDown={(event) => {
        if (slides.length < 2 || (event.target as HTMLElement).tagName === "VIDEO" || !["ArrowLeft", "ArrowRight"].includes(event.key)) return;
        event.preventDefault();
        move((event.key === "ArrowRight" ? 1 : -1) * (dir === "rtl" ? -1 : 1));
      }}>
      <div className="lb-hero-inner">
        <div className={imageOnly ? "sr-only" : "lb-hero-copy"}>
          <p className="lb-hero-kicker">CureMed Kuwait</p>
          <HeroHeadings title={title} description={description} />
          <LandingAnchor href={href} className="lb-button">{label} <ArrowUpRight size={17} /></LandingAnchor>
          {/* Size mobile grid rows with localized text only. Inactive slides never mount links or media. */}
          {media && !imageOnly && content.map((other, i) => i !== index && other.media && !other.imageOnly && (
            <div className="lb-hero-measure" aria-hidden="true" key={slides[i].id}>
              <span className="lb-hero-title">{other.title}</span>
              {other.description && <span className="lb-hero-description">{other.description}</span>}
              {other.href && <span className="lb-button">{other.label} <ArrowUpRight size={17} /></span>}
            </div>
          ))}
        </div>
        {media && <div className="lb-hero-media" data-paired={mobileArt ? true : undefined}>
          <Media key={item.id} item={{ ...item, image }}
            className={!item.image && !item.video && !mobileArt ? "lb-hero-catalog-photo" : undefined}
            allowVideo eager={index === 0} backdrop={!imageOnly} />
        </div>}
      </div>
      {slides.length > 1 && <div className="lb-hero-controls" aria-label={ar ? "شرائح الواجهة" : "Hero slides"}>
        <button type="button" onClick={() => move(-1)} aria-label={ar ? "الشريحة السابقة" : "Previous slide"}>
          {dir === "rtl" ? <ChevronRight size={20} /> : <ChevronLeft size={20} />}
        </button>
        {slides.map((slide, position) => <button type="button" key={slide.id} className="lb-dot"
          aria-label={`${ar ? "الشريحة" : "Slide"} ${position + 1}`} aria-current={position === index}
          onClick={() => setActive(position)} />)}
        <button type="button" onClick={() => move(1)} aria-label={ar ? "الشريحة التالية" : "Next slide"}>
          {dir === "rtl" ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
        </button>
        {interval >= 3 && !reduced && <button type="button" aria-pressed={paused} onClick={() => setPaused(!paused)}>
          {paused ? (ar ? "تشغيل" : "Play") : (ar ? "إيقاف" : "Pause")}
        </button>}
      </div>}
    </section>
  );
}

function Entry({ item, type, position, product }: {
  item: LandingItem; type: LandingSection["type"]; position: number; product?: Product;
}) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const title = localized(item.title, lang) || (product && ((ar && product.nameAr) || product.name));
  const description = localized(item.description, lang);
  const label = localized(item.label, lang) || (ar ? "التفاصيل" : "Details");
  const href = item.href || (product && landingProductPath(product));
  if (type === "faq") return title && <details className="lb-faq-item">
    <summary>{title}<ChevronRight size={18} /></summary>
    {description && <p>{description}</p>}
    <LandingAnchor href={href} className="lb-text-link">{label} <ArrowUpRight size={14} /></LandingAnchor>
  </details>;
  if (product && type !== "films") return (
    <div className={type === "routine" ? "lb-routine-step" : undefined}>
      {type === "routine" && <span>{ar ? "خطوة" : "Step"} {position + 1}</span>}
      <LandingProductCard product={product} item={item} />
    </div>
  );
  if (!title && !item.image && !item.video && !description && !href) return null;
  return (
    <article className="lb-entry">
      {type === "routine" && <span className="lb-step">{ar ? "خطوة" : "Step"} {position + 1}</span>}
      {(item.image || item.video || product?.mainImage) && <Media item={{ ...item, image: item.image || product?.mainImage }} className="lb-entry-media" allowVideo={type === "films"} />}
      <div className="lb-entry-copy">
        {title && <h3>{title}</h3>}
        {description && (type === "journal" && !href
          ? <details><summary>{ar ? "اقرأ المقال" : "Read article"}</summary><p>{description}</p></details>
          : <p>{description}</p>)}
        {href && <LandingAnchor href={href} className={["cta", "spotlight"].includes(type) ? "lb-button" : "lb-text-link"}>
          {label} <ArrowUpRight size={15} />
        </LandingAnchor>}
      </div>
    </article>
  );
}

function BlockHeading({ section, action }: { section: LandingSection; action?: ReactNode }) {
  const { lang } = useI18n();
  const description = localized(section.settings.description, lang);
  return (
    <div className="lb-section-heading">
      <div>
        <h2>{localized(section.settings.title, lang) || localized(sectionTitles[section.type], lang)}</h2>
        {description && <p>{description}</p>}
      </div>
      {action}
    </div>
  );
}

function BrandCarousel({ section, children }: { section: LandingSection; children: ReactNode }) {
  const { lang, dir } = useI18n();
  const ar = lang === "ar";
  const reduced = useLandingReducedMotion();
  const [viewport, api] = useEmblaCarousel({ direction: dir, align: "start", loop: true });
  const [scrollable, setScrollable] = useState(false);
  const [paused, setPaused] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!api) return;
    const measure = () => setScrollable(api.scrollSnapList().length > 1);
    const down = () => setDragging(true);
    const up = () => setDragging(false);
    measure();
    api.on("reInit", measure).on("pointerDown", down).on("pointerUp", up);
    return () => { api.off("reInit", measure).off("pointerDown", down).off("pointerUp", up); };
  }, [api]);

  useEffect(() => {
    if (!api || !scrollable || reduced || paused || hovered || dragging) return;
    const timer = window.setInterval(() => {
      if (document.hidden || api.rootNode().querySelector(":focus-visible")) return;
      // Embla disables looping when there are too few cards to fill both edges.
      if (api.canScrollNext()) api.scrollNext();
      else api.scrollTo(0);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [api, scrollable, reduced, paused, hovered, dragging]);

  const controls = scrollable && <div className="lb-brand-controls">
    <button type="button" aria-label={ar ? "الماركة السابقة" : "Previous brand"}
      onClick={() => api?.canScrollPrev() ? api.scrollPrev(reduced) : api?.scrollTo(api.scrollSnapList().length - 1, reduced)}>
      {ar ? <ChevronRight size={18} /> : <ChevronLeft size={18} />}
    </button>
    {!reduced && <button type="button" onClick={() => setPaused(!paused)}
      aria-label={paused ? (ar ? "تشغيل حركة الماركات" : "Play brands") : (ar ? "إيقاف حركة الماركات" : "Pause brands")}>
      {paused ? <Play size={16} /> : <Pause size={16} />}
    </button>}
    <button type="button" aria-label={ar ? "الماركة التالية" : "Next brand"}
      onClick={() => api?.canScrollNext() ? api.scrollNext(reduced) : api?.scrollTo(0, reduced)}>
      {ar ? <ChevronLeft size={18} /> : <ChevronRight size={18} />}
    </button>
  </div>;
  return <section className="lb-section lb-brands" id="brands" aria-roledescription={ar ? "عرض شرائح" : "carousel"}
    aria-label={localized(section.settings.title, lang) || localized(sectionTitles.brands, lang)}>
    <BlockHeading section={section} action={controls} />
    <div ref={viewport} className="lb-brand-viewport"
      onPointerEnter={(event) => { if (event.pointerType === "mouse") setHovered(true); }}
      onPointerLeave={() => setHovered(false)}>
      <div className="lb-brand-track">
        {Children.map(children, (card) => <div className="lb-brand-slide">{card}</div>)}
      </div>
    </div>
  </section>;
}

function LandingBlock({ section, products }: { section: LandingSection; products: Product[] }) {
  const { lang } = useI18n();
  const preview = useLandingPreview();
  const { type, settings } = section;
  const automatic = landingUsesAutomatic(section);
  const limit = settings.limit ?? defaultLandingLimit(type);
  const visibleItems = section.items.filter((item) => item.enabled !== false && item.visible !== false);
  const items = visibleItems.slice(0, limit);
  const empty = lang === "ar" ? "أضف محتوى لعرض هذا القسم." : "Add content to display this section.";
  let body: ReactNode;
  if (type === "hero") return <Hero section={section} products={products} slides={items} />;
  if (type === "reels") {
    if (items.some((item) => instagramReelLink(item.href))) body = <LandingReels items={items} />;
  } else if (PRODUCT_SHELVES.includes(type)) {
    body = <ProductShelf section={section} products={products} items={items} limit={limit} />;
  } else if (automatic && (type === "categories" || type === "needs")) {
    body = <CategoryTiles type={type} limit={limit} />;
  } else if (automatic && type === "brands") {
    body = BRAND_LIST.slice(0, limit).map((brand) => <LandingAnchor key={brand.key} href={`/${brand.slug}`}>
      <img src={brand.logo} alt="" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />
      <span>{lang === "ar" ? brand.nameAr : brand.name}</span>
    </LandingAnchor>);
  } else if (automatic && type === "finder") {
    body = <Finder products={products} limit={limit} />;
  } else if (type === "reviews") {
    body = <Reviews products={products} items={items} limit={limit} />;
  } else if (type === "recent") {
    body = <RecentlyViewed products={products} items={items} limit={limit}
      heading={(action) => <BlockHeading section={section} action={action} />} />;
  } else if (items.length) {
    const entries = items.map((item) => ({ item, product: resolveLandingItemProduct(item, products) }))
      .filter(({ item, product }) => !item.productId || product || item.image || localized(item.title, lang));
    if (entries.length) {
      const cards = entries.map(({ item, product }, position) =>
        <Entry key={item.id} type={type} item={item} product={product} position={position} />);
      body = type === "brands" ? cards : <div className="lb-entry-grid">{cards}</div>;
    }
  }
  if (!body && !preview) return null;
  if (type === "brands" && body) return <BrandCarousel section={section}>{body}</BrandCarousel>;
  return <section className={`lb-section lb-${type}`} id={type}>
    {type !== "recent" && <BlockHeading section={section} />}
    {body ?? <p className="lb-empty">{empty}</p>}
  </section>;
}
