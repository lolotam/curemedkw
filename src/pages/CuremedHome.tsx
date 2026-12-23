import { useQuery } from "@tanstack/react-query";
import { LandingPage } from "@/components/landing/LandingPage";
import { PUBLISHED_LANDING_QUERY, readLandingDocument } from "@/lib/landingBuilder";
import { getPublished } from "@/lib/landingStore";
import { Link } from "react-router-dom";
import { Card } from "@/components/ui/card";
import { ArrowRight, Pill, Leaf, Sparkles, Stethoscope, ShoppingBag } from "lucide-react";
import { cn } from "@/lib/utils";
import { SiteLayout } from "@/components/site/SiteLayout";
import { ProductCard } from "@/components/site/ProductCard";
import { Testimonials } from "@/components/site/Testimonials";
import { FAQ } from "@/components/site/FAQ";
import { Newsletter } from "@/components/site/Newsletter";
import { HeroSlider } from "@/components/site/HeroSlider";
import { CategoryCarousel } from "@/components/site/CategoryCarousel";
import { AutoScrollMarquee } from "@/components/site/AutoScrollMarquee";
import { useI18n } from "@/lib/i18n";
import { BRAND_LIST, BRANDS } from "@/lib/brands";
import { Seo } from "@/components/site/Seo";
import { absoluteUrl, productCanonicalPath } from "@/lib/siteSeo";
import { useFeaturedProducts, useBrandingBrandCardLogo, useFeaturedGlassOpacity, useSiteSetting, useProductCardHover, usePriceVisibility, useEcommerceGates, DEFAULT_PRODUCT_CARD_HOVER, type Product } from "@/lib/db";
import { LocalizedOfferBadge } from "@/components/site/OfferBadge";
import { useEffect, useMemo, useRef, useState } from "react";

type HomeCarouselAutoscroll = { brands: boolean; categories: boolean };
const AUTOSCROLL_DEFAULT: HomeCarouselAutoscroll = { brands: true, categories: true };
import { useCart } from "@/lib/cart";
import { toast } from "sonner";
import { getBrandLogo } from "@/lib/placeholder";
import type { BrandMeta } from "@/lib/brands";

export default function CuremedHome() {
  const { lang } = useI18n();
  const { data: published, isPending, isError } = useQuery({
    queryKey: PUBLISHED_LANDING_QUERY,
    queryFn: getPublished,
    retry: false,
    staleTime: 10_000,
  });
  const document = useMemo(() => readLandingDocument(published), [published]);
  return <>
    <CureMedHomeSeo />
    {isPending
      ? <SiteLayout brand="curemed" contentReady={false}>
        <p role="status" className="container py-10">{lang === "ar" ? "جارٍ تحميل الصفحة الرئيسية…" : "Loading the homepage…"}</p>
      </SiteLayout>
      : !isError && document?.sections.some((section) => section.enabled)
        ? <LandingPage document={document} /> : <LegacyHome />}
  </>;
}

function CureMedHomeSeo() {
  return (
    <Seo
      title="Curemed — Pharmaceuticals & Medical Supplies in Kuwait"
      description="Discover Curemed’s pharmaceutical, skin care, personal care and wellness brands in Kuwait."
      path="/curemed"
      jsonLd={[
        {
          "@context": "https://schema.org",
          "@type": "Organization",
          name: "Curemed",
          url: absoluteUrl("/curemed"),
          logo: absoluteUrl("/favicon.png"),
          areaServed: "KW",
        },
        {
          "@context": "https://schema.org",
          "@type": "WebSite",
          name: "Curemed",
          url: absoluteUrl("/curemed"),
        },
      ]}
    />
  );
}

