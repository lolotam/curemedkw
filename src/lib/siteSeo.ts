// Pure helpers for storefront SEO metadata. No React, no Supabase, so the
// rules (production origin, JSON-LD escaping, offer gating) are unit-testable.

import { resolveEcommerceMode, type EcommerceMode } from "./ecommerceMode";
import type { Lang } from "./i18n";

/** The Releases & Sales collection route shared by the SPA, SSR and sitemap. */
export const RELEASES_SALES_PATH = "/releases-sales";
/** Explicit og:image for the collection (Seo has no default og:image). */
export const RELEASES_SALES_IMAGE = "/favicon.png";

/** Bilingual first response: both languages until React mounts with one active. */
export const releasesSalesInitialTitle = "Releases & Sales | الجديد والعروض | CureMed Kuwait";
export const releasesSalesInitialDescription =
  "Explore new releases and selected offers from CureMed Kuwait. اكتشف أحدث المنتجات والعروض المختارة من كيورميد الكويت.";

/** Localized title plus store name, used on mount and on language switch. */
export function releasesSalesTitle(lang: Lang): string {
  return lang === "ar" ? "الجديد والعروض | كيورميد الكويت" : "Releases & Sales | Curemed Kuwait";
}

export function releasesSalesDescription(lang: Lang): string {
  return lang === "ar"
    ? "اكتشف أحدث المنتجات والعروض المختارة من كيورميد الكويت."
    : "Explore new releases and selected offers from CureMed Kuwait.";
}

/** The checkout UI has defaults for missing settings. A public Offer requires
 * a confirmed open store, both in the first response and after React mounts. */
export function canAdvertiseOffer(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  const mode = value as Partial<EcommerceMode>;
  if (mode.shoppingEnabled !== true) return false;
  if (mode.addToCartEnabled !== undefined && typeof mode.addToCartEnabled !== "boolean") return false;
  if (mode.checkoutEnabled !== undefined && typeof mode.checkoutEnabled !== "boolean") return false;
  return !resolveEcommerceMode(mode).isOnHold;
}

/** Production origin. Never derive from `window.location`: preview and staging hosts must not leak into canonicals. */
export const SITE_ORIGIN = "https://curemedkw.com";

/** Hero buttons can contain absolute links saved by the old page editor. */
export function storefrontHref(value: string) {
  try {
    const url = new URL(value, SITE_ORIGIN);
    if (!/^(https?):$/.test(url.protocol) ||
        !/^(?:(?:www\.)?curemedkw\.com|curemedkw\.lovable\.app)$/i.test(url.hostname)) return value;
    if (!value.startsWith("/") && !/^https?:/i.test(value)) return value;
    const path = /^\/(?:home\/?)?$/.test(url.pathname) ? "/curemed" : url.pathname;
    return "/" + path.replace(/^\/+/, "") + url.search + url.hash;
  } catch {
    return "";
  }
}

/** Normalises a route path: leading slash, no query string, no hash. */
export function normalizePath(path: string): string {
  const bare = (path ?? "").split(/[?#]/, 1)[0].trim();
  return bare.startsWith("/") ? bare : `/${bare}`;
}

/** Absolute production URL for a route path. */
export function absoluteUrl(path: string): string {
  return `${SITE_ORIGIN}${normalizePath(path)}`;
}

/**
 * Absolute https URL for an image, or undefined when it is empty or not a
 * web URL (data:, javascript:, malformed). Root-relative paths resolve
 * against the production origin.
 */
export function absoluteImageUrl(src: string | null | undefined): string | undefined {
  const value = (src ?? "").trim();
  if (!value) return undefined;
  if (value.startsWith("//")) return undefined;
  if (value.startsWith("/")) return `${SITE_ORIGIN}${value}`;
  try {
    const u = new URL(value);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Serialises JSON-LD for inline `<script>` use. `<`, `>`, `&` and the JS line
 * separators are written as \uXXXX escapes, so catalogue text such as
 * `</script><script>…` cannot break out of the script element. The output is
 * still valid JSON with identical meaning.
 */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Path segment for a product URL: slug when set, otherwise the id (legacy rows). */
export function productPathSegment(product: { slug?: string | null; id: string }): string {
  return product.slug?.trim() || product.id;
}

export function productCanonicalPath(brandSlug: string, product: { slug?: string | null; id: string }): string {
  return `/${brandSlug}/product/${encodeURIComponent(productPathSegment(product))}`;
}

// Match whole amounts and units regardless of spacing, without treating 50ml as part of 150ml.
function sizeTokens(text: string) {
  const tokens = text.toLowerCase()
    .replace(/(\d)\s*(?:caps?|capsules?)\b/g, "$1 capsules")
    .replace(/(\d)\s*منديلًا(?=\s|$)/g, "$1 قطعة")
    .match(/\d+(?:\.\d+)?|\p{L}+|\S/gu) ?? [];
  return tokens.map(token => token === "gm" ? "g" : token === "×" ? "x" : token);
}

export function productTitle(name: string, brand: string, size?: string, lang = "en", distinguishingSku?: string) {
  const variant = size?.trim();
  const words = sizeTokens(name);
  const pack = sizeTokens(variant || "");
  const hasSize = words.some((_, start) => pack.every((token, i) => words[start + i] === token));
  const label = name + (variant && !hasSize ? " (" + variant + ")" : "")
    + (distinguishingSku?.trim() ? " · " + distinguishingSku.trim() : "");
  const suffix = lang === "ar" ? "كيورميد الكويت" : "Curemed Kuwait";
  const normalizedName = name.toLowerCase().replaceAll("فليكستول", "فليكسيتول");
  return label + (normalizedName.includes(brand.toLowerCase()) ? "" : " — " + brand) + " | " + suffix;
}

export interface ProductJsonLdInput {
  name: string;
  alternateName?: string;
  sku?: string;
  images: (string | null | undefined)[];
  description: string;
  brandName: string;
  url: string;
  price: number;
  stockStatus: string;
  /**
   * True only when the price is known to be public AND selling is open.
   * Unknown (still loading / failed), hidden prices and an e-commerce hold all
   * pass false, so no `offers` is emitted.
   */
  includeOffer: boolean;
}

export function buildProductJsonLd(input: ProductJsonLdInput): Record<string, unknown> {
  const images = input.images
    .map((i) => absoluteImageUrl(i))
    .filter((i): i is string => !!i);
  const knownStock = ["in_stock", "low_stock", "out_of_stock"].includes(input.stockStatus);
  const offerable = input.includeOffer && knownStock && Number.isFinite(input.price) && input.price > 0;
  return {
    "@context": "https://schema.org",
    "@type": "Product",
    url: input.url,
    name: input.name,
    ...(input.alternateName?.trim() && input.alternateName !== input.name ? { alternateName: input.alternateName } : {}),
    ...(input.sku?.trim() ? { sku: input.sku.trim() } : {}),
    ...(images.length ? { image: images } : {}),
    description: input.description,
    brand: { "@type": "Brand", name: input.brandName },
    ...(offerable
      ? {
          offers: {
            "@type": "Offer",
            price: input.price,
            priceCurrency: "KWD",
            availability:
              input.stockStatus === "out_of_stock"
                ? "https://schema.org/OutOfStock"
                : "https://schema.org/InStock",
            url: input.url,
          },
        }
      : {}),
  };
}
