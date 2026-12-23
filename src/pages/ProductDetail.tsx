import { useParams, Link, Navigate } from "react-router-dom";
import { rememberLandingProduct } from "@/lib/landingRecents";
import { useEffect } from "react";
import { GALLERY_AUTOPLAY_KEY, galleryAutoplay } from "@/lib/galleryAutoplay";
import { useProductGallery } from "@/components/site/useProductGallery";
import { ArrowLeft, Star, Check, MessageCircle, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteLayout } from "@/components/site/SiteLayout";
import { Seo } from "@/components/site/Seo";
import { ProductCard } from "@/components/site/ProductCard";
import { useProduct, useProductsByBrand, usePriceVisibility, useSiteSetting } from "@/lib/db";
import { LocalizedOfferBadge } from "@/components/site/OfferBadge";
import { ECOMMERCE_MODE_KEY } from "@/lib/ecommerceMode";
import { absoluteUrl, buildProductJsonLd, canAdvertiseOffer, productCanonicalPath, productTitle } from "@/lib/siteSeo";
import { BRANDS, slugToBrand } from "@/lib/brands";
import NotFound from "./NotFound";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ProductReviews } from "@/components/site/ProductReviews";
import { AddToCartButton } from "@/components/site/AddToCartButton";
import { useAdminSession } from "@/lib/admin";
import { ImageZoom } from "@/components/site/ImageZoom";
import { ProductLanding } from "@/components/site/ProductLanding";
import { ProductDescription } from "@/components/site/ProductDescription";
import { FlexitolProductLanding } from "@/components/site/FlexitolProductLanding";
import {
  descriptionSnippet,
  galleryImages,
  isFlexitolThemeId,
  landingSize,
  resolveFlexitolVariant,
} from "@/components/site/FlexitolLandingContent";
import { findProductLandingTheme, type LandingAssets } from "@/lib/landingThemes";
import { storefrontProduct } from "@/lib/storefrontProduct";
import { hasClassicCampaign, productLandingAssets } from "@/lib/productLandingAssets";