function LegacyHome() {
  const { t, lang } = useI18n();
  const { data: featuredAll = [] } = useFeaturedProducts();
  const featured = featuredAll.slice(0, 8);
  const { data: autoscroll = AUTOSCROLL_DEFAULT } = useSiteSetting<HomeCarouselAutoscroll>(
    "home_carousel_autoscroll",
    AUTOSCROLL_DEFAULT,
  );
  const brandsAutoscroll = autoscroll.brands !== false;

  return (
    <SiteLayout brand="curemed">
      <h1 className="sr-only">Curemed — Pharmaceuticals &amp; Medical Supplies in Kuwait</h1>
      <div id="hero">
        <HeroSlider pageKey="curemed" />
      </div>

      <CategoryCarousel />

      <section id="brands" className="py-16 md:py-24">
        <div className="w-full px-4 md:px-8">
          <div className="text-center max-w-2xl mx-auto mb-12">
            <h2 className="text-3xl md:text-4xl font-bold">{t("brands.title")}</h2>
            <p className="mt-3 text-muted-foreground">{t("brands.subtitle")}</p>
          </div>
        </div>
        <div
          className="group relative"
          style={{
            maskImage:
              "linear-gradient(to right, transparent, black 6%, black 94%, transparent)",
            WebkitMaskImage:
              "linear-gradient(to right, transparent, black 6%, black 94%, transparent)",
          }}
        >
          <AutoScrollMarquee autoScroll={brandsAutoscroll} speed={50}>
            {[...BRAND_LIST, ...BRAND_LIST].map((b, idx) => (
              <BrandTile
                key={`${b.key}-${idx}`}
                brand={b}
                isClone={idx >= BRAND_LIST.length}
              />
            ))}
          </AutoScrollMarquee>
        </div>
      </section>

      <section className="relative overflow-hidden py-20 md:py-28 bg-gradient-to-b from-background via-muted/30 to-background">
        {/* Decorative background blobs */}
        <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
          <div className="absolute -top-24 -left-20 h-72 w-72 rounded-full bg-sky-400/20 blur-3xl animate-blob-drift" />
          <div className="absolute top-1/3 -right-24 h-80 w-80 rounded-full bg-pink-400/20 blur-3xl animate-blob-drift animation-delay-300" />
          <div className="absolute -bottom-24 left-1/3 h-72 w-72 rounded-full bg-emerald-400/15 blur-3xl animate-blob-drift animation-delay-200" />
        </div>

        <div className="w-full px-4 md:px-8 relative">
          {/* Header */}
          <div className="text-center max-w-2xl mx-auto mb-14">
            <span className="inline-flex items-center gap-2 rounded-full border border-border bg-background/60 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.18em] text-brand backdrop-blur">
              <span className="h-1.5 w-1.5 rounded-full bg-brand animate-pulse" />
              {t("pillars.eyebrow")}
            </span>
            <h2 className="mt-4 text-3xl md:text-5xl font-bold tracking-tight bg-gradient-to-r from-sky-600 via-violet-600 to-pink-600 bg-clip-text text-transparent">
              {t("pillars.title")}
            </h2>
            <p className="mt-4 text-base text-muted-foreground">{t("pillars.subtitle")}</p>
          </div>

          {/* Pillar cards */}
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {[
              {
                icon: Pill,
                key: "pharma",
                grad: "from-sky-500 to-cyan-400",
                ring: "group-hover:shadow-sky-400/40",
                blob: "bg-sky-400/30",
                title: "group-hover:text-sky-600",
                arrow: "text-sky-600",
              },
              {
                icon: Sparkles,
                key: "skincare",
                grad: "from-pink-500 to-rose-400",
                ring: "group-hover:shadow-pink-400/40",
                blob: "bg-pink-400/30",
                title: "group-hover:text-pink-600",
                arrow: "text-pink-600",
              },
              {
                icon: Leaf,
                key: "wellness",
                grad: "from-emerald-500 to-teal-400",
                ring: "group-hover:shadow-emerald-400/40",
                blob: "bg-emerald-400/30",
                title: "group-hover:text-emerald-600",
                arrow: "text-emerald-600",
              },
              {
                icon: Stethoscope,
                key: "medical",
                grad: "from-violet-500 to-indigo-400",
                ring: "group-hover:shadow-violet-400/40",
                blob: "bg-violet-400/30",
                title: "group-hover:text-violet-600",
                arrow: "text-violet-600",
              },
            ].map(({ icon: Icon, key, grad, ring, blob, title, arrow }, i) => (
              <a
                key={key}
                href="#hero"
                onClick={(e) => {
                  e.preventDefault();
                  document.getElementById("hero")?.scrollIntoView({ behavior: "smooth", block: "start" });
                }}
                className={cn(
                  "group relative animate-fade-in-up block",
                  i === 0 && "animation-delay-100",
                  i === 1 && "animation-delay-200",
                  i === 2 && "animation-delay-300",
                  i === 3 && "animation-delay-400",
                )}
              >
                {/* Gradient halo behind card on hover */}
                <div
                  aria-hidden
                  className={cn(
                    "absolute -inset-0.5 rounded-3xl bg-gradient-to-br opacity-0 blur transition-opacity duration-500 group-hover:opacity-60",
                    grad,
                  )}
                />
                <Card
                  className={cn(
                    "relative h-full overflow-hidden rounded-3xl border border-border bg-card/80 p-6 backdrop-blur-sm transition-all duration-500 group-hover:-translate-y-2 group-hover:shadow-2xl flex flex-col items-center text-center",
                    ring,
                  )}
                >
                  {/* Decorative colored blob inside card */}
                  <div
                    aria-hidden
                    className={cn(
                      "absolute -top-10 -right-10 h-28 w-28 rounded-full blur-2xl animate-glow-pulse",
                      blob,
                    )}
                  />

                  {/* Editorial number */}
                  <span className="absolute top-4 right-5 rtl:right-auto rtl:left-5 text-3xl font-black text-foreground/5 select-none">
                    0{i + 1}
                  </span>

                  {/* Animated icon badge */}
                  <div className="relative mx-auto">
                    <div
                      className={cn(
                        "h-14 w-14 rounded-2xl bg-gradient-to-br shadow-lg flex items-center justify-center text-white animate-float transition-transform duration-500 group-hover:scale-110 group-hover:rotate-6",
                        grad,
                        i === 1 && "animation-delay-200",
                        i === 2 && "animation-delay-300",
                        i === 3 && "animation-delay-400",
                      )}
                    >
                      <Icon className="h-7 w-7" />
                    </div>
                    <div
                      aria-hidden
                      className={cn(
                        "absolute inset-0 h-14 w-14 rounded-2xl bg-gradient-to-br opacity-0 blur-md transition-opacity duration-500 group-hover:opacity-70",
                        grad,
                      )}
                    />
                  </div>

                  <h3
                    className={cn(
                      "relative mt-5 text-lg font-semibold transition-colors duration-300",
                      title,
                    )}
                  >
                    {t(`pillars.${key}.title`)}
                  </h3>
                  <p className="relative mt-2 text-sm text-muted-foreground leading-relaxed">
                    {t(`pillars.${key}.body`)}
                  </p>

                  {/* Animated arrow CTA */}
                  <div
                    className={cn(
                      "relative mt-5 inline-flex items-center justify-center gap-1.5 text-sm font-semibold opacity-0 translate-y-1 transition-all duration-500 group-hover:opacity-100 group-hover:translate-y-0",
                      arrow,
                    )}
                  >
                    {t("common.discover")}
                    <ArrowRight className="h-4 w-4 rtl:rotate-180" />
                  </div>
                </Card>
              </a>
            ))}
          </div>
        </div>
      </section>

      {featured.length > 0 && (
        <section id="featured" className="py-16 md:py-24">
          <div className="w-full px-4 md:px-8">
            <div className="text-center max-w-2xl mx-auto mb-12">
              <h2 className="text-3xl md:text-4xl font-bold">{t("spotlight.title")}</h2>
            </div>
          </div>
          <div
            className="group relative overflow-hidden"
            style={{
              maskImage:
                "linear-gradient(to right, transparent, black 6%, black 94%, transparent)",
              WebkitMaskImage:
                "linear-gradient(to right, transparent, black 6%, black 94%, transparent)",
            }}
          >
            <div className="marquee flex w-max group-hover:[animation-play-state:paused]">
              {[...featured, ...featured].map((p, idx) => {
                const brand = BRANDS[p.brand];
                const isClone = idx >= featured.length;
                return (
                  <FeaturedGlassCard
                    key={`${p.id}-${idx}`}
                    product={p}
                    brand={brand}
                    isClone={isClone}
                  />
                );
              })}
            </div>
          </div>
        </section>
      )}

      <Testimonials />
      <FAQ />
      <Newsletter />
    </SiteLayout>
  );
}

