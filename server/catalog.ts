import { BRANDS } from "../src/lib/brands";
import type { BrandKey, StockStatus } from "../src/lib/db";
import { isMissingOfferReleaseColumnError, isValidPublicCatalogProduct } from "../src/lib/offerRelease";
import { resolvePriceVisibility } from "../src/lib/priceVisibility";
import { canAdvertiseOffer, productCanonicalPath } from "../src/lib/siteSeo";

// Public storefront fields only. Never forward incoming cookies or authorization.
export type Product = {
  id: string; slug: string | null; brand: BrandKey; name: string; size: string;
  short_description: string; long_description: string; main_image: string;
  name_ar?: string; short_description_ar?: string; sku?: string;
  stock_status: StockStatus; price: number;
  /** Raw input may omit the flag (old schema); catalog() normalizes it to a strict boolean. */
  is_offer_release?: boolean;
};
/** Catalog output row: `is_offer_release` is always a normalized boolean. */
export type CatalogProduct = Product & { is_offer_release: boolean };
type Category = { id: string; slug: string; name_en: string; is_active: boolean };
type Membership = { product_id: string; category_id: string };
type Setting = { key: string; value: unknown };

export function pathFor(p: Product) {
  return productCanonicalPath(BRANDS[p.brand].slug, p);
}

export function catalog(rows: Product[], groups: Category[], links: Membership[]) {
  // Shared public validity predicate and id-first deduplication, so a stale
  // duplicated row can never shadow the collection's deterministic order.
  const products: CatalogProduct[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (seen.has(row.id)) continue;
    if (!isValidPublicCatalogProduct(row)) continue;
    seen.add(row.id);
    products.push({ ...row, is_offer_release: row.is_offer_release === true });
  }
  const byId = new Map(products.map(p => [p.id, p]));
  const bySlug = new Map(products.filter(p => p.slug).map(p => [p.slug, p]));
  const members = new Map<string, Product[]>();
  for (const { category_id, product_id } of links) {
    const product = byId.get(product_id);
    if (!product) continue;
    if (!members.has(category_id)) members.set(category_id, []);
    members.get(category_id)!.push(product);
  }
  const categories = groups.filter(c => c.is_active && c.slug && !/[/?#\\]/.test(c.slug) && c.slug !== "." && c.slug !== "..");
  return { products, categories, members, find: (key: string) => bySlug.get(key) ?? byId.get(key) };
}
export type Catalog = ReturnType<typeof catalog>;

export function displayPolicy(settings: Setting[], brand: BrandKey) {
  const visibility = resolvePriceVisibility(settings.find(s => s.key === "price_visibility")?.value);
  const mode = settings.find(s => s.key === "ecommerce_mode");
  const publicPrice = !visibility.global && !visibility.brands[brand];
  return { publicPrice, offer: publicPrice && canAdvertiseOffer(mode?.value) };
}

/** Catalog projection including the collection flag. */
const PRODUCTS_WITH_FLAG_SELECT =
  "select=id,brand,slug,name,name_ar,sku,size,short_description,short_description_ar,long_description,main_image,stock_status,price,is_offer_release&order=created_at.asc,id.asc";
/** Previous projection, used once when the flag column is confirmed absent. */
const PRODUCTS_LEGACY_SELECT =
  "select=id,brand,slug,name,name_ar,sku,size,short_description,short_description_ar,long_description,main_image,stock_status,price&order=created_at.asc,id.asc";

export function publicStore(base: string, anonKey: string) {
  async function read<T>(table: string, query: string, signal: AbortSignal): Promise<T[]> {
    if (!base || !anonKey) throw new Error("Public storefront configuration unavailable");
    const url = new URL("/rest/v1/" + table + "?" + query, base);
    const rows: T[] = [];
    for (;;) {
      url.searchParams.set("offset", String(rows.length));
      url.searchParams.set("limit", "500");
      const response = await fetch(url, {
        signal, redirect: "error",
        headers: { apikey: anonKey, Prefer: "count=exact" },
      });
      if (!response.ok) {
        // Preserve the API status and code so the caller can tell a confirmed
        // missing column apart from permissions, outages and malformed bodies.
        let detail: unknown = null;
        try { detail = await response.json(); } catch { /* non-JSON body stays unclassified */ }
        throw Object.assign(new Error("Catalog unavailable"), {
          ...(detail && typeof detail === "object" ? detail as Record<string, unknown> : {}),
          // The real HTTP status is applied last: a JSON body carrying its own
          // `status` field can never overwrite it.
          status: response.status,
        });
      }
      const page = await response.json();
      if (!Array.isArray(page)) throw new Error("Unexpected catalog response");
      rows.push(...page);
      const count = response.headers.get("content-range")?.split("/")[1];
      if (count && count !== "*") {
        if (rows.length >= Number(count)) return rows;
        if (!page.length) throw new Error("Incomplete catalog");
      } else if (page.length < 500) return rows;
    }
  }
  /**
   * Products read with one bounded fallback: on a strict missing
   * `is_offer_release` column error only, retry once with the previous
   * projection. The retry shares the original timeout budget and restarts
   * pagination from zero; the old rows normalize to `false` in catalog().
   */
  async function readProducts(signal: AbortSignal): Promise<Product[]> {
    try {
      return await read<Product>("products", PRODUCTS_WITH_FLAG_SELECT, signal);
    } catch (error) {
      if (!isMissingOfferReleaseColumnError(error, { requireTableProducts: true })) throw error;
      return read<Product>("products", PRODUCTS_LEGACY_SELECT, signal);
    }
  }
  // Share short-lived, anonymous catalog reads across requests. Do not cache
  // failed reads or the visibility and checkout decision with these rows.
  let pending: Promise<Catalog> | undefined;
  let expires = 0;
  return {
    async loaderEnabled() {
      const rows = await read<Setting>("site_settings", "select=value&key=eq.loader_page_enabled", AbortSignal.timeout(4500));
      return rows[0]?.value !== false;
    },
    catalog() {
      if (!pending || Date.now() >= expires) {
        expires = Date.now() + 30_000;
        pending = Promise.all([
          readProducts(AbortSignal.timeout(4500)),
          read<Category>("categories", "select=id,slug,name_en,is_active&is_active=eq.true&order=id", AbortSignal.timeout(4500)),
          read<Membership>("product_categories", "select=product_id,category_id&order=product_id,category_id", AbortSignal.timeout(4500)),
        ]).then(([products, categories, links]) => catalog(products, categories, links))
          .catch(error => { pending = undefined; throw error; });
      }
      return pending;
    },
    settings() {
      return read<Setting>("site_settings", "select=key,value&key=in.(price_visibility,ecommerce_mode)&order=key", AbortSignal.timeout(4500))
        .catch(() => []);
    },
  };
}