export default function ProductDetail() {
  const { brand: brandSlug, slug } = useParams<{ brand: string; slug: string }>();
  const { t, lang } = useI18n();
  const { data: autoplayDefault } = useSiteSetting(GALLERY_AUTOPLAY_KEY, true);
  const brandKey = brandSlug ? slugToBrand(brandSlug) : null;
  const queryBrandKey = brandKey ?? "kapiva";
  const { data: saved, isLoading, isError, isSuccess } = useProduct(slug);
  const product = saved && storefrontProduct(saved);
  const { data: brandList = [] } = useProductsByBrand(queryBrandKey);
  const { data: visibility } = usePriceVisibility();
  const { data: ecommerceRaw, isSuccess: ecommerceKnown } = useSiteSetting<unknown>(ECOMMERCE_MODE_KEY, null);
  const { isAdmin } = useAdminSession();
  const viewedProductId = product?.brand === brandKey ? product?.id : undefined;
  useEffect(() => {
    if (viewedProductId) rememberLandingProduct(viewedProductId);
  }, [viewedProductId]);
  if (!brandKey) return <Navigate to="/curemed" replace />;
  if (isLoading) return null;
  if (!product) {
    // A failed fetch is transient, not "product missing": show a neutral
    // retry state instead of redirecting away from a valid URL.
    if (isError) {
      return (
        <SiteLayout brand={BRANDS[brandKey].themeAttr}>
          <Seo
            title="Product unavailable | Curemed Kuwait"
            description="This product could not be loaded right now. Please try again."
            path={`/${BRANDS[brandKey].slug}/product/${encodeURIComponent(slug ?? "")}`}
          />
          <div role="alert" className="container py-24 text-center text-muted-foreground">
            {lang === "ar"
              ? "تعذّر تحميل المنتج الآن. يرجى إعادة المحاولة بعد قليل."
              : "We couldn't load this product right now. Please try again shortly."}
          </div>
        </SiteLayout>
      );
    }
    if (!isSuccess) return null;
    return <NotFound />;
  }
  if (product.brand !== brandKey) {
    if (product.id === slug && BRANDS[product.brand]) {
      return <Navigate to={productCanonicalPath(BRANDS[product.brand].slug, product)} replace />;
    }
    return <NotFound />;
  }
  // Legacy UUID URLs stay reachable without a redirect; their canonical is the slug URL.

  const meta = BRANDS[brandKey];
  // Hidden-price and sales-hold states are known only once their settings have loaded.
  // Until then (or if they fail) the structured data omits `offers`.
  const priceKnownPublic = !!visibility && !visibility.global && !visibility.brands[product.brand];
  const priceHidden = !priceKnownPublic;
  const salesOpen = ecommerceKnown && canAdvertiseOffer(ecommerceRaw);
  const canonicalPath = productCanonicalPath(meta.slug, product);
  const isAr = lang === "ar";
  const displaySize = landingSize(product.size, lang);
  const productJsonLd = (name: string, images: string[], desc: string) =>
    buildProductJsonLd({
      name,
      alternateName: isAr ? product.name : product.nameAr,
      sku: product.sku,
      images,
      description: desc,
      brandName: meta.name,
      url: absoluteUrl(canonicalPath),
      price: product.price,
      stockStatus: product.stockStatus,
      includeOffer: priceKnownPublic && salesOpen,
    });
  const related = brandList.filter((p) => p.id !== product.id).slice(0, 4);
  const autoplay = galleryAutoplay(autoplayDefault, product.galleryAutoplay);
  const landingTheme = findProductLandingTheme(product.landingTheme, product.brand);
  const assets = productLandingAssets(landingTheme, product.brand, product.slug, product.landingAssets);
  const classicCampaign = hasClassicCampaign(product.brand) && !landingTheme?.shopLayout;
  const art: LandingAssets = classicCampaign ? productLandingAssets(findProductLandingTheme(product.brand + "_showcase", product.brand),
    product.brand, product.slug, product.landingAssets) : {};
  const sections = product.brand === "hualunhongli"
    ? ["hero", "highlights", "benefits", "ingredients", "howToUse", "closing"]
    : ["hero", "highlights", "howToUse", "closing"];
  const images = galleryImages(product.mainImage, classicCampaign
    ? [...product.gallery, ...sections.flatMap(key => art[key] ?? [])]
    : product.gallery);
  const name = isAr && product.nameAr ? product.nameAr : product.name;
  // Some distinct packs share the same translated name and size.
  const sharedArabicName = isAr && brandList.some(other =>
    other.id !== product.id && other.nameAr === name && other.size === product.size);
  const shortDesc =
    isAr && product.shortDescriptionAr ? product.shortDescriptionAr : product.shortDescription;
  const longDesc =
    isAr && product.longDescriptionAr ? product.longDescriptionAr : product.longDescription;

  const variant = landingTheme?.id === "abc_botanical" && product.brand === "abc"
    ? "botanical"
    : landingTheme?.kapivaLayout ?? landingTheme?.shopLayout ?? resolveFlexitolVariant(landingTheme?.id, product.brand);
  const copy = (shortDesc || longDesc || "").toString();
  const description = descriptionSnippet(copy) || (isAr ? name + " في كيورميد الكويت" : name + " at Curemed Kuwait");
  const seo = (
    <Seo
      title={productTitle(name, isAr ? meta.nameAr : meta.name, displaySize, lang, sharedArabicName ? product.sku : undefined)}
      description={description.slice(0, 160)}
      path={canonicalPath}
      image={product.mainImage}
      ogType="product"
      jsonLd={productJsonLd(name, images, description.slice(0, 500))}
    />
  );

  // Long-form landing layout, chosen per product in the admin product editor.
  // The resolver is brand-aware, so a style stored for another brand never
  // renders. A Flexitol style additionally has to pass the local brand check
  // and is never handed to the legacy layout.
  if (landingTheme && variant) {
    const cover = assets.hero?.[0];
    // Routine opens on the second image and keeps the first in the round pack inset.
    const packFirst = landingTheme.kapivaLayout === "routine";
    const gallery = galleryImages(packFirst ? product.mainImage : cover || product.mainImage, variant === "peaks"
      ? [product.mainImage, ...assets.howToUse, ...images, ...assets.reviews, ...assets.benefits, ...assets.highlights, ...assets.ingredients]
      : [cover, ...images, ...assets.howToUse, ...assets.benefits, ...assets.highlights, ...assets.ingredients, ...assets.reviews]);
    return (
      <SiteLayout brand={meta.themeAttr}>
        {seo}
        <div className="pb-28 lg:pb-0">
          <FlexitolProductLanding
            autoplay={autoplay}
            key={product.id}
            variant={variant}
            campaignLayout={!!landingTheme.shopLayout}
            salesOpen={salesOpen}
            product={product}
            meta={meta}
            images={gallery}
            priceHidden={priceHidden}
            related={related}
            assets={assets}
          />
        </div>
      </SiteLayout>
    );
  }
  if (landingTheme && !isFlexitolThemeId(landingTheme.id)) {
    return (
      <SiteLayout brand={meta.themeAttr}>
        {seo}
        <div className="pb-28 lg:pb-0">
          <ProductLanding
            key={product.id}
            autoplay={autoplay}
            product={product}
            meta={meta}
            images={images}
            priceHidden={priceHidden}
            related={related}
            assets={assets}
          />
        </div>
      </SiteLayout>
    );
  }

  const category = isAr && product.categoryAr ? product.categoryAr : product.category;
  const usage = isAr && product.usageAr ? product.usageAr : product.usage;
  const benefits = (
    isAr && product.benefitsAr && product.benefitsAr.length ? product.benefitsAr : product.benefits
  ).filter(Boolean);
  const ingredients = (
    isAr && product.ingredientsAr && product.ingredientsAr.length
      ? product.ingredientsAr
      : product.ingredients
  ).filter(Boolean);
  const stockBadge = {
    in_stock: { label: t("common.inStock"), cls: "bg-green-500/10 text-green-700 dark:text-green-400" },
    low_stock: { label: t("common.lowStock"), cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
    out_of_stock: { label: t("common.outOfStock"), cls: "bg-red-500/10 text-red-700 dark:text-red-400" },
  }[product.stockStatus];

  return (
    <SiteLayout brand={meta.themeAttr}>
      {seo}
      <div className="bg-brand-soft border-b border-border/40">
        <div className="container py-3 text-xs sm:text-sm text-muted-foreground flex items-center gap-2">
          <Link to={`/${meta.slug}`} className="inline-flex items-center gap-1 hover:text-brand shrink-0"><ArrowLeft className="h-4 w-4 rtl:rotate-180" /> <span className="hidden sm:inline">{meta.name}</span></Link>
          <span className="shrink-0">/</span><span className="text-foreground line-clamp-1 flex-1 min-w-0">{name}</span>
          {isAdmin && (
            <Link
              to={`/admin/products/${product.slug || product.id}`}
              className="ml-auto inline-flex items-center gap-1.5 rounded-md bg-brand text-white px-2 sm:px-3 py-1.5 text-xs font-semibold hover:bg-brand/90 shrink-0"
              title="Edit product"
            >
              <Pencil className="h-3.5 w-3.5" /> <span className="hidden sm:inline">Edit</span>
            </Link>
          )}
        </div>
      </div>
      <section className="container py-6 md:py-16 grid grid-cols-1 lg:grid-cols-2 gap-6 lg:gap-16 pb-28 lg:pb-16">
        <DefaultGallery key={product.id} images={images} name={name} autoplay={autoplay} offerRelease={product.isOfferRelease === true} />
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-brand line-clamp-1">{meta.name} · {category}</p>
          <h1 className="mt-2 text-2xl sm:text-3xl md:text-4xl font-bold leading-tight">{name}</h1>
          {product.featured && (
            <span className="mt-3 inline-flex items-center gap-1 rounded-full bg-brand text-white px-2.5 py-1 text-xs font-semibold"><Star className="h-3 w-3 fill-current" /> {t("common.featured")}</span>
          )}
          <p className="mt-4 text-sm sm:text-base text-foreground/80">{shortDesc}</p>
          {priceHidden ? (
            <div className="mt-6 flex items-center gap-3 flex-wrap">
              <Button asChild size="lg" className="bg-brand hover:bg-brand/90 text-white">
                <Link to="/contact">
                  <MessageCircle className="h-4 w-4 mr-2" /> {t("price.contactForPrice")}
                </Link>
              </Button>
              <span className={cn("text-xs font-semibold rounded-full px-2.5 py-1", stockBadge.cls)}>
                {stockBadge.label}
              </span>
            </div>
          ) : (() => {
            // Unified savings guard, shared with the sticky mobile bar below:
            // finite, positive prices only, original strictly above current,
            // and a percentage that rounds above zero — never "-0%".
            const price = Number(product.price);
            const originalPrice = product.originalPrice;
            const hasDiscount = Number.isFinite(price) && price > 0 &&
              originalPrice != null && Number.isFinite(originalPrice) && originalPrice > price;
            const pct = hasDiscount ? Math.round((1 - price / originalPrice) * 100) : 0;
            const showDiscount = hasDiscount && pct > 0;
            const save = hasDiscount ? (originalPrice - price) : 0;
            return (
              <div className="mt-6 space-y-2">
                <div className="flex items-baseline gap-2 sm:gap-3 flex-wrap">
                  {hasDiscount ? (
                    <>
                      <span className="text-3xl sm:text-4xl font-bold text-red-600">KD {product.price.toFixed(2)}</span>
                      <span className="text-base sm:text-xl line-through text-muted-foreground">KD {(product.originalPrice as number).toFixed(2)}</span>
                      {showDiscount && (
                        <span className="inline-flex items-center rounded-full bg-red-600 text-white px-2 sm:px-2.5 py-0.5 sm:py-1 text-[11px] sm:text-xs font-bold">-{pct}% {t("discount.off")}</span>
                      )}
                    </>
                  ) : (
                    <span className="text-3xl sm:text-4xl font-bold">KD {product.price.toFixed(2)}</span>
                  )}
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className={cn("text-xs font-semibold rounded-full px-2.5 py-1", stockBadge.cls)}>
                    {stockBadge.label}
                  </span>
                  {hasDiscount && (
                    <span className="text-xs sm:text-sm font-medium text-red-600">{t("discount.save")} KD {save.toFixed(2)}</span>
                  )}
                </div>
              </div>
            );
          })()}
          {!priceHidden && product.stockStatus !== "out_of_stock" && (
            <div className="mt-6 hidden lg:block">
              <AddToCartButton product={product} size="lg" fullWidth />
            </div>
          )}
          <div className="mt-6 grid grid-cols-2 gap-3 text-sm">
            {displaySize && <div className="rounded-lg bg-muted/50 p-3"><p className="text-muted-foreground text-xs">{t("product.size")}</p><p className="font-semibold mt-0.5 break-words">{displaySize}</p></div>}
            <div className="rounded-lg bg-muted/50 p-3"><p className="text-muted-foreground text-xs">{t("product.sku")}</p><p className="font-semibold mt-0.5 break-words">{product.sku}</p></div>
          </div>
          <div className="mt-8 space-y-6">
            <div><h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground mb-3">{t("product.benefits")}</h3>
              <ul className="grid gap-2 sm:grid-cols-2">{benefits.map((b, i) => <li key={i} className="flex items-start gap-2 text-sm"><Check className="h-4 w-4 text-brand mt-0.5 shrink-0" /> <span>{b}</span></li>)}</ul></div>
            <div className="text-sm text-foreground/80"><h3 className="font-semibold uppercase tracking-wider text-muted-foreground mb-3">{t("product.description")}</h3>
              <ProductDescription text={longDesc || ""} />
            </div>
            <div><h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground mb-3">{t("product.ingredients")}</h3>
              <div className="flex flex-wrap gap-2">{ingredients.map((i, idx) => <span key={idx} className="text-xs px-2.5 py-1 rounded-full bg-muted">{i}</span>)}</div></div>
            <div><h3 className="font-semibold text-sm uppercase tracking-wider text-muted-foreground mb-3">{t("product.usage")}</h3><p className="text-sm leading-relaxed text-foreground/80 whitespace-pre-line">{usage}</p></div>
          </div>
          <Button asChild size="lg" className="mt-8 bg-brand hover:bg-brand/90 text-white"><a href={`/${meta.slug}#contact`}>{t("product.inquire")}</a></Button>
        </div>
      </section>

      {/* Sticky mobile add-to-cart bar */}
      {product.stockStatus !== "out_of_stock" && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-background/95 backdrop-blur border-t border-border px-3 py-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] flex items-center gap-3 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]">
          {priceHidden ? (
            <Button asChild className="w-full bg-brand hover:bg-brand/90 text-white">
              <Link to="/contact"><MessageCircle className="h-4 w-4 mr-2" /> {t("price.contactForPrice")}</Link>
            </Button>
          ) : (
            <>
              <div className="flex flex-col leading-tight shrink-0">
                {(() => {
                  // Same unified guard as the main price block above.
                  const price = Number(product.price);
                  const originalPrice = product.originalPrice;
                  const hasDiscount = Number.isFinite(price) && price > 0 &&
                    originalPrice != null && Number.isFinite(originalPrice) && originalPrice > price;
                  return (
                    <>
                      {hasDiscount && (
                        <span className="text-[10px] line-through text-muted-foreground">KD {originalPrice.toFixed(2)}</span>
                      )}
                      <span className={cn("text-base font-bold", hasDiscount ? "text-red-600" : "text-foreground")}>KD {product.price.toFixed(2)}</span>
                    </>
                  );
                })()}
              </div>
              <div className="flex-1">
                <AddToCartButton product={product} fullWidth />
              </div>
            </>
          )}
        </div>
      )}
      <ProductReviews productId={product.id} />
      {related.length > 0 && (
        <section className="container py-12 md:py-16">
          <h2 className="text-2xl md:text-3xl font-bold mb-8">{t("common.relatedProducts")}</h2>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">{related.map((p) => <ProductCard key={p.id} product={p} compact />)}</div>
        </section>
      )}
    </SiteLayout>
  );
}