function BrandTile({ brand: b, isClone }: { brand: BrandMeta; isClone: boolean }) {
  const { t, lang } = useI18n();
  const { data: cardLogo } = useBrandingBrandCardLogo(b.key);
  const fallback = getBrandLogo(b.themeAttr, b.name);
  const src = cardLogo && cardLogo.trim() ? cardLogo.trim() : fallback.src;
  const useImageTile = !!(cardLogo && cardLogo.trim()) || fallback.isImage;
  return (
    <Link
      to={`/${b.slug}`}
      data-brand={b.themeAttr}
      aria-hidden={isClone ? "true" : undefined}
      tabIndex={isClone ? -1 : undefined}
      className="group/card shrink-0 w-72 md:w-80 mr-5 rounded-3xl border border-border bg-brand-soft overflow-hidden transition-all hover:-translate-y-1 hover:shadow-xl"
    >
      <div className="p-6 bg-brand-deep flex items-center justify-center min-h-[140px]">
        {useImageTile ? (
          <div className="bg-white rounded-xl p-3 w-full h-full min-h-[120px] flex items-center justify-center">
            <img
              src={src}
              alt={b.name}
              width={200}
              height={120}
              className="max-h-full max-w-full w-auto h-auto object-contain"
              loading="lazy"
            />
          </div>
        ) : (
          <img
            src={src}
            alt={b.name}
            width={160}
            height={48}
            className="h-12 w-auto drop-shadow object-contain"
            loading="lazy"
          />
        )}
      </div>
      <div className="p-6 flex flex-col items-center text-center">
        <h3 className="text-xl font-bold text-brand">{b.name}</h3>
        <p className="mt-2 text-sm text-foreground/80 line-clamp-3">
          {b.tagline[lang]}
        </p>
        <p className="mt-4 text-sm font-semibold text-brand inline-flex items-center gap-1">
          {t("common.discover")}{" "}
          <ArrowRight className="h-4 w-4 rtl:rotate-180 transition-transform group-hover/card:translate-x-1" />
        </p>
      </div>
    </Link>
  );
}

