import { BRANDS } from "../src/lib/brands";
import type { BrandKey, StockStatus } from "../src/lib/db";
import { resolveEcommerceMode } from "../src/lib/ecommerceMode";
import { productCanonicalPath } from "../src/lib/siteSeo";

// Public storefront fields only. Never forward incoming cookies or authorization.
export type Product = {
  id: string; slug: string | null; brand: BrandKey; name: string; size: string;
  short_description: string; long_description: string; main_image: string;
  stock_status: StockStatus; price: number;
};
type Category = { id: string; slug: string; name_en: string; is_active: boolean };
type Membership = { product_id: string; category_id: string };
type Setting = { key: string; value: unknown };
type Visibility = { global?: boolean; brands?: Partial<Record<BrandKey, boolean>> };

export function pathFor(p: Product) {
  return productCanonicalPath(BRANDS[p.brand].slug, p);
}

function segment(value: string) {
  return !!value && !/[/?#\\]/.test(value) && value !== "." && value !== "..";
}

export function catalog(rows: Product[], groups: Category[], links: Membership[]) {
  const products = rows.filter(p => Object.prototype.hasOwnProperty.call(BRANDS, p.brand) && p.name && segment(p.slug || p.id));
  const byId = new Map(products.map(p => [p.id, p]));
  const bySlug = new Map(products.filter(p => p.slug).map(p => [p.slug, p]));
  const members = new Map<string, Product[]>();
  for (const { category_id, product_id } of links) {
    const product = byId.get(product_id);
    if (!product) continue;
    if (!members.has(category_id)) members.set(category_id, []);
    members.get(category_id)!.push(product);
  }
  const categories = groups.filter(c => c.is_active && segment(c.slug));
  return { products, categories, members, find: (key: string) => bySlug.get(key) ?? byId.get(key) };
}
export type Catalog = ReturnType<typeof catalog>;

export function displayPolicy(settings: Setting[], brand: BrandKey) {
  const visibility = settings.find(s => s.key === "price_visibility")?.value as Visibility | undefined;
  const mode = settings.find(s => s.key === "ecommerce_mode");
  const publicPrice = visibility?.global === false && (visibility.brands?.[brand] ?? false) === false;
  return { publicPrice, offer: publicPrice && !!mode?.value && !resolveEcommerceMode(mode.value).isOnHold };
}

export function publicStore(base: string, anonKey: string) {
  async function read<T>(table: string, query: string): Promise<T[]> {
    if (!base || !anonKey) throw new Error("Public storefront configuration unavailable");
    const url = new URL("/rest/v1/" + table + "?" + query, base);
    const rows: T[] = [];
    const signal = AbortSignal.timeout(4500);
    for (;;) {
      url.searchParams.set("offset", String(rows.length));
      url.searchParams.set("limit", "500");
      const response = await fetch(url, {
        signal, redirect: "error",
        headers: { apikey: anonKey, Prefer: "count=exact" },
      });
      if (!response.ok) throw new Error("Catalog unavailable");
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
  // Share short-lived, anonymous catalog reads across requests. Do not cache
  // failed reads or the visibility and checkout decision with these rows.
  let pending: Promise<Catalog> | undefined;
  let expires = 0;
  return {
    async loaderEnabled() {
      const rows = await read<Setting>("site_settings", "select=value&key=eq.loader_page_enabled");
      return rows[0]?.value !== false;
    },
    catalog() {
      if (!pending || Date.now() >= expires) {
        expires = Date.now() + 30_000;
        pending = Promise.all([
          read<Product>("products", "select=id,brand,slug,name,size,short_description,long_description,main_image,stock_status,price&order=created_at.asc,id.asc"),
          read<Category>("categories", "select=id,slug,name_en,is_active&is_active=eq.true&order=id"),
          read<Membership>("product_categories", "select=product_id,category_id&order=product_id,category_id"),
        ]).then(([products, categories, links]) => catalog(products, categories, links))
          .catch(error => { pending = undefined; throw error; });
      }
      return pending;
    },
    settings() {
      return read<Setting>("site_settings", "select=key,value&key=in.(price_visibility,ecommerce_mode)&order=key")
        .catch(() => []);
    },
  };
}