function DefaultGallery({ images, name, autoplay, offerRelease }: {
  images: string[]; name: string; autoplay: boolean; offerRelease: boolean;
}) {
  const { lang } = useI18n();
  const gallery = useProductGallery(images, autoplay);
  return (
    <div {...gallery.handlers}>
      {/* Collection membership leads the gallery, above the square image and
          clear of the playback control pinned to its far end. */}
      {offerRelease && (
        <div className="mb-2 flex flex-wrap justify-start gap-2">
          <LocalizedOfferBadge />
        </div>
      )}
      <div className="relative aspect-square rounded-2xl md:rounded-3xl overflow-hidden bg-brand-soft border border-border">
        {gallery.src && <ImageZoom src={gallery.src} alt={name} onOpenChange={gallery.setZoomed} />}
        {gallery.control}
      </div>
      {gallery.list.length > 1 && (
        <div className="mt-3 sm:mt-4 flex sm:grid sm:grid-cols-4 gap-2 sm:gap-3 overflow-x-auto sm:overflow-visible no-scrollbar snap-x snap-mandatory -mx-1 sm:mx-0 px-1 sm:px-0">
          {gallery.list.map((src, i) => (
            <button key={src} type="button" onClick={() => gallery.select(src)}
              aria-pressed={gallery.active === i} aria-label={(lang === "ar" ? "صورة " : "Image ") + (i + 1)}
              className={cn("shrink-0 w-20 h-20 sm:w-auto sm:h-auto sm:aspect-square rounded-lg sm:rounded-xl overflow-hidden border-2 transition-all bg-brand-soft snap-start", gallery.active === i ? "border-brand" : "border-border hover:border-brand/40")}>
              <img src={src} alt="" width={200} height={200} className="h-full w-full object-cover" loading="lazy" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