function FeaturedGlassCard({
  product,
  brand,
  isClone,
}: {
  product: Product;
  brand: BrandMeta;
  isClone: boolean;
}) {
  const { lang, t } = useI18n();
  const { add } = useCart();
  const { canAddToCart } = useEcommerceGates();
  const { data: visibility } = usePriceVisibility();
  const { data: glassOpacity = 70 } = useFeaturedGlassOpacity();
  const { data: hoverCfg = DEFAULT_PRODUCT_CARD_HOVER } = useProductCardHover();
  const opacity = Math.max(0, Math.min(100, Number(glassOpacity) || 0)) / 100;
  const name = lang === "ar" && product.nameAr ? product.nameAr : product.name;
  const price = Number(product.price) || 0;
  const original = product.originalPrice ? Number(product.originalPrice) : null;
  // Unified savings guard, identical to every other surface: a percentage needs
  // a visible, positive, finite price strictly below a finite original, and
  // rounds above zero — never "-0%" or "-100%" from a zero price.
  const priceHidden = !visibility || visibility.global || visibility.brands[product.brand];
  const hasDiscount = !priceHidden && Number.isFinite(price) && price > 0 &&
    original != null && Number.isFinite(original) && original > price;
  const pct = hasDiscount ? Math.round(((original as number) - price) / (original as number) * 100) : 0;
  const showDiscount = hasDiscount && pct > 0;
  const outOfStock = product.stockStatus === "out_of_stock";
  const canBuy = !priceHidden && !outOfStock && canAddToCart;

  const images = useMemo(() => {
    const all = [product.mainImage, ...(product.gallery || [])].filter(Boolean) as string[];
    return Array.from(new Set(all));
  }, [product.mainImage, product.gallery]);

  const [hovered, setHovered] = useState(false);
  const [loopIdx, setLoopIdx] = useState(0);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (hoverCfg.mode === "loop" && hovered && images.length > 1) {
      const ms = Math.max(300, (hoverCfg.intervalSec || 1) * 1000);
      timerRef.current = window.setInterval(() => {
        setLoopIdx((i) => (i + 1) % images.length);
      }, ms);
    } else if (!hovered) {
      setLoopIdx(0);
    }
    return () => {
      if (timerRef.current) {
        window.clearInterval(timerRef.current);
        timerRef.current = null;
      }
    };
  }, [hovered, hoverCfg.mode, hoverCfg.intervalSec, images.length]);

  const handleAdd = (e: React.MouseEvent) => {
    // The tile is a link; the guard here backstops the gated button itself.
    if (!canBuy) return;
    e.preventDefault();
    e.stopPropagation();
    add(product, 1);
    toast.success(lang === "ar" ? "تمت الإضافة إلى السلة" : "Added to cart");
  };

  const secondImage = images[1];

  return (
    <Link
      to={productCanonicalPath(brand.slug, product)}
      data-brand={brand.themeAttr}
      aria-hidden={isClone ? "true" : undefined}
      tabIndex={isClone ? -1 : undefined}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className="group/card relative shrink-0 w-72 md:w-80 h-[26rem] mr-5 rounded-[2.5rem] overflow-hidden bg-card border border-border shadow-xl transition-all duration-500 hover:-translate-y-2 hover:shadow-2xl"
    >
      {/* Image zone — contained product image over a soft brand-tinted gradient */}
      <div className="relative h-64 md:h-72 w-full overflow-hidden rounded-t-[2.5rem]">
        <div
          aria-hidden
          className="absolute inset-0 bg-gradient-to-tr from-[hsl(var(--brand-bg))] via-transparent to-[hsl(var(--brand-bg)/0.4)]"
        />
        {hoverCfg.mode === "loop" && images.length > 1 ? (
          images.map((src, i) => (
            <img
              key={src + i}
              src={src}
              alt={name}
              width={800}
              height={800}
              loading="lazy"
              className={`absolute inset-0 w-full h-full object-contain p-7 transition-all duration-500 group-hover/card:scale-110 ${i === (hovered ? loopIdx : 0) ? "opacity-100" : "opacity-0"}`}
            />
          ))
        ) : (
          <>
            <img
              src={images[0] || product.mainImage}
              alt={name}
              width={800}
              height={800}
              loading="lazy"
              className={`absolute inset-0 w-full h-full object-contain p-7 transition-all duration-700 group-hover/card:scale-110 ${secondImage ? "group-hover/card:opacity-0" : ""}`}
            />
            {secondImage && (
              <img
                src={secondImage}
                alt={name}
                width={800}
                height={800}
                loading="lazy"
                className="absolute inset-0 w-full h-full object-contain p-7 opacity-0 transition-all duration-700 group-hover/card:opacity-100 group-hover/card:scale-110"
              />
            )}
          </>
        )}

        {/* Membership, stock and savings lead the tile in one pointer-free row;
            the percentage hugs the far end only when it is a real saving. */}
        {(product.isOfferRelease === true || showDiscount || outOfStock) && (
          <div className="absolute inset-x-4 top-4 z-10 flex flex-wrap items-center gap-2 pointer-events-none">
            {product.isOfferRelease === true && <LocalizedOfferBadge />}
            {outOfStock && (
              <span className="inline-flex items-center rounded-full bg-red-600/90 px-2.5 py-1 text-[10px] font-bold text-white shadow-sm">
                {t("card.outOfStock")}
              </span>
            )}
            {showDiscount && (
              <span className="ms-auto inline-flex items-center rounded-full bg-brand-soft px-3 py-1 text-brand text-[11px] font-bold tracking-wide shadow-sm">
                -{pct}%
              </span>
            )}
          </div>
        )}
      </div>

      {/* Frosted glass info strip — bg layer is opacity-controlled, text stays fully opaque */}
      <div className="absolute inset-x-3 bottom-3 rounded-[1.75rem] overflow-hidden border border-white/50 dark:border-white/10 shadow-lg transition-all duration-500 group-hover/card:bottom-4">
        <div
          aria-hidden="true"
          className="absolute inset-0 backdrop-blur-md bg-white dark:bg-black transition-opacity duration-300"
          style={{ opacity }}
        />
        <div className="relative p-5">
          <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-brand">
            {brand.name}
          </p>
          <h3 className="mt-1 text-base font-bold text-foreground line-clamp-1 leading-snug">
            {name}
          </h3>

          <div className="mt-3 flex items-end justify-between gap-2">
            <div className="flex flex-col min-w-0">
              {/* Hidden or unknown prices suppress every amount, including in clones. */}
              {priceHidden ? (
                <span className="text-xl font-bold text-brand leading-none">{t("price.contactUs")}</span>
              ) : (
                <>
                  {hasDiscount && (
                    <span className="text-xs text-muted-foreground line-through tabular-nums">
                      {original!.toFixed(3)} KD
                    </span>
                  )}
                  <span className="text-xl font-bold text-brand tabular-nums leading-none">
                    {price.toFixed(3)} <span className="text-xs font-medium opacity-80">KD</span>
                  </span>
                </>
              )}
            </div>

            {/* Gated by price visibility, stock and the ordering hold; the tile
                still links through to the product page, which offers the
                enquiry CTA instead. Clones never take focus. */}
            {canBuy && (
              <button
                type="button"
                onClick={handleAdd}
                tabIndex={isClone ? -1 : undefined}
                aria-label={t("cart.addToCart")}
                className="shrink-0 inline-flex items-center justify-center h-12 w-12 rounded-full bg-brand text-brand-foreground shadow-lg hover:scale-110 active:scale-95 transition-transform"
              >
                <ShoppingBag className="h-5 w-5" />
              </button>
            )}
          </div>
        </div>
      </div>
    </Link>
  );
}

