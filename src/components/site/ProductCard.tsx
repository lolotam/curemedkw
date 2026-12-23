import { Link } from "react-router-dom";
import { productCanonicalPath } from "@/lib/siteSeo";
import { storefrontGallery, storefrontIdentity } from "@/lib/storefrontProduct";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Product } from "@/lib/db";
import { BRANDS } from "@/lib/brands";
import { useI18n } from "@/lib/i18n";
import { Star, MessageCircle } from "lucide-react";
import { usePriceVisibility, useProductCardHover, DEFAULT_PRODUCT_CARD_HOVER } from "@/lib/db";
import { AddToCartButton } from "@/components/site/AddToCartButton";
import { LocalizedOfferBadge } from "./OfferBadge";


export function ProductCard({ product: saved, compact = false }: { product: Product; compact?: boolean }) {
  const product = { ...saved, ...storefrontIdentity(saved.brand, saved.slug, saved.name, saved.nameAr, saved.size, saved.mainImage) };
  const { t, lang } = useI18n();
  const brand = BRANDS[product.brand];
  const { data: visibility } = usePriceVisibility();
  const { data: hoverCfg = DEFAULT_PRODUCT_CARD_HOVER } = useProductCardHover();
  const priceHidden = !visibility || visibility.global || visibility.brands[product.brand];
  // Unified savings guard: a percentage needs a visible, positive, finite
  // current price strictly below a finite original price, and rounds above 0.
  const price = Number(product.price);
  const originalPrice = product.originalPrice;
  const hasDiscount = !priceHidden && Number.isFinite(price) && price > 0 &&
    originalPrice != null && Number.isFinite(originalPrice) && originalPrice > price;
  const pct = hasDiscount ? Math.round((1 - price / originalPrice) * 100) : 0;
  const showDiscount = hasDiscount && pct > 0;
  const name = lang === "ar" && product.nameAr ? product.nameAr : product.name;
  const category = lang === "ar" && product.categoryAr ? product.categoryAr : product.category;
  const shortDesc =
    lang === "ar" && product.shortDescriptionAr
      ? product.shortDescriptionAr
      : product.shortDescription;

  // Build unique image list for hover effects
  const images = useMemo(() => {
    const all = [product.mainImage, ...storefrontGallery(product.gallery, product.brand, product.slug)].filter(Boolean) as string[];
    return Array.from(new Set(all));
  }, [product.mainImage, product.gallery, product.brand, product.slug]);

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


  return (
    <Link
      to={productCanonicalPath(brand.slug, product)}
      data-brand={brand.themeAttr}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setHovered(true)}
      onBlur={() => setHovered(false)}
      className="group relative block rounded-2xl border border-border bg-card overflow-hidden transition-all hover:-translate-y-1 hover:shadow-lg"
    >
      <div className="relative aspect-square bg-brand-soft overflow-hidden">
        {hoverCfg.mode === "loop" && images.length > 1 ? (
          images.map((src, i) => (
            <img
              key={src + i}
              src={src}
              alt={name}
              width={800}
              height={800}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-500 group-hover:scale-105 ${i === (hovered ? loopIdx : 0) ? "opacity-100" : "opacity-0"}`}
              loading="lazy"
            />
          ))
        ) : (
          (() => {
            const secondImage = images[1];
            return (
              <>
                <img
                  src={images[0] || product.mainImage}
                  alt={name}
                  width={800}
                  height={800}
                  className={`absolute inset-0 h-full w-full object-cover transition-all duration-500 group-hover:scale-105 ${secondImage ? "group-hover:opacity-0" : ""}`}
                  loading="lazy"
                />
                {secondImage && (
                  <img
                    src={secondImage}
                    alt={name}
                    width={800}
                    height={800}
                    className="absolute inset-0 h-full w-full object-cover opacity-0 transition-all duration-500 group-hover:opacity-100 group-hover:scale-105"
                    loading="lazy"
                  />
                )}
              </>
            );
          })()
        )}

        {product.stockStatus === "out_of_stock" && (
          <div className="absolute inset-0 bg-red-600/40 flex items-center justify-center z-10">
            <span className="bg-red-600/80 text-white text-sm font-bold px-4 py-2 rounded-full backdrop-blur-sm">
              {t("card.outOfStock")}
            </span>
          </div>
        )}
      </div>
      <div className="p-3 sm:p-4">
        {/* Membership and merchandising labels wrap in one row below the image,
            clear of the stock overlay; the percentage hugs the far end. */}
        {(product.isOfferRelease === true || product.featured || showDiscount) && (
          <div className="mb-2 flex flex-wrap items-center gap-1.5">
            {product.isOfferRelease === true && <LocalizedOfferBadge />}
            {product.featured && (
              <span className="inline-flex items-center gap-1 rounded-full bg-brand px-2.5 py-1 text-[10px] font-semibold text-white">
                <Star className="h-3 w-3 fill-current" /> {t("common.featured")}
              </span>
            )}
            {showDiscount && (
              <span className="ms-auto inline-flex items-center rounded-full bg-red-600 px-2.5 py-1 text-[10px] font-bold text-white shadow">
                -{pct}%
              </span>
            )}
          </div>
        )}
        <p className="text-[10px] sm:text-[11px] font-semibold uppercase tracking-wider text-brand line-clamp-1">
          {brand.name} · {category}
        </p>
        <h3 className="mt-1 font-semibold text-sm sm:text-base text-foreground line-clamp-2">{name}</h3>
        {!compact && (
          <p className="mt-1.5 text-xs text-muted-foreground line-clamp-2 hidden sm:block">{shortDesc}</p>
        )}
        <div className="mt-3 flex items-center justify-between gap-2">
          {priceHidden ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-brand text-white px-2.5 py-1.5 text-[11px] sm:text-xs font-semibold">
              <MessageCircle className="h-3.5 w-3.5" /> {t("price.contactUs")}
            </span>
          ) : hasDiscount ? (
            <div className="flex flex-col sm:flex-row sm:items-baseline gap-0.5 sm:gap-2 min-w-0">
              <span className="hidden sm:inline text-[10px] uppercase font-semibold text-muted-foreground">{t("discount.was")}</span>
              <span className="text-[11px] sm:text-xs line-through text-muted-foreground">KD {(product.originalPrice as number).toFixed(2)}</span>
              <span className="text-sm sm:text-base font-bold text-red-600">KD {product.price.toFixed(2)}</span>
            </div>
          ) : (
            <span className="text-sm sm:text-base font-bold text-foreground">KD {product.price.toFixed(2)}</span>
          )}
          {!priceHidden && product.stockStatus !== "out_of_stock" && (
            <AddToCartButton product={product} iconOnly />
          )}
        </div>
      </div>
    </Link>
  );
}
