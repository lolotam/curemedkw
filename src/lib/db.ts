import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/clientRuntime";
import type { Json } from "@/integrations/supabase/types";
import { convertToWebP } from "@/lib/imageConvert";
import { logOperation } from "@/lib/logs";
import {
  ECOMMERCE_MODE_KEY,
  resolveEcommerceMode,
  type EcommerceGates,
} from "@/lib/ecommerceMode";
import { NO_LANDING_THEME, isLandingThemeAllowedForBrand, type LandingAssets } from "@/lib/landingThemes";
import { isMissingOfferReleaseColumnError, isValidPublicCatalogProduct } from "./offerRelease";
import { resolvePriceVisibility, type PriceVisibility } from "./priceVisibility";
export type { PriceVisibility } from "./priceVisibility";
import {
  SHIPPING_POLICY_KEY,
  parseShippingPolicy,
  resolveShippingPolicyRow,
  type ShippingPolicy,
  type ShippingPolicyResolution,
} from "./shippingPolicy";
export type { ShippingPolicy, ShippingPolicyResolution } from "./shippingPolicy";

export type BrandKey =
  | "flexitol"
  | "kapiva"
  | "nada"
  | "abc"
  | "lafes"
  | "hartington"
  | "phytophar"
  | "hualunhongli";
export type StockStatus = "in_stock" | "low_stock" | "out_of_stock";

/* ============================================================
 * Domain types (camelCase) + DB row mappers
 * ============================================================ */

export interface Product {
  id: string;
  slug: string;
  brand: BrandKey;
  name: string;
  category: string;

  categoryId: string | null;
  categoryIds: string[];
  price: number;
  originalPrice: number | null;
  shortDescription: string;
  longDescription: string;
  mainImage: string;
  gallery: string[];
  galleryAutoplay?: boolean | null;
  ingredients: string[];
  benefits: string[];
  usage: string;
  size: string;
  sku: string;
  stockStatus: StockStatus;
  featured: boolean;
  tags: string[];
  sourceUrl: string;
  createdAt: string;
  updatedAt: string;
  // Arabic translations
  nameAr: string;
  categoryAr: string;
  shortDescriptionAr: string;
  longDescriptionAr: string;
  usageAr: string;
  benefitsAr: string[];
  ingredientsAr: string[];
  // Landing-page theme (empty = default product detail layout)
  landingTheme: string;
  landingAssets: LandingAssets;
  /** Manual "Releases & Sales" membership. Only literal true qualifies. */
  isOfferRelease: boolean;
}

export interface Message {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  brand: BrandKey | "curemed" | null;
  subject: string;
  message: string;
  read: boolean;
  createdAt: string;
}

export interface Subscriber {
  id: string;
  email: string;
  createdAt: string;
}

type ProductRow = {
  id: string; slug: string; brand: BrandKey; name: string; category: string; price: number;
  short_description: string; long_description: string; main_image: string;
  gallery: string[]; ingredients: string[]; benefits: string[]; usage: string;
  gallery_autoplay: boolean | null;
  size: string; sku: string; stock_status: StockStatus; featured: boolean;
  tags: string[]; created_at: string; updated_at: string;
  category_id: string | null;
  original_price: number | null;
  source_url: string;
  name_ar: string;
  category_ar: string;
  short_description_ar: string;
  long_description_ar: string;
  usage_ar: string;
  benefits_ar: string[];
  ingredients_ar: string[];
  landing_theme: string;
  landing_assets: LandingAssets;
  is_offer_release: boolean;
};

const rowToProduct = (r: ProductRow): Product => ({
  id: r.id,
  slug: (r as any).slug ?? "",
  brand: r.brand,

  name: r.name,
  category: r.category,
  categoryId: r.category_id ?? null,
  categoryIds: [],
  price: Number(r.price),
  originalPrice: r.original_price === null || r.original_price === undefined ? null : Number(r.original_price),
  shortDescription: r.short_description,
  longDescription: r.long_description,
  mainImage: r.main_image,
  gallery: r.gallery ?? [],
  galleryAutoplay: r.gallery_autoplay ?? null,
  ingredients: r.ingredients ?? [],
  benefits: r.benefits ?? [],
  usage: r.usage,
  size: r.size,
  sku: r.sku,
  stockStatus: r.stock_status,
  featured: r.featured,
  tags: r.tags ?? [],
  sourceUrl: r.source_url ?? "",
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  nameAr: r.name_ar ?? "",
  categoryAr: r.category_ar ?? "",
  shortDescriptionAr: r.short_description_ar ?? "",
  longDescriptionAr: r.long_description_ar ?? "",
  usageAr: r.usage_ar ?? "",
  benefitsAr: r.benefits_ar ?? [],
  ingredientsAr: r.ingredients_ar ?? [],
  landingTheme: r.landing_theme ?? "",
  landingAssets: r.landing_assets ?? {},
  // Strict on purpose: missing or null legacy input stays off.
  isOfferRelease: r.is_offer_release === true,
});

export type ProductInput = Omit<Product, "id" | "slug" | "createdAt" | "updatedAt" | "isOfferRelease"> & {
  slug?: string;
  /** Serialized only when supplied, including explicit false. */
  isOfferRelease?: boolean;
};

const productToRow = (p: Partial<ProductInput>): Partial<ProductRow> => {
  const out: any = {};
  if (p.brand !== undefined) out.brand = p.brand;
  if (p.name !== undefined) out.name = p.name;
  if (p.category !== undefined) out.category = p.category;
  if (p.categoryId !== undefined) out.category_id = p.categoryId;
  if (p.price !== undefined) out.price = p.price;
  if (p.originalPrice !== undefined) out.original_price = p.originalPrice;
  if (p.shortDescription !== undefined) out.short_description = p.shortDescription;
  if (p.longDescription !== undefined) out.long_description = p.longDescription;
  if (p.mainImage !== undefined) out.main_image = p.mainImage;
  if (p.gallery !== undefined) out.gallery = p.gallery;
  if (p.galleryAutoplay !== undefined) out.gallery_autoplay = p.galleryAutoplay;
  if (p.ingredients !== undefined) out.ingredients = p.ingredients;
  if (p.benefits !== undefined) out.benefits = p.benefits;
  if (p.usage !== undefined) out.usage = p.usage;
  if (p.size !== undefined) out.size = p.size;
  if (p.sku !== undefined) out.sku = p.sku;
  if (p.stockStatus !== undefined) out.stock_status = p.stockStatus;
  if (p.featured !== undefined) out.featured = p.featured;
  if (p.tags !== undefined) out.tags = p.tags;
  if (p.sourceUrl !== undefined) out.source_url = p.sourceUrl;
  if (p.nameAr !== undefined) out.name_ar = p.nameAr;
  if (p.categoryAr !== undefined) out.category_ar = p.categoryAr;
  if (p.shortDescriptionAr !== undefined) out.short_description_ar = p.shortDescriptionAr;
  if (p.longDescriptionAr !== undefined) out.long_description_ar = p.longDescriptionAr;
  if (p.usageAr !== undefined) out.usage_ar = p.usageAr;
  if (p.benefitsAr !== undefined) out.benefits_ar = p.benefitsAr;
  if (p.ingredientsAr !== undefined) out.ingredients_ar = p.ingredientsAr;
  if (p.landingTheme !== undefined) out.landing_theme = p.landingTheme;
  if (p.landingAssets !== undefined) out.landing_assets = p.landingAssets;
  if (p.isOfferRelease !== undefined) out.is_offer_release = p.isOfferRelease;
  return out;
};

/* ============================================================
 * Query keys
 * ============================================================ */

export const qk = {
  products: ["products"] as const,
  product: (id: string) => ["products", id] as const,
  // Distinct from qk.product(id); refreshed by the qk.products prefix invalidation.
  productsOfferReleases: ["products", "collection", "releases-sales"] as const,
  productsByBrand: (b: BrandKey) => ["products", "brand", b] as const,
  productsFeatured: ["products", "featured"] as const,
  productsDiscounted: ["products", "discounted"] as const,
  productsByCategory: (id: string) => ["products", "category", id] as const,
  messages: ["messages"] as const,
  unreadCount: ["messages", "unread"] as const,
  subscribers: ["subscribers"] as const,
  categories: ["categories"] as const,
  category: (slug: string) => ["categories", "slug", slug] as const,
  tags: ["tags"] as const,
  testimonials: ["testimonials"] as const,
  siteSetting: (key: string) => ["site_settings", key] as const,
  productReviews: (productId: string) => ["product_reviews", productId] as const,
  approvedReviews: ["product_reviews", "approved"] as const,
  adminReviews: ["product_reviews", "admin"] as const,
  orders: ["orders"] as const,
  order: (id: string) => ["orders", id] as const,
  checkoutConfirmation: (id: string) => ["checkout-confirmation", id] as const,
  profile: (id: string) => ["profile", id] as const,
  myOrders: (uid: string) => ["orders", "mine", uid] as const,
  myNotifications: (uid: string) => ["notifications", "mine", uid] as const,
  notificationsUnread: (uid: string) => ["notifications", "unread", uid] as const,
  coupons: ["coupons"] as const,
  notificationTemplates: ["notification_templates"] as const,
  adminUsers: ["admin", "users"] as const,
  appLogs: (from?: string, to?: string) => ["app_logs", from, to] as const,
};

/* ============================================================
 * Products
 * ============================================================ */

export function useProducts() {
  return useQuery({
    queryKey: qk.products,
    queryFn: async () => {
      const [{ data, error }, { data: links, error: linkErr }] = await Promise.all([
        supabase.from("products").select("*").order("updated_at", { ascending: false }),
        supabase.from("product_categories").select("product_id, category_id"),
      ]);
      if (error) throw error;
      if (linkErr) throw linkErr;
      const linkMap = new Map<string, string[]>();
      for (const l of (links ?? []) as { product_id: string; category_id: string }[]) {
        const arr = linkMap.get(l.product_id) ?? [];
        arr.push(l.category_id);
        linkMap.set(l.product_id, arr);
      }
      return (data as ProductRow[]).map((r) => {
        const p = rowToProduct(r);
        const ids = linkMap.get(p.id) ?? (p.categoryId ? [p.categoryId] : []);
        return { ...p, categoryIds: ids };
      });
    },
  });
}

export function useProductsByBrand(brand: BrandKey) {
  return useQuery({
    queryKey: qk.productsByBrand(brand),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("brand", brand)
        .order("created_at", { ascending: true });
      if (error) throw error;
      const products = (data as ProductRow[]).map(rowToProduct);
      const ids = products.map((p) => p.id);
      if (!ids.length) return products;
      const { data: links, error: linkErr } = await supabase
        .from("product_categories")
        .select("product_id, category_id")
        .in("product_id", ids);
      if (linkErr) throw linkErr;
      const linkMap = new Map<string, string[]>();
      for (const l of (links ?? []) as { product_id: string; category_id: string }[]) {
        const arr = linkMap.get(l.product_id) ?? [];
        arr.push(l.category_id);
        linkMap.set(l.product_id, arr);
      }
      return products.map((p) => ({
        ...p,
        categoryIds: linkMap.get(p.id) ?? (p.categoryId ? [p.categoryId] : []),
      }));
    },
  });
}

export function useFeaturedProducts() {
  return useQuery({
    queryKey: qk.productsFeatured,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .eq("featured", true)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data as ProductRow[]).map(rowToProduct);
    },
  });
}

export function useDiscountedProducts() {
  return useQuery({
    queryKey: qk.productsDiscounted,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .not("original_price", "is", null)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data as ProductRow[])
        .map(rowToProduct)
        .filter((p) => (p.originalPrice ?? 0) > p.price && p.price > 0);
    },
  });
}

export function useProduct(slugOrId: string | undefined) {
  return useQuery({
    queryKey: qk.product(slugOrId ?? ""),
    enabled: !!slugOrId,
    queryFn: async () => {
      const key = slugOrId!;
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key);
      // Try slug first
      let { data, error } = await supabase
        .from("products").select("*").eq("slug", key).maybeSingle();
      if (error) throw error;
      // Legacy UUID fallback
      if (!data && isUuid) {
        const res = await supabase
          .from("products").select("*").eq("id", key).maybeSingle();
        if (res.error) throw res.error;
        data = res.data;
      }
      if (!data) return null;
      const product = rowToProduct(data as ProductRow);
      const { data: links, error: linkErr } = await supabase
        .from("product_categories")
        .select("category_id")
        .eq("product_id", product.id);
      if (linkErr) throw linkErr;
      const ids = (links ?? []).map((l: any) => l.category_id as string);
      return {
        ...product,
        categoryIds: ids.length ? ids : (product.categoryId ? [product.categoryId] : []),
      };
    },
  });
}


const landingThemeNotAllowed = (theme: string, brand: string) =>
  new Error(`Landing style "${theme}" is not available for brand "${brand}".`);

const OFFER_RELEASE_PAGE_SIZE = 500;

/**
 * Paged read of the manually curated "Releases & Sales" collection.
 *
 * Deterministic `created_at.asc,id.asc` order, paged in ranges of up to 500
 * rows until the exact count is covered. An incomplete read (fewer rows than
 * the reported count with an empty page) throws instead of silently serving a
 * partial collection, and only a confirmed missing `is_offer_release` column
 * resolves to an empty collection — every other failure propagates.
 */
export function useOfferReleaseProducts() {
  return useQuery({
    queryKey: qk.productsOfferReleases,
    queryFn: async () => {
      const rows: ProductRow[] = [];
      let from = 0;
      for (;;) {
        const { data, count, error } = await supabase
          .from("products")
          .select("*", { count: "exact" })
          .eq("is_offer_release", true)
          .order("created_at", { ascending: true })
          .order("id", { ascending: true })
          .range(from, from + OFFER_RELEASE_PAGE_SIZE - 1);
        if (error) {
          // Old schema: the collection is empty, not broken. Never widen this.
          if (isMissingOfferReleaseColumnError(error)) return [];
          throw error;
        }
        const page = (data ?? []) as ProductRow[];
        rows.push(...page);
        // An empty result is complete; an empty page under a larger count is not.
        if (typeof count === "number") {
          if (rows.length >= count) break;
          if (page.length === 0) throw new Error("Incomplete offer release catalog read");
        } else if (page.length < OFFER_RELEASE_PAGE_SIZE) {
          break;
        }
        from += page.length;
      }
      const products: Product[] = [];
      const seen = new Set<string>();
      for (const row of rows) {
        const product = rowToProduct(row);
        if (seen.has(product.id)) continue;
        if (product.isOfferRelease !== true) continue;
        if (!isValidPublicCatalogProduct(product)) continue;
        seen.add(product.id);
        products.push(product);
      }
      return products;
    },
  });
}

export function useCreateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ProductInput) => {
      // A style is only ever stored for a brand that may use it.
      if (input.landingTheme !== undefined && !isLandingThemeAllowedForBrand(input.landingTheme, input.brand)) {
        throw landingThemeNotAllowed(input.landingTheme, input.brand);
      }
      const ids = input.categoryIds ?? [];
      // Keep legacy primary category_id in sync (first selected, or existing value)
      const primary = ids[0] ?? input.categoryId ?? null;
      const row = productToRow({ ...input, categoryId: primary });
      const { data, error } = await supabase
        .from("products").insert(row as any).select("*").single();
      if (error) throw error;
      const product = rowToProduct(data as ProductRow);
      if (ids.length) {
        const rows = ids.map((cid) => ({ product_id: product.id, category_id: cid }));
        const { error: linkErr } = await supabase.from("product_categories").insert(rows);
        if (linkErr) throw linkErr;
      }
      // Sync any new tags into the master tags table
      await syncProductTags(input.tags ?? []);
      return { ...product, categoryIds: ids };
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.products });
      qc.invalidateQueries({ queryKey: qk.productsFeatured });
      qc.invalidateQueries({ queryKey: qk.tags });
      logOperation({ category: "admin", operation: "product_created", status: "success", metadata: { name: vars.name, brand: vars.brand } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "product_created", status: "failed", errorMessage: (err as Error).message, metadata: { name: vars.name } });
    },
  });
}

async function syncProductCategories(productId: string, desired: Set<string>) {
  const table = () => supabase.from("product_categories");
  const { data: links, error } = await table().select("category_id").eq("product_id", productId);
  if (error) throw error;
  const previous = new Set(links.map(link => link.category_id));
  const additions = [...desired].filter(id => !previous.has(id));
  const removals = [...previous].filter(id => !desired.has(id));
  // A concurrent sitemap refresh must never see retained categories disappear.
  if (additions.length) {
    const rows = additions.map(category_id => ({ product_id: productId, category_id }));
    const { error: insertError } = await table().insert(rows);
    if (insertError) throw insertError;
  }
  if (removals.length) {
    const { error: deleteError } = await table().delete().eq("product_id", productId).in("category_id", removals);
    if (deleteError) throw deleteError;
  }
}

export function useUpdateProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, patch, expectedAutoplay, expectedUpdatedAt }: {
      id: string; patch: Partial<ProductInput>; expectedAutoplay?: boolean | null;
      expectedUpdatedAt?: string;
    }) => {
      const ids = patch.categoryIds === undefined ? undefined : new Set(patch.categoryIds);
      const patchToWrite =
        ids !== undefined
          ? { ...patch, categoryId: patch.categoryIds[0] ?? null }
          : patch;
      // Landing style guard: the row must never end up with a style its brand
      // cannot use. With both fields in the patch the pair is checked as it
      // will be written; otherwise the stored row decides.
      const hasTheme = patch.landingTheme !== undefined;
      const hasBrand = patch.brand !== undefined;
      let write = patchToWrite;
      let brandFilter: BrandKey | undefined;
      let themeFilter: string | undefined;
      if (hasTheme || hasBrand) {
        let stored: { brand: BrandKey; landing_theme: string | null } | null = null;
        if (!hasTheme || !hasBrand) {
          const { data: row, error: readError } = await supabase
            .from("products").select("brand, landing_theme").eq("id", id).maybeSingle();
          if (readError) throw readError;
          if (!row) throw new Error("Product not found");
          stored = row;
        }
        const nextBrand = hasBrand ? patch.brand! : stored!.brand;
        if (hasTheme) {
          if (!isLandingThemeAllowedForBrand(patch.landingTheme, nextBrand)) {
            throw landingThemeNotAllowed(String(patch.landingTheme), nextBrand);
          }
          // The row could have changed brand since the read; matching the
          // brand keeps the write from landing on a product that can no
          // longer use the style.
          if (!hasBrand) brandFilter = stored!.brand;
        } else {
          // A concurrent bulk edit must not transfer a newly assigned style
          // to a different brand or be silently overwritten by the reset.
          themeFilter = stored!.landing_theme ?? NO_LANDING_THEME;
          if (!isLandingThemeAllowedForBrand(themeFilter, nextBrand)) {
            write = { ...write, landingTheme: NO_LANDING_THEME };
          }
        }
      }
      let update = supabase
        .from("products").update(productToRow(write)).eq("id", id);
      if (brandFilter !== undefined) update = update.eq("brand", brandFilter);
      if (themeFilter !== undefined) update = update.eq("landing_theme", themeFilter);
      if (expectedUpdatedAt) update = update.eq("updated_at", expectedUpdatedAt);
      if (expectedAutoplay !== undefined) {
        update = expectedAutoplay === null
          ? update.is("gallery_autoplay", null)
          : update.eq("gallery_autoplay", expectedAutoplay);
      }
      const { data, error } = await update.select("*").single();
      if (error) throw error;
      const product = rowToProduct(data as ProductRow);
      try {
        if (ids !== undefined) await syncProductCategories(id, ids);
        if (patch.tags !== undefined) await syncProductTags(patch.tags);
      } catch (syncError) {
        // The row committed. A category outage can also break the detail
        // refetch, so update the retry guard without guessing the saved links.
        if (patch.galleryAutoplay !== undefined || patch.isOfferRelease !== undefined) {
          for (const key of new Set([id, product.slug])) {
            qc.setQueryData<Product>(qk.product(key), cached =>
              cached?.id === id
                ? {
                  ...cached,
                  // Only a cached value that still matches the write's
                  // expectation is refreshed; anything newer stays put.
                  ...(patch.galleryAutoplay !== undefined &&
                    cached.galleryAutoplay === expectedAutoplay && {
                    galleryAutoplay: product.galleryAutoplay,
                  }),
                  ...(patch.isOfferRelease !== undefined && {
                    isOfferRelease: product.isOfferRelease,
                  }),
                }
                : cached);
          }
        }
        await qc.invalidateQueries({ queryKey: qk.products });
        // PostgREST can return plain objects. Inline edits still use the
        // original message, while the editor translates the partial-save code.
        const message = syncError && typeof syncError === "object" &&
          "message" in syncError && typeof syncError.message === "string"
          ? syncError.message : "Product category or tag sync failed";
        throw Object.assign(new Error(message, { cause: syncError }), {
          code: "PRODUCT_SYNC_FAILED",
          committedAt: product.updatedAt,
        });
      }
      return ids === undefined ? product : { ...product, categoryIds: [...ids] };
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.products });
      qc.invalidateQueries({ queryKey: qk.product(vars.id) });
      qc.invalidateQueries({ queryKey: qk.productsFeatured });
      qc.invalidateQueries({ queryKey: qk.tags });
      logOperation({ category: "admin", operation: "product_updated", status: "success", metadata: { id: vars.id } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "product_updated", status: "failed", errorMessage: (err as Error).message, metadata: { id: vars.id } });
    },
  });
}

export function useDeleteProduct() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("products").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: qk.products });
      qc.invalidateQueries({ queryKey: qk.productsFeatured });
      logOperation({ category: "admin", operation: "product_deleted", status: "success", metadata: { id } });
    },
    onError: (err, id) => {
      logOperation({ category: "admin", operation: "product_deleted", status: "failed", errorMessage: (err as Error).message, metadata: { id } });
    },
  });
}

export function useBulkDeleteProducts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      const { error } = await supabase.from("products").delete().in("id", ids);
      if (error) throw error;
    },
    onSuccess: (_, ids) => {
      qc.invalidateQueries({ queryKey: qk.products });
      qc.invalidateQueries({ queryKey: qk.productsFeatured });
      logOperation({ category: "admin", operation: "products_bulk_deleted", status: "success", metadata: { count: ids.length } });
    },
    onError: (err, ids) => {
      logOperation({ category: "admin", operation: "products_bulk_deleted", status: "failed", errorMessage: (err as Error).message, metadata: { count: ids.length } });
    },
  });
}

/**
 * Applies one landing style to an explicit list of products in a single
 * statement, restricted to one brand.
 *
 * Only the listed ids are written — never the whole brand — and the brand
 * filter keeps the write off any listed id that has since moved to another
 * brand. The number of rows the database reports back is returned so the
 * caller can tell a complete update from a partial one.
 */
export function useBulkUpdateLandingTheme() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ ids, brand, theme }: { ids: string[]; brand: BrandKey; theme: string }) => {
      const uniqueIds = Array.from(new Set(ids));
      if (!uniqueIds.length) throw new Error("No products selected.");
      if (!isLandingThemeAllowedForBrand(theme, brand)) throw landingThemeNotAllowed(theme, brand);
      const { data, error } = await supabase
        .from("products")
        .update({ landing_theme: theme })
        .eq("brand", brand)
        .in("id", uniqueIds)
        .select("id");
      if (error) throw error;
      const updated = ((data ?? []) as { id: string }[]).length;
      return { requested: uniqueIds.length, updated };
    },
    onSettled: (result, error, vars) => {
      // Re-read the products even after a failure: a transport error can hide
      // a committed write, so the table must never keep a stale style.
      qc.invalidateQueries({ queryKey: qk.products });
      qc.invalidateQueries({ queryKey: qk.productsFeatured });
      logOperation({
        category: "admin",
        operation: "products_bulk_style_updated",
        status: error ? "failed" : "success",
        errorMessage: error ? (error as Error).message : undefined,
        metadata: { brand: vars.brand, theme: vars.theme, requested: result?.requested ?? vars.ids.length, updated: result?.updated ?? 0 },
      });
    },
  });
}

export function useProductsByCategory(categoryId: string | undefined) {
  return useQuery({
    queryKey: categoryId ? qk.productsByCategory(categoryId) : ["products", "category", "none"],
    enabled: !!categoryId,
    queryFn: async () => {
      // Prefer the junction table so multi-category products show up under each category
      const { data: links, error: linkErr } = await supabase
        .from("product_categories")
        .select("product_id")
        .eq("category_id", categoryId!);
      if (linkErr) throw linkErr;
      const productIds = Array.from(new Set((links ?? []).map((l: any) => l.product_id as string)));
      if (!productIds.length) return [] as Product[];
      const { data, error } = await supabase
        .from("products")
        .select("*")
        .in("id", productIds)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      return (data as ProductRow[]).map(rowToProduct);
    },
  });
}

/* ============================================================
 * Image uploads (product-images bucket)
 * ============================================================ */

function sanitizeSegment(s: string | undefined | null): string {
  const v = (s || "").toString().toLowerCase().trim().replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return v.slice(0, 64) || "_unsorted";
}

export type ProductImageContext = {
  brand?: string;
  productSlug?: string;
  /**
   * Subfolder. Defaults to "original" for direct uploads. Landing-theme
   * section images are kept out of the gallery folders so they are not mistaken
   * for product photography.
   */
  subfolder?: "original" | "upscaled" | "upscaled-ai" | `landing/${string}`;
};

export async function uploadProductImage(file: File, ctx?: ProductImageContext): Promise<string> {
  const converted = await convertToWebP(file);
  const ext = converted.name.split(".").pop() || "webp";
  const brand = sanitizeSegment(ctx?.brand);
  const slug = sanitizeSegment(ctx?.productSlug);
  const sub = ctx?.subfolder || "original";
  const path = `${brand}/${slug}/${sub}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("product-images")
    .upload(path, converted, { cacheControl: "3600", upsert: false, contentType: converted.type });
  if (error) throw error;
  return supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl;
}

/**
 * Uploads a branding image (logo / favicon / per-brand logo) to the
 * public `brands-images` bucket under a `branding/` folder, and returns
 * the public URL. Used by the Admin Branding page.
 */
export async function uploadBrandingImage(file: File, prefix: string): Promise<string> {
  const converted = await convertToWebP(file);
  const ext = (converted.name.split(".").pop() || "webp").toLowerCase().replace(/[^a-z0-9]/g, "");
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "-");
  const path = `branding/${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext || "png"}`;
  const { error } = await supabase.storage
    .from("brands-images")
    .upload(path, converted, { cacheControl: "3600", upsert: false, contentType: converted.type });
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("row-level security") || msg.includes("unauthorized") || msg.includes("denied") || msg.includes("403")) {
      throw new Error("Upload denied — make sure you are signed in as an admin.");
    }
    throw error;
  }
  return supabase.storage.from("brands-images").getPublicUrl(path).data.publicUrl;
}

/* ============================================================
 * Categories
 * ============================================================ */

export interface Category {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  imageUrl: string;
  bannerUrl: string;
  sortOrder: number;
  isActive: boolean;
  parentId: string | null;
  visiblePages: string[];
  showInCarousel: boolean;
  createdAt: string;
  updatedAt: string;
}

type CategoryRow = {
  id: string; slug: string; name_en: string; name_ar: string;
  image_url: string; banner_url: string;
  sort_order: number; is_active: boolean;
  created_at: string; updated_at: string;
  parent_id: string | null;
  visible_pages: string[];
  show_in_carousel: boolean;
};

const rowToCategory = (r: CategoryRow): Category => ({
  id: r.id,
  slug: r.slug,
  nameEn: r.name_en,
  nameAr: r.name_ar,
  imageUrl: r.image_url,
  bannerUrl: r.banner_url ?? "",
  sortOrder: r.sort_order,
  isActive: r.is_active,
  parentId: r.parent_id ?? null,
  visiblePages: r.visible_pages ?? [],
  showInCarousel: r.show_in_carousel ?? true,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export type CategoryInput = Omit<Category, "id" | "createdAt" | "updatedAt">;

const categoryToRow = (c: Partial<CategoryInput>): Partial<CategoryRow> => {
  const out: any = {};
  if (c.slug !== undefined) out.slug = c.slug;
  if (c.nameEn !== undefined) out.name_en = c.nameEn;
  if (c.nameAr !== undefined) out.name_ar = c.nameAr;
  if (c.imageUrl !== undefined) out.image_url = c.imageUrl;
  if (c.bannerUrl !== undefined) out.banner_url = c.bannerUrl;
  if (c.sortOrder !== undefined) out.sort_order = c.sortOrder;
  if (c.isActive !== undefined) out.is_active = c.isActive;
  if (c.parentId !== undefined) out.parent_id = c.parentId;
  if (c.visiblePages !== undefined) out.visible_pages = c.visiblePages;
  if (c.showInCarousel !== undefined) out.show_in_carousel = c.showInCarousel;
  return out;
};

export function useCategories() {
  return useQuery({
    queryKey: qk.categories,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("categories")
        .select("*")
        .order("sort_order", { ascending: true })
        .order("name_en", { ascending: true });
      if (error) throw error;
      return (data as CategoryRow[]).map(rowToCategory);
    },
  });
}

export function useCategoryBySlug(slug: string | undefined) {
  return useQuery({
    queryKey: slug ? qk.category(slug) : ["categories", "slug", "none"],
    enabled: !!slug,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("categories").select("*").eq("slug", slug!).maybeSingle();
      if (error) throw error;
      return data ? rowToCategory(data as CategoryRow) : null;
    },
  });
}

export function useCreateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CategoryInput) => {
      const { data, error } = await supabase
        .from("categories").insert(categoryToRow(input) as any).select("*").single();
      if (error) throw error;
      return rowToCategory(data as CategoryRow);
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.categories });
      logOperation({ category: "admin", operation: "category_created", status: "success", metadata: { name: vars.nameEn } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "category_created", status: "failed", errorMessage: (err as Error).message, metadata: { name: vars.nameEn } });
    },
  });
}

export function useUpdateCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, patch }: { id: string; patch: Partial<CategoryInput> }) => {
      const { data, error } = await supabase
        .from("categories").update(categoryToRow(patch) as any).eq("id", id).select("*").single();
      if (error) throw error;
      return rowToCategory(data as CategoryRow);
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.categories });
      logOperation({ category: "admin", operation: "category_updated", status: "success", metadata: { id: vars.id, name: vars.patch.nameEn } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "category_updated", status: "failed", errorMessage: (err as Error).message, metadata: { id: vars.id } });
    },
  });
}

export function useDeleteCategory() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("categories").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: qk.categories });
      qc.invalidateQueries({ queryKey: qk.products });
      logOperation({ category: "admin", operation: "category_deleted", status: "success", metadata: { id } });
    },
    onError: (err, id) => {
      logOperation({ category: "admin", operation: "category_deleted", status: "failed", errorMessage: (err as Error).message, metadata: { id } });
    },
  });
}

export function useBulkDeleteCategories() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      const { error } = await supabase.from("categories").delete().in("id", ids);
      if (error) throw error;
    },
    onSuccess: (_, ids) => {
      qc.invalidateQueries({ queryKey: qk.categories });
      qc.invalidateQueries({ queryKey: qk.products });
      logOperation({ category: "admin", operation: "categories_bulk_deleted", status: "success", metadata: { count: ids.length } });
    },
    onError: (err, ids) => {
      logOperation({ category: "admin", operation: "categories_bulk_deleted", status: "failed", errorMessage: (err as Error).message, metadata: { count: ids.length } });
    },
  });
}

export async function uploadCategoryImage(file: File): Promise<string> {
  const converted = await convertToWebP(file);
  const ext = converted.name.split(".").pop() || "webp";
  const path = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("category-images")
    .upload(path, converted, { cacheControl: "3600", upsert: false, contentType: converted.type });
  if (error) throw error;
  return supabase.storage.from("category-images").getPublicUrl(path).data.publicUrl;
}

export async function uploadCategoryBanner(file: File): Promise<string> {
  const converted = await convertToWebP(file);
  const ext = converted.name.split(".").pop() || "webp";
  const path = `banners/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error } = await supabase.storage
    .from("category-images")
    .upload(path, converted, { cacheControl: "3600", upsert: false, contentType: converted.type });
  if (error) throw error;
  return supabase.storage.from("category-images").getPublicUrl(path).data.publicUrl;
}

export const slugify = (s: string) =>
  s.toLowerCase().trim()
    .replace(/[^a-z0-9\s-]/g, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

/* ============================================================
 * Messages
 * ============================================================ */

type MessageRow = {
  id: string; name: string; email: string; phone: string | null;
  brand: string | null; subject: string; message: string;
  read: boolean; created_at: string;
};
const rowToMessage = (r: MessageRow): Message => ({
  id: r.id, name: r.name, email: r.email, phone: r.phone,
  brand: (r.brand as Message["brand"]) ?? null,
  subject: r.subject, message: r.message, read: r.read, createdAt: r.created_at,
});

export function useMessages() {
  return useQuery({
    queryKey: qk.messages,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("messages").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data as MessageRow[]).map(rowToMessage);
    },
  });
}

export function useUnreadMessageCount() {
  return useQuery({
    queryKey: qk.unreadCount,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("messages").select("*", { count: "exact", head: true }).eq("read", false);
      if (error) throw error;
      return count ?? 0;
    },
  });
}

export interface MessageInput {
  name: string; email: string; phone?: string;
  brand?: BrandKey | "curemed"; subject: string; message: string;
}

export function useCreateMessage() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: MessageInput) => {
      const { error } = await supabase.from("messages").insert({
        name: input.name, email: input.email, phone: input.phone ?? null,
        brand: input.brand ?? null, subject: input.subject, message: input.message,
      });
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.messages }); qc.invalidateQueries({ queryKey: qk.unreadCount }); },
  });
}

export function useMarkMessageRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, read }: { id: string; read: boolean }) => {
      const { error } = await supabase.from("messages").update({ read }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.messages }); qc.invalidateQueries({ queryKey: qk.unreadCount }); },
  });
}

export function useDeleteMessages() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      const { error } = await supabase.from("messages").delete().in("id", ids);
      if (error) throw error;
    },
    onSuccess: (_, ids) => {
      qc.invalidateQueries({ queryKey: qk.messages });
      qc.invalidateQueries({ queryKey: qk.unreadCount });
      logOperation({ category: "admin", operation: "messages_deleted", status: "success", metadata: { count: ids.length } });
    },
    onError: (err) => {
      logOperation({ category: "admin", operation: "messages_deleted", status: "failed", errorMessage: (err as Error).message });
    },
  });
}

/* ============================================================
 * Subscribers
 * ============================================================ */

type SubscriberRow = { id: string; email: string; created_at: string };
const rowToSubscriber = (r: SubscriberRow): Subscriber => ({
  id: r.id, email: r.email, createdAt: r.created_at,
});

export function useSubscribers() {
  return useQuery({
    queryKey: qk.subscribers,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("subscribers").select("*").order("created_at", { ascending: false });
      if (error) throw error;
      return (data as SubscriberRow[]).map(rowToSubscriber);
    },
  });
}

export function useSubscribe() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (email: string) => {
      const { error } = await supabase.from("subscribers").insert({ email });
      // Unique-constraint violation = already subscribed; treat as success
      if (error && error.code !== "23505") throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: qk.subscribers }); },
  });
}

export function useDeleteSubscriber() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("subscribers").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: qk.subscribers });
      logOperation({ category: "admin", operation: "subscriber_deleted", status: "success", metadata: { id } });
    },
    onError: (err) => {
      logOperation({ category: "admin", operation: "subscriber_deleted", status: "failed", errorMessage: (err as Error).message });
    },
  });
}

/* ============================================================
 * Tags
 * ============================================================ */

export interface Tag {
  id: string;
  name: string;
  slug: string;
  createdAt: string;
}

type TagRow = { id: string; name: string; slug: string; created_at: string };
const rowToTag = (r: TagRow): Tag => ({ id: r.id, name: r.name, slug: r.slug, createdAt: r.created_at });

export function useTags() {
  return useQuery({
    queryKey: qk.tags,
    queryFn: async () => {
      const { data, error } = await supabase.from("tags").select("*").order("name", { ascending: true });
      if (error) throw error;
      return (data as TagRow[]).map(rowToTag);
    },
  });
}

/**
 * Idempotently inserts every non-empty tag into the master `tags` table.
 * Safe to call from product create/update flows or from a manual "sync" button.
 */
export async function syncProductTags(tags: string[] | undefined | null): Promise<number> {
  const list = (tags ?? [])
    .map((t) => (t ?? "").trim())
    .filter((t) => t.length > 0);
  if (!list.length) return 0;
  const rows = Array.from(
    new Map(list.map((name) => [slugify(name), { name, slug: slugify(name) }])).values(),
  );
  const { error } = await supabase
    .from("tags")
    .upsert(rows, { onConflict: "slug", ignoreDuplicates: true });
  if (error) throw error;
  return rows.length;
}

export function useUpsertTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { name: string }) => {
      const name = input.name.trim();
      if (!name) throw new Error("Empty tag name");
      const slug = slugify(name);
      const { data, error } = await supabase
        .from("tags").upsert({ name, slug }, { onConflict: "slug" }).select("*").single();
      if (error) throw error;
      return rowToTag(data as TagRow);
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.tags });
      logOperation({ category: "admin", operation: "tag_upserted", status: "success", metadata: { name: vars.name } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "tag_upserted", status: "failed", errorMessage: (err as Error).message, metadata: { name: vars.name } });
    },
  });
}

export function useRenameTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, oldName, newName }: { id: string; oldName: string; newName: string }) => {
      const name = newName.trim();
      if (!name) throw new Error("Empty tag name");
      const slug = slugify(name);
      const { error } = await supabase.from("tags").update({ name, slug }).eq("id", id);
      if (error) throw error;
      // Replace in every product's tags array (client-side rewrite)
      const { data: products, error: pErr } = await supabase
        .from("products").select("id, tags").contains("tags", [oldName]);
      if (pErr) throw pErr;
      for (const p of (products ?? []) as { id: string; tags: string[] }[]) {
        const next = (p.tags ?? []).map((t) => (t === oldName ? name : t));
        await supabase.from("products").update({ tags: next }).eq("id", p.id);
      }
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.tags });
      qc.invalidateQueries({ queryKey: qk.products });
      logOperation({ category: "admin", operation: "tag_renamed", status: "success", metadata: { from: vars.oldName, to: vars.newName } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "tag_renamed", status: "failed", errorMessage: (err as Error).message, metadata: { from: vars.oldName, to: vars.newName } });
    },
  });
}

export function useDeleteTag() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, name }: { id: string; name: string }) => {
      const { error } = await supabase.from("tags").delete().eq("id", id);
      if (error) throw error;
      // Strip from products
      const { data: products, error: pErr } = await supabase
        .from("products").select("id, tags").contains("tags", [name]);
      if (pErr) throw pErr;
      for (const p of (products ?? []) as { id: string; tags: string[] }[]) {
        const next = (p.tags ?? []).filter((t) => t !== name);
        await supabase.from("products").update({ tags: next }).eq("id", p.id);
      }
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.tags });
      qc.invalidateQueries({ queryKey: qk.products });
      logOperation({ category: "admin", operation: "tag_deleted", status: "success", metadata: { name: vars.name } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "tag_deleted", status: "failed", errorMessage: (err as Error).message, metadata: { name: vars.name } });
    },
  });
}

/* ============================================================
 * Testimonials
 * ============================================================ */

export interface Testimonial {
  id: string;
  nameEn: string; nameAr: string;
  roleEn: string; roleAr: string;
  quoteEn: string; quoteAr: string;
  gender: "m" | "f";
  location: string;
  sortOrder: number;
  isActive: boolean;
}

type TestimonialRow = {
  id: string; name_en: string; name_ar: string;
  role_en: string; role_ar: string;
  quote_en: string; quote_ar: string;
  gender: string; location: string;
  sort_order: number; is_active: boolean;
};
const rowToTestimonial = (r: TestimonialRow): Testimonial => ({
  id: r.id,
  nameEn: r.name_en, nameAr: r.name_ar,
  roleEn: r.role_en, roleAr: r.role_ar,
  quoteEn: r.quote_en, quoteAr: r.quote_ar,
  gender: (r.gender === "f" ? "f" : "m"),
  location: r.location,
  sortOrder: r.sort_order,
  isActive: r.is_active,
});

export function useTestimonials() {
  return useQuery({
    queryKey: qk.testimonials,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("testimonials").select("*").eq("is_active", true).order("sort_order", { ascending: true });
      if (error) throw error;
      return (data as TestimonialRow[]).map(rowToTestimonial);
    },
  });
}

/* ============================================================
 * Site settings (key/value)
 * ============================================================ */

export function usePriceVisibility() {
  return useQuery({
    queryKey: qk.siteSetting("price_visibility"),
    queryFn: async (): Promise<PriceVisibility> => {
      const { data, error } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", "price_visibility")
        .maybeSingle();
      if (error) throw error;
      return resolvePriceVisibility(data?.value);
    },
    staleTime: 30_000,
  });
}

export function useUpdatePriceVisibility() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (next: PriceVisibility) => {
      const { error } = await supabase
        .from("site_settings")
        .upsert({ key: "price_visibility", value: next as any }, { onConflict: "key" });
      if (error) throw error;
      return next;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.siteSetting("price_visibility") });
    },
  });
}

export function useSiteSetting<T = unknown>(key: string, fallback: T) {
  return useQuery({
    queryKey: qk.siteSetting(key),
    queryFn: async (): Promise<T> => {
      const { data, error } = await supabase
        .from("site_settings")
        .select("value")
        .eq("key", key)
        .maybeSingle();
      if (error) throw error;
      return ((data?.value ?? fallback) as T);
    },
    staleTime: 30_000,
  });
}

export function useUpdateSiteSetting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, value }: { key: string; value: unknown }) => {
      const { error } = await supabase
        .from("site_settings")
        .upsert({ key, value: value as any }, { onConflict: "key" });
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.siteSetting(vars.key) });
      if (vars.key === SHIPPING_POLICY_KEY) {
        // The policy row is cached under its own key: a change to the setting
        // must refresh both shapes.
        qc.invalidateQueries({ queryKey: SHIPPING_POLICY_ROW_QUERY_KEY });
      }
      logOperation({ category: "admin", operation: "setting_updated", status: "success", metadata: { key: vars.key } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "setting_updated", status: "failed", errorMessage: (err as Error).message, metadata: { key: vars.key } });
    },
  });
}

/* ============================================================
 * Branding (logo + favicon) — backed by site_settings
 * ============================================================ */

export const BRANDING_LOGO_KEY = "branding_logo_url";
export const BRANDING_FAVICON_KEY = "branding_favicon_url";
export const BRANDING_LOGO_REMOVE_BG_KEY = "branding_logo_remove_bg";

/** Returns the configured logo URL, or empty string when unset (caller falls back). */
export function useBrandingLogo() {
  return useSiteSetting<string>(BRANDING_LOGO_KEY, "");
}

/** Returns the configured favicon URL, or empty string when unset. */
export function useBrandingFavicon() {
  return useSiteSetting<string>(BRANDING_FAVICON_KEY, "");
}

/** Whether to apply a blend-mode hack to "remove" white background from a non-transparent logo. */
export function useBrandingLogoRemoveBg() {
  return useSiteSetting<boolean>(BRANDING_LOGO_REMOVE_BG_KEY, false);
}

/**
 * Legacy per-brand header logo key. Retained non-destructively so existing
 * stored settings keep validating, but it no longer drives storefront
 * identity: every shared position renders the unified CureMed store logo
 * (see components/site/StoreLogo.tsx). Do not read it for new UI.
 */
export const BRANDING_BRAND_LOGO_KEY = (brand: BrandKey) => `branding_brand_logo_${brand}`;

export function useBrandingBrandLogo(brand: BrandKey | null | undefined) {
  return useSiteSetting<string>(brand ? BRANDING_BRAND_LOGO_KEY(brand) : "branding_brand_logo_none", "");
}

/** Per-brand card logo powering the Partners menu and the legacy /curemed home "Our brands" carousel, with a built-in fallback when empty. */
export const BRANDING_BRAND_CARD_LOGO_KEY = (brand: BrandKey) => `branding_brand_card_logo_${brand}`;

export function useBrandingBrandCardLogo(brand: BrandKey | null | undefined) {
  return useSiteSetting<string>(brand ? BRANDING_BRAND_CARD_LOGO_KEY(brand) : "branding_brand_card_logo_none", "");
}

// Image compression (WebP) settings — admin-controlled.
export const IMAGE_COMPRESSION_ENABLED_KEY = "image_compression_enabled";
export const IMAGE_COMPRESSION_QUALITY_KEY = "image_compression_quality";

export function useImageCompressionEnabled() {
  return useSiteSetting<boolean>(IMAGE_COMPRESSION_ENABLED_KEY, true);
}

export function useImageCompressionQuality() {
  return useSiteSetting<number>(IMAGE_COMPRESSION_QUALITY_KEY, 99);
}

// PICSART upscale engine visibility — admin-controlled. When false, the
// PICSART option is hidden in single + bulk upscale dialogs.
export const PICSART_ENGINE_ENABLED_KEY = "picsart_engine_enabled";
export function usePicsartEngineEnabled() {
  return useSiteSetting<boolean>(PICSART_ENGINE_ENABLED_KEY, true);
}


// Product card hover animation — admin-controlled.
// "swap": fade between first and second image (default).
// "loop": cycle through all images while hovered with `intervalSec` delay.
export const PRODUCT_CARD_HOVER_KEY = "product_card_hover";
export type ProductCardHover = {
  mode: "swap" | "loop";
  intervalSec: number;
};
export const DEFAULT_PRODUCT_CARD_HOVER: ProductCardHover = { mode: "swap", intervalSec: 1 };
export function useProductCardHover() {
  return useSiteSetting<ProductCardHover>(PRODUCT_CARD_HOVER_KEY, DEFAULT_PRODUCT_CARD_HOVER);
}



// Featured product card glass-strip background opacity (0-100). Default 70.
export const FEATURED_GLASS_OPACITY_KEY = "featured_glass_opacity";

export function useFeaturedGlassOpacity() {
  return useSiteSetting<number>(FEATURED_GLASS_OPACITY_KEY, 70);
}

// Loading page gradient progress bar settings.
export interface LoaderBarSettings {
  visible: boolean;     // show or hide the gradient bar
  durationMs: number;   // total time bar takes to fill
  positionX: number;    // 0-100 % of viewport width
  positionY: number;    // 0-100 % of viewport height
  widthPx: number;      // bar width in px
}
export const LOADER_BAR_KEY = "loader_bar";
export const LOADER_BAR_DEFAULTS: LoaderBarSettings = {
  visible: true,
  durationMs: 3200,
  positionX: 50,
  positionY: 50,
  widthPx: 420,
};
export function useLoaderBarSettings() {
  return useSiteSetting<LoaderBarSettings>(LOADER_BAR_KEY, LOADER_BAR_DEFAULTS);
}

// Loading page video URL (splash screen). Stored in site_settings so admin can update.
export const LOADER_VIDEO_KEY = "loader_video_url";
// No hardcoded backend URL fallback — the active value comes from site_settings.loader_video_url
// (set in Admin → Branding → Preloading page video). Empty string means the frontend uses its
// built-in default animation.
export const LOADER_VIDEO_DEFAULT = "";
export function useLoaderVideoUrl() {
  return useSiteSetting<string>(LOADER_VIDEO_KEY, LOADER_VIDEO_DEFAULT);
}

// Whether to show the intro/loading page at "/". When false, "/" redirects
// straight to /curemed.
export const LOADER_PAGE_ENABLED_KEY = "loader_page_enabled";
export function useLoaderPageEnabled() {
  return useSiteSetting<boolean>(LOADER_PAGE_ENABLED_KEY, true);
}

/**
 * Resolved e-commerce availability gates (the "ministry hold" switch).
 *
 * While the setting is still loading the gates resolve to "open", matching the
 * price-visibility hook: the storefront renders its normal self first rather
 * than flashing a closed shop on every page load. The authoritative hold is the
 * RLS policy on `orders`, so an early click cannot actually place an order.
 */
export function useEcommerceGates(): EcommerceGatesState {
  const query = useSiteSetting<unknown>(ECOMMERCE_MODE_KEY, null);
  return {
    ...resolveEcommerceMode(query.data),
    isLoading: query.isLoading,
    // How the setting read is doing, on top of the resolved gates: a read
    // that has not settled yet, and a read that failed. Both are additive,
    // so every existing consumer of the gates keeps working unchanged.
    isPending: query.isPending,
    isError: query.isError,
    error: (query.error as Error | null) ?? null,
    refetch: () => {
      void query.refetch();
    },
  };
}

/**
 * The gates, plus how the setting itself is doing.
 *
 * The buying path closes on a failed read: a hold that cannot be read is
 * treated as a hold, not as "nothing to worry about". The authoritative
 * hold is still the database policy on the orders table.
 */
export interface EcommerceGatesState extends EcommerceGates {
  /** True while the setting is still being read. */
  isLoading: boolean;
  /** True until the read has settled, successfully or not. */
  isPending: boolean;
  /** True when the read failed. */
  isError: boolean;
  /** The read error, when the setting could not be read. */
  error: Error | null;
  /** Reads the setting again. */
  refetch: () => void;
}

/* ============================================================
 * Shipping policy and offer
 * ============================================================ */

/**
 * The raw shipping_policy row.
 *
 * An absent row and a corrupt row are different answers: an absent row means
 * the store has never set one, so the default applies; a row whose value is
 * null or is not a valid policy means the setting is broken, and the offer
 * must be suppressed rather than quietly replaced by the default.
 */
export async function fetchShippingPolicyRow(): Promise<ShippingPolicyResolution> {
  const { data, error } = await supabase
    .from("site_settings")
    .select("value")
    .eq("key", SHIPPING_POLICY_KEY)
    .maybeSingle();
  if (error) {
    return { ok: false, absent: false, policy: null, reason: error.message };
  }
  return resolveShippingPolicyRow((data ?? null) as unknown as { value?: unknown } | null);
}

/**
 * The cache key of the raw shipping_policy row, the way the admin screen
 * reads it. Deliberately distinct from `qk.siteSetting(SHIPPING_POLICY_KEY)`:
 * the two hold different shapes (a ShippingPolicyResolution vs a raw value),
 * so one must never satisfy a read meant for the other.
 */
export const SHIPPING_POLICY_ROW_QUERY_KEY = ["site_settings_row", SHIPPING_POLICY_KEY] as const;

/** The stored policy, read the way the admin screen reads it. */
export function useShippingPolicyRow() {
  return useQuery({
    queryKey: SHIPPING_POLICY_ROW_QUERY_KEY,
    queryFn: fetchShippingPolicyRow,
    staleTime: 30_000,
  });
}

export interface ShippingOffer {
  /** The canonical policy the server is offering right now. */
  shippingPolicy: ShippingPolicy;
  /** The server instant the offer was read at, in UTC. */
  serverTime: string;
}

/**
 * The current offer: the policy and the server clock.
 *
 * The answer is decoded strictly. A payload that is not exactly the policy
 * and a server instant is refused, so a half-read offer never reaches the
 * checkout as a price.
 */
export async function fetchShippingOffer(): Promise<ShippingOffer> {
  const { data, error } = await supabase.rpc("get_shipping_offer", {});
  if (error) throw error;
  if (!isRecord(data)) throw new Error("invalid_shipping_offer");
  const serverTime = data.server_time;
  if (
    typeof serverTime !== "string"
    || !serverTime
    || !Number.isFinite(Date.parse(serverTime))
  ) {
    throw new Error("invalid_shipping_offer");
  }
  return { shippingPolicy: parseShippingPolicy(data.shipping_policy), serverTime };
}

/** Uploads a video to the public `hero-media` bucket under `branding/` and returns the public URL. */
export async function uploadBrandingVideo(file: File, prefix: string): Promise<string> {
  const ext = (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "");
  const safePrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, "-");
  const path = `branding/${safePrefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}.${ext || "mp4"}`;
  const { error } = await supabase.storage
    .from("hero-media")
    .upload(path, file, { cacheControl: "3600", upsert: false, contentType: file.type });
  if (error) {
    const msg = (error.message || "").toLowerCase();
    if (msg.includes("row-level security") || msg.includes("unauthorized") || msg.includes("denied") || msg.includes("403")) {
      throw new Error("Upload denied — make sure you are signed in as an admin.");
    }
    throw error;
  }
  return supabase.storage.from("hero-media").getPublicUrl(path).data.publicUrl;
}

/* ============================================================
 * Product reviews
 * ============================================================ */

export interface ProductReview {
  id: string;
  productId: string;
  reviewerName: string;
  reviewerEmail: string | null;
  rating: number;
  comment: string;
  isApproved: boolean;
  createdAt: string;
}

type ReviewRow = {
  id: string;
  product_id: string;
  reviewer_name: string;
  reviewer_email: string | null;
  rating: number;
  comment: string;
  is_approved: boolean;
  created_at: string;
};

const rowToReview = (r: ReviewRow): ProductReview => ({
  id: r.id,
  productId: r.product_id,
  reviewerName: r.reviewer_name,
  reviewerEmail: r.reviewer_email,
  rating: r.rating,
  comment: r.comment,
  isApproved: r.is_approved,
  createdAt: r.created_at,
});

export function useProductReviews(productId: string | undefined) {
  return useQuery({
    queryKey: productId ? qk.productReviews(productId) : ["product_reviews", "none"],
    enabled: !!productId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("product_reviews")
        .select("id,product_id,reviewer_name,rating,comment,is_approved,created_at")
        .eq("product_id", productId!)
        .eq("is_approved", true)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data as Omit<ReviewRow, "reviewer_email">[]).map((r) => rowToReview({ ...r, reviewer_email: null }));
    },
  });
}

export function useApprovedReviews(productIds?: readonly string[], limit = 50) {
  const ids = productIds && [...new Set(productIds)].sort();
  return useQuery({
    queryKey: ids === undefined && limit === 50 ? qk.approvedReviews : [...qk.approvedReviews, { productIds: ids, limit }],
    enabled: ids === undefined || ids.length > 0,
    queryFn: async () => {
      if (ids?.length === 0) return [];
      const query = supabase
        .from("product_reviews")
        .select("id,product_id,reviewer_name,rating,comment,is_approved,created_at")
        .eq("is_approved", true);
      if (ids) query.in("product_id", ids);
      const { data, error } = await query
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw error;
      return (data as Omit<ReviewRow, "reviewer_email">[]).map((r) => rowToReview({ ...r, reviewer_email: null }));
    },
  });
}


export function useAdminReviews() {
  return useQuery({
    queryKey: qk.adminReviews,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("product_reviews")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data as ReviewRow[]).map(rowToReview);
    },
  });
}

export interface CreateReviewInput {
  productId: string;
  reviewerName: string;
  reviewerEmail?: string;
  rating: number;
  comment: string;
}

export function useCreateReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateReviewInput) => {
      const { error } = await supabase.from("product_reviews").insert({
        product_id: input.productId,
        reviewer_name: input.reviewerName.trim(),
        reviewer_email: input.reviewerEmail?.trim() || null,
        rating: Math.max(1, Math.min(5, Math.round(input.rating))),
        comment: input.comment.trim(),
        is_approved: false,
      });
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.productReviews(vars.productId) });
      qc.invalidateQueries({ queryKey: qk.adminReviews });
    },
  });
}

export function useApproveReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, approve }: { id: string; approve: boolean }) => {
      const { error } = await supabase
        .from("product_reviews")
        .update({ is_approved: approve })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.adminReviews });
      qc.invalidateQueries({ queryKey: qk.approvedReviews });
      qc.invalidateQueries({ queryKey: ["product_reviews"] });
      logOperation({ category: "admin", operation: vars.approve ? "review_approved" : "review_rejected", status: "success", metadata: { reviewId: vars.id } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "review_approved", status: "failed", errorMessage: (err as Error).message, metadata: { reviewId: vars.id } });
    },
  });
}

export function useDeleteReview() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("product_reviews").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: qk.adminReviews });
      qc.invalidateQueries({ queryKey: qk.approvedReviews });
      qc.invalidateQueries({ queryKey: ["product_reviews"] });
      logOperation({ category: "admin", operation: "review_deleted", status: "success", metadata: { reviewId: id } });
    },
    onError: (err, id) => {
      logOperation({ category: "admin", operation: "review_deleted", status: "failed", errorMessage: (err as Error).message, metadata: { reviewId: id } });
    },
  });
}
/* ============================================================
 * Orders
 * ============================================================ */

export type OrderStatus = "new" | "confirmed" | "processing" | "shipped" | "delivered" | "cancelled";
export type PaymentMethod = "pay_by_link" | "cod";
export type PaymentStatus =
  | "pending"
  | "paid"
  | "failed"
  | "refunded"
  | "pending_payment"
  | "payment_failed"
  | "payment_cancelled"
  | "payment_expired"
  | "pending_status_update"
  | "partially_refunded";

export interface OrderItem {
  id: string;
  orderId: string;
  productId: string | null;
  productNameSnapshot: string;
  productImageSnapshot: string;
  brandSnapshot: string;
  quantity: number;
  unitPrice: number;
  lineTotal: number;
}

export interface Order {
  id: string;
  orderNumber: string;
  userId: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  country: string;
  governorate: string;
  city: string;
  area: string;
  block: string;
  street: string;
  building: string;
  addressLine: string;
  notes: string;
  adminNotes: string;
  subtotal: number;
  discountAmount: number;
  total: number;
  /** The delivery fee in KWD. Zero on a legacy order. */
  deliveryFee: number;
  /** The confirmed delivery speed, or null on a legacy order. */
  deliverySpeed: string | null;
  /** The frozen shipping policy snapshot, or null on a legacy order. */
  shippingPolicySnapshot: Record<string, unknown> | null;
  couponCode: string | null;
  paymentMethod: PaymentMethod;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  paymentProvider?: string | null;
  paymentOnlineMethod?: string | null;
  paymentAmount?: number | null;
  paymentCurrency?: string | null;
  myfatoorahInvoiceId?: string | null;
  myfatoorahPaymentId?: string | null;
  myfatoorahPaymentUrl?: string | null;
  myfatoorahTransactionId?: string | null;
  myfatoorahReferenceId?: string | null;
  myfatoorahTrackId?: string | null;
  myfatoorahCardBrand?: string | null;
  myfatoorahCardLast4?: string | null;
  paidAt?: string | null;
  failedAt?: string | null;
  paymentVerifiedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  items?: OrderItem[];
}

const rowToOrder = (r: any, items?: OrderItem[]): Order => ({
  id: r.id,
  orderNumber: r.order_number,
  userId: r.user_id ?? null,
  customerName: r.customer_name,
  customerEmail: r.customer_email,
  customerPhone: r.customer_phone,
  country: r.country ?? "Kuwait",
  governorate: r.governorate ?? "",
  city: r.city ?? "",
  area: r.area ?? "",
  block: r.block ?? "",
  street: r.street ?? "",
  building: r.building ?? "",
  addressLine: r.address_line ?? "",
  notes: r.notes ?? "",
  adminNotes: r.admin_notes ?? "",
  subtotal: Number(r.subtotal ?? 0),
  discountAmount: Number(r.discount_amount ?? 0),
  total: Number(r.total ?? 0),
  deliveryFee: Number(r.delivery_fee ?? 0),
  deliverySpeed: r.delivery_speed ?? null,
  shippingPolicySnapshot: (r.shipping_policy_snapshot ?? null) as Record<string, unknown> | null,
  couponCode: r.coupon_code ?? null,
  paymentMethod: r.payment_method,
  paymentStatus: r.payment_status,
  orderStatus: r.order_status,
  paymentProvider: r.payment_provider ?? null,
  paymentOnlineMethod: r.payment_online_method ?? null,
  paymentAmount: r.payment_amount != null ? Number(r.payment_amount) : null,
  paymentCurrency: r.payment_currency ?? null,
  myfatoorahInvoiceId: r.myfatoorah_invoice_id ?? null,
  myfatoorahPaymentId: r.myfatoorah_payment_id ?? null,
  myfatoorahPaymentUrl: r.myfatoorah_payment_url ?? null,
  myfatoorahTransactionId: r.myfatoorah_transaction_id ?? null,
  myfatoorahReferenceId: r.myfatoorah_reference_id ?? null,
  myfatoorahTrackId: r.myfatoorah_track_id ?? null,
  myfatoorahCardBrand: r.myfatoorah_card_brand ?? null,
  myfatoorahCardLast4: r.myfatoorah_card_last4 ?? null,
  paidAt: r.paid_at ?? null,
  failedAt: r.failed_at ?? null,
  paymentVerifiedAt: r.payment_verified_at ?? null,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
  items,
});

const rowToOrderItem = (r: any): OrderItem => ({
  id: r.id,
  orderId: r.order_id,
  productId: r.product_id ?? null,
  productNameSnapshot: r.product_name_snapshot,
  productImageSnapshot: r.product_image_snapshot ?? "",
  brandSnapshot: r.brand_snapshot ?? "",
  quantity: r.quantity,
  unitPrice: Number(r.unit_price),
  lineTotal: Number(r.line_total),
});

export interface CreateOrderCustomer {
  name: string;
  email: string;
  phone: string;
  country: string;
  governorate: string;
  city: string;
  area: string;
  block: string;
  street: string;
  building: string;
  addressLine: string;
  notes: string;
}

export interface CreateOrderInput {
  /** One key per confirmed checkout request; see src/lib/checkoutSession.ts. */
  checkoutKey: string;
  customer: CreateOrderCustomer;
  /** Products and quantities only. The server prices the order from the catalog. */
  items: Array<{ productId: string; quantity: number }>;
  couponCode?: string | null;
  /** The totals the shopper confirmed, in integer fils. */
  expectedQuote: ExpectedQuote;
  /** The guest payment session token. The server digests it with SHA-256 and stores only the digest. */
  paymentSessionToken?: string | null;
  /** The storefront language at checkout; order WhatsApp messages can follow it. */
  language: "ar" | "en";
}

/**
 * The quote the shopper confirmed. A v1 request carries the three amounts
 * only; a v2 request also carries the delivery offer, and then the server
 * expects all four shipping fields together.
 */
export interface ExpectedQuote {
  subtotalFils: number;
  discountFils: number;
  totalFils: number;
  /** The confirmed delivery speed. */
  deliverySpeed?: "next_day" | "same_day";
  /** The confirmed delivery fee, in fils. */
  deliveryFeeFils?: number;
  /** The confirmed policy the offer came from. */
  shippingPolicy?: ShippingPolicy;
  /** The confirmed area the offer was for. */
  shippingArea?: string;
}

/**
 * The confirmed policy as plain JSON.
 *
 * The wire type is `Json`, and an interface has no index signature, so the
 * canonical fields are copied into a literal. The copy is exact: the server
 * re-reads the policy and refuses anything it would not have accepted.
 */
function shippingPolicyToJson(policy: ShippingPolicy): Json {
  return {
    mode: policy.mode,
    freeThresholdKwd: policy.freeThresholdKwd,
    sameDayEnabled: policy.sameDayEnabled,
    sameDayCutoffTime: policy.sameDayCutoffTime,
    sameDayDays: [...policy.sameDayDays],
  };
}

export type CreateOrderStatus = "created" | "reused" | "quote_changed" | "previous_order_open";

export interface CreateOrderResult {
  /**
   * - `created`: a new order.
   * - `reused`: the unpaid order for this exact request is used again.
   * - `quote_changed`: nothing was ordered; `reason` says why the totals moved.
   * - `previous_order_open`: this cart was already ordered and paid or is being verified.
   */
  status: CreateOrderStatus;
  orderId?: string;
  orderNumber?: string;
  paymentStatus?: PaymentStatus;
  /** Totals in integer fils: the order's, or the ones to confirm for `quote_changed`. */
  subtotalFils: number;
  discountFils: number;
  totalFils: number;
  reason?: "price_changed" | "coupon_changed" | "shipping_changed";
  /** Current catalog unit prices in fils (`quote_changed` only). */
  items?: Array<{ productId: string; unitPriceFils: number }>;
  /** The delivery speed the server is offering (v2 answers only). */
  deliverySpeed?: "next_day" | "same_day";
  /** The delivery fee the server is offering, in fils (v2 answers only). */
  deliveryFeeFils?: number;
  /** The canonical area the offer is for (v2 answers only). */
  shippingArea?: string;
  /** The current policy (v2 answers only). */
  shippingPolicy?: ShippingPolicy;
  /** True when the coupon was rejected and the discount is now zero. */
  couponInvalid?: boolean;
  /** The server instant the answer was produced at, in UTC. */
  serverTime?: string;
}

/** The server refused the order. `code` is its stable reason, e.g. `checkout_key_conflict`. */
export class CheckoutOrderError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.name = "CheckoutOrderError";
    this.code = code;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordFils(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * A fils amount the server actually sent: a finite, non-negative integer.
 * Anything else — a decimal, a negative value, or an absent field — has no
 * value here at all, so a caller never mistakes a gap for a zero.
 */
function recordStrictFils(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0
    ? value
    : undefined;
}

function recordText(value: unknown): string | undefined {
  return typeof value === "string" && value ? value : undefined;
}

function toCreateOrderResult(row: unknown): CreateOrderResult {
  const r = isRecord(row) ? row : {};
  const reason =
    r.reason === "price_changed" || r.reason === "coupon_changed" || r.reason === "shipping_changed"
      ? r.reason
      : undefined;
  const items = Array.isArray(r.items) ? r.items : [];
  const status = r.status;
  let shippingPolicy: ShippingPolicy | undefined;
  try {
    shippingPolicy = parseShippingPolicy(r.shipping_policy);
  } catch {
    shippingPolicy = undefined;
  }
  const orderId = recordText(r.order_id);
  // A stored order is its amounts: a `created` or `reused` reply that misses
  // the order id or any of the three fils amounts, or that carries a
  // non-integer, negative or non-finite one, is refused outright instead of
  // being paid for with a silent zero in the gap. An unknown speed is
  // refused the same way.
  if (status === "created" || status === "reused") {
    if (
      !orderId
      || recordStrictFils(r.subtotal_millis) === undefined
      || recordStrictFils(r.discount_millis) === undefined
      || recordStrictFils(r.total_millis) === undefined
    ) {
      throw new CheckoutOrderError("invalid_order_response");
    }
    if (
      r.delivery_speed !== undefined
      && r.delivery_speed !== null
      && r.delivery_speed !== "next_day"
      && r.delivery_speed !== "same_day"
    ) {
      throw new CheckoutOrderError("invalid_order_response");
    }
  }
  return {
    status: status === "created" || status === "reused" || status === "quote_changed" || status === "previous_order_open"
      ? status
      : "quote_changed",
    orderId,
    orderNumber: recordText(r.order_number),
    paymentStatus: recordText(r.payment_status) as PaymentStatus | undefined,
    subtotalFils: recordFils(r.subtotal_millis),
    discountFils: recordFils(r.discount_millis),
    totalFils: recordFils(r.total_millis),
    reason,
    items: status === "quote_changed"
      ? items.filter(isRecord).map((i) => ({
        productId: String(i.product_id ?? ""),
        unitPriceFils: recordFils(i.unit_price_millis),
      }))
      : undefined,
    deliverySpeed: r.delivery_speed === "same_day" ? "same_day" : r.delivery_speed === "next_day" ? "next_day" : undefined,
    deliveryFeeFils: recordStrictFils(r.delivery_fee_millis),
    shippingArea: recordText(r.shipping_area),
    shippingPolicy,
    couponInvalid: typeof r.coupon_invalid === "boolean" ? r.coupon_invalid : undefined,
    serverTime: recordText(r.server_time),
  };
}

/**
 * Places an order with one server call (`create_checkout_order`). The server
 * prices the order, quotes the coupon, and inserts the order, its items and
 * the checkout session in one transaction, so no order is ever half-written
 * and no client price or discount is trusted.
 */
export function useCreateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateOrderInput): Promise<CreateOrderResult> => {
      const c = input.customer;
      // The confirmed quote. The shipping fields travel together: the server
      // expects either the three amounts of a v1 request or the complete v2
      // shape, and a request that mixes the two is refused.
      const expectedQuote: Json = {
        subtotal_millis: input.expectedQuote.subtotalFils,
        discount_millis: input.expectedQuote.discountFils,
        total_millis: input.expectedQuote.totalFils,
        ...(input.expectedQuote.deliverySpeed &&
        input.expectedQuote.shippingPolicy &&
        input.expectedQuote.shippingArea !== undefined
          ? {
            delivery_speed: input.expectedQuote.deliverySpeed,
            delivery_fee_millis: input.expectedQuote.deliveryFeeFils ?? 0,
            shipping_policy: shippingPolicyToJson(input.expectedQuote.shippingPolicy),
            shipping_area: input.expectedQuote.shippingArea,
          }
          : {}),
      };
      const { data, error } = await supabase.rpc("create_checkout_order", {
        p_checkout_key: input.checkoutKey,
        p_customer: {
          name: c.name,
          email: c.email,
          phone: c.phone,
          country: c.country,
          governorate: c.governorate,
          city: c.city,
          area: c.area,
          block: c.block,
          street: c.street,
          building: c.building,
          address_line: c.addressLine,
          notes: c.notes,
        },
        p_items: input.items.map((i) => ({ product_id: i.productId, quantity: i.quantity })),
        p_coupon_code: input.couponCode ?? null,
        p_expected_quote: expectedQuote,
        p_payment_session_token: input.paymentSessionToken ?? null,
        p_language: input.language,
      });
      if (error) {
        // The server's own refusals are stable snake_case codes.
        const message = (error.message ?? "").trim();
        throw new CheckoutOrderError(/^[a-z_]+$/.test(message) ? message : "checkout_unavailable");
      }
      return toCreateOrderResult(data);
    },
    onSuccess: (result, vars) => {
      qc.invalidateQueries({ queryKey: qk.orders });
      logOperation({
        category: "order",
        operation: result.status === "quote_changed" ? "checkout_quote_changed" : "order_created",
        status: result.status === "quote_changed" ? "info" : "success",
        metadata: {
          checkout_status: result.status,
          reason: result.reason,
          order_number: result.orderNumber,
          total: result.totalFils / 1000,
          payment_method: "pay_by_link",
          items_count: vars.items.length,
        },
      });
    },
    onError: (err, vars) => {
      logOperation({
        category: "order",
        operation: "order_created",
        status: "failed",
        errorMessage: (err as Error).message,
        metadata: { payment_method: "pay_by_link", items_count: vars.items.length },
      });
    },
  });
}

export interface CheckoutConfirmationItem {
  productId: string | null;
  name: string;
  image: string;
  brand: string;
  quantity: number;
  unitPriceFils: number;
  lineTotalFils: number;
}

/** What the confirmation page shows. Carries no address and no token. */
export interface CheckoutConfirmation {
  orderId: string;
  orderNumber: string;
  paymentStatus: PaymentStatus;
  orderStatus: OrderStatus;
  paymentMethod: "cod" | "online";
  paymentOnlineMethod: string | null;
  currency: string;
  subtotalFils: number;
  discountFils: number;
  totalFils: number;
  couponCode: string | null;
  language: "ar" | "en";
  createdAt: string;
  paidAt: string | null;
  /** The confirmed delivery speed, or null on a legacy order. */
  deliverySpeed: "next_day" | "same_day" | null;
  /** The confirmed delivery fee, in fils. */
  deliveryFeeFils: number;
  /** True when the destination is one of the distant Kuwait areas. */
  shippingFar: boolean;
  items: CheckoutConfirmationItem[];
}

/**
 * The confirmation read, fail closed. A payload that misses any required
 * field, carries a wrong type, or does not add up — the discount over the
 * subtotal, the speed against a non-zero fee, one bad item line — is no
 * confirmation at all and answers null: a caller never renders a half-read
 * order or pays for a silent zero. Only a complete, internally consistent
 * payload becomes a `CheckoutConfirmation`.
 */
function toCheckoutConfirmation(row: unknown): CheckoutConfirmation | null {
  if (!isRecord(row)) return null;
  const orderId = recordText(row.order_id);
  const orderNumber = recordText(row.order_number);
  const paymentStatus = recordText(row.payment_status);
  const orderStatus = recordText(row.order_status);
  const currency = recordText(row.currency);
  if (!orderId || !orderNumber || !paymentStatus || !orderStatus || !currency) return null;
  if (row.payment_method !== "cod" && row.payment_method !== "online") return null;
  const subtotalFils = recordStrictFils(row.subtotal_millis);
  const discountFils = recordStrictFils(row.discount_millis);
  const totalFils = recordStrictFils(row.total_millis);
  const deliveryFeeFils = recordStrictFils(row.delivery_fee_millis);
  if (
    subtotalFils === undefined || discountFils === undefined
    || totalFils === undefined || deliveryFeeFils === undefined
  ) {
    return null;
  }
  if (discountFils > subtotalFils) return null;
  if (subtotalFils - discountFils + deliveryFeeFils !== totalFils) return null;
  if (
    row.delivery_speed !== null && row.delivery_speed !== undefined
    && row.delivery_speed !== "next_day" && row.delivery_speed !== "same_day"
  ) {
    return null;
  }
  const deliverySpeed =
    row.delivery_speed === "same_day" ? "same_day" : row.delivery_speed === "next_day" ? "next_day" : null;
  // A legacy order (no speed) was never priced for delivery: a fee beside a
  // null speed is corrupt state, not a chargeable order.
  if (deliverySpeed === null && deliveryFeeFils !== 0) return null;
  if (row.shipping_far !== undefined && typeof row.shipping_far !== "boolean") return null;
  if (!Array.isArray(row.items)) return null;
  const items: CheckoutConfirmationItem[] = [];
  for (const entry of row.items) {
    if (!isRecord(entry)) return null;
    const quantity = recordStrictFils(entry.quantity);
    const unitPriceFils = recordStrictFils(entry.unit_price_millis);
    const lineTotalFils = recordStrictFils(entry.line_total_millis);
    if (quantity === undefined || quantity <= 0) return null;
    if (unitPriceFils === undefined || lineTotalFils === undefined) return null;
    if (typeof entry.name !== "string" || typeof entry.brand !== "string") return null;
    items.push({
      productId: recordText(entry.product_id) ?? null,
      name: entry.name,
      image: String(entry.image ?? ""),
      brand: entry.brand,
      quantity,
      unitPriceFils,
      lineTotalFils,
    });
  }
  return {
    orderId,
    orderNumber,
    paymentStatus: paymentStatus as PaymentStatus,
    orderStatus: orderStatus as OrderStatus,
    paymentMethod: row.payment_method,
    paymentOnlineMethod: recordText(row.payment_online_method) ?? null,
    currency,
    subtotalFils,
    discountFils,
    totalFils,
    couponCode: recordText(row.coupon_code) ?? null,
    language: row.language === "ar" ? "ar" : "en",
    createdAt: String(row.created_at ?? ""),
    paidAt: recordText(row.paid_at) ?? null,
    deliverySpeed,
    deliveryFeeFils,
    shippingFar: row.shipping_far === true,
    items,
  };
}

/**
 * Reads an order for its confirmation page: the registered owner, an admin, or
 * a guest presenting the order's payment session token. Returns null when the
 * order does not exist or the caller may not see it.
 */
export async function fetchCheckoutConfirmation(
  orderId: string,
  paymentSessionToken?: string | null,
): Promise<CheckoutConfirmation | null> {
  const { data, error } = await supabase.rpc("get_checkout_confirmation", {
    p_order_id: orderId,
    p_payment_session_token: paymentSessionToken ?? null,
  });
  if (error) throw error;
  return toCheckoutConfirmation(data);
}

export function useCheckoutConfirmation(orderId: string | undefined, paymentSessionToken?: string | null) {
  return useQuery({
    queryKey: orderId ? qk.checkoutConfirmation(orderId) : ["checkout-confirmation", "none"],
    enabled: !!orderId,
    queryFn: () => fetchCheckoutConfirmation(orderId!, paymentSessionToken),
  });
}

export function useOrders() {
  return useQuery({
    queryKey: qk.orders,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => rowToOrder(r));
    },
  });
}

export function useOrder(id: string | undefined) {
  return useQuery({
    queryKey: id ? qk.order(id) : ["orders", "none"],
    enabled: !!id,
    queryFn: async () => {
      const [{ data: orderData, error: oErr }, { data: itemsData, error: iErr }] = await Promise.all([
        supabase.from("orders").select("*").eq("id", id!).maybeSingle(),
        supabase.from("order_items").select("*").eq("order_id", id!).order("created_at", { ascending: true }),
      ]);
      if (oErr) throw oErr;
      if (iErr) throw iErr;
      if (!orderData) return null;
      return rowToOrder(orderData, (itemsData ?? []).map(rowToOrderItem));
    },
  });
}

export function useUpdateOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: Partial<{
        orderStatus: OrderStatus;
        paymentStatus: PaymentStatus;
        adminNotes: string;
      }>;
    }) => {
      const row: any = {};
      if (patch.orderStatus !== undefined) row.order_status = patch.orderStatus;
      if (patch.paymentStatus !== undefined) row.payment_status = patch.paymentStatus;
      if (patch.adminNotes !== undefined) row.admin_notes = patch.adminNotes;
      const { error } = await supabase.from("orders").update(row).eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.orders });
      qc.invalidateQueries({ queryKey: qk.order(vars.id) });
      logOperation({ category: "admin", operation: "order_updated", status: "success", metadata: { id: vars.id, patch: vars.patch } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "order_updated", status: "failed", errorMessage: (err as Error).message, metadata: { id: vars.id } });
    },
  });
}

export function useDeleteOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      // The database cascades items atomically; a refused parent delete must keep them.
      const { error } = await supabase.from("orders").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.orders });
    },
  });
}

/* ============================================================
 * Profile
 * ============================================================ */

export interface Profile {
  id: string;
  fullName: string;
  phone: string;
  avatarUrl: string;
  country: string;
  governorate: string;
  city: string;
  area: string;
  block: string;
  street: string;
  building: string;
  addressLine: string;
  notes: string;
  isBlocked: boolean;
  createdAt: string;
  updatedAt: string;
}

const rowToProfile = (r: any): Profile => ({
  id: r.id,
  fullName: r.full_name ?? "",
  phone: r.phone ?? "",
  avatarUrl: r.avatar_url ?? "",
  country: r.country ?? "Kuwait",
  governorate: r.governorate ?? "",
  city: r.city ?? "",
  area: r.area ?? "",
  block: r.block ?? "",
  street: r.street ?? "",
  building: r.building ?? "",
  addressLine: r.address_line ?? "",
  notes: r.notes ?? "",
  isBlocked: !!r.is_blocked,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function useProfile(userId: string | undefined) {
  return useQuery({
    queryKey: userId ? qk.profile(userId) : ["profile", "none"],
    enabled: !!userId,
    queryFn: async (): Promise<Profile | null> => {
      const { data, error } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", userId!)
        .maybeSingle();
      if (error) throw error;
      return data ? rowToProfile(data) : null;
    },
  });
}

export function useUpdateProfile() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: Partial<Omit<Profile, "id" | "createdAt" | "updatedAt" | "isBlocked">>;
    }) => {
      const row: any = {};
      if (patch.fullName !== undefined) row.full_name = patch.fullName;
      if (patch.phone !== undefined) row.phone = patch.phone;
      if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl;
      if (patch.country !== undefined) row.country = patch.country;
      if (patch.governorate !== undefined) row.governorate = patch.governorate;
      if (patch.city !== undefined) row.city = patch.city;
      if (patch.area !== undefined) row.area = patch.area;
      if (patch.block !== undefined) row.block = patch.block;
      if (patch.street !== undefined) row.street = patch.street;
      if (patch.building !== undefined) row.building = patch.building;
      if (patch.addressLine !== undefined) row.address_line = patch.addressLine;
      if (patch.notes !== undefined) row.notes = patch.notes;
      // Upsert so first-time profile creation works (e.g. existing users from before trigger).
      const { error } = await supabase
        .from("profiles")
        .upsert({ id, ...row }, { onConflict: "id" });
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.profile(vars.id) });
      qc.invalidateQueries({ queryKey: qk.adminUsers });
    },
  });
}

/* ============================================================
 * My orders (signed-in user)
 * ============================================================ */

export function useMyOrders(userId: string | undefined) {
  return useQuery({
    queryKey: userId ? qk.myOrders(userId) : ["orders", "mine", "none"],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("orders")
        .select("*")
        .eq("user_id", userId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map((r) => rowToOrder(r));
    },
  });
}

/* ============================================================
 * Notifications
 * ============================================================ */

export type NotificationType = "order" | "system" | "message";

export interface UserNotification {
  id: string;
  userId: string;
  title: string;
  body: string;
  type: NotificationType;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

const rowToNotification = (r: any): UserNotification => ({
  id: r.id,
  userId: r.user_id,
  title: r.title,
  body: r.body ?? "",
  type: r.type,
  link: r.link ?? null,
  isRead: !!r.is_read,
  createdAt: r.created_at,
});

export function useMyNotifications(userId: string | undefined) {
  return useQuery({
    queryKey: userId ? qk.myNotifications(userId) : ["notifications", "mine", "none"],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("notifications")
        .select("*")
        .eq("user_id", userId!)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []).map(rowToNotification);
    },
  });
}

export function useMyUnreadNotificationCount(userId: string | undefined) {
  return useQuery({
    queryKey: userId ? qk.notificationsUnread(userId) : ["notifications", "unread", "none"],
    enabled: !!userId,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId!)
        .eq("is_read", false);
      if (error) throw error;
      return count ?? 0;
    },
  });
}

export function useMarkNotificationRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, userId }: { id: string; userId: string }) => {
      const { error } = await supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("id", id);
      if (error) throw error;
      return userId;
    },
    onSuccess: (userId) => {
      qc.invalidateQueries({ queryKey: qk.myNotifications(userId) });
      qc.invalidateQueries({ queryKey: qk.notificationsUnread(userId) });
    },
  });
}

export function useMarkAllNotificationsRead() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (userId: string) => {
      const { error } = await supabase
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", userId)
        .eq("is_read", false);
      if (error) throw error;
      return userId;
    },
    onSuccess: (userId) => {
      qc.invalidateQueries({ queryKey: qk.myNotifications(userId) });
      qc.invalidateQueries({ queryKey: qk.notificationsUnread(userId) });
    },
  });
}

export interface CreateNotificationInput {
  userId: string;
  title: string;
  body?: string;
  type?: NotificationType;
  link?: string | null;
}

export function useCreateNotification() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: CreateNotificationInput) => {
      const { error } = await supabase.from("notifications").insert({
        user_id: input.userId,
        title: input.title,
        body: input.body ?? "",
        type: input.type ?? "system",
        link: input.link ?? null,
      });
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.myNotifications(vars.userId) });
      qc.invalidateQueries({ queryKey: qk.notificationsUnread(vars.userId) });
      logOperation({ category: "admin", operation: "notification_created", status: "success", metadata: { title: vars.title, type: vars.type, userId: vars.userId } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "notification_created", status: "failed", errorMessage: (err as Error).message, metadata: { title: vars.title } });
    },
  });
}

/* ============================================================
 * Notification Templates (admin)
 * ============================================================ */

export interface NotificationTemplate {
  id: string;
  key: string;
  subject: string;
  body: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

const rowToTemplate = (r: any): NotificationTemplate => ({
  id: r.id,
  key: r.key,
  subject: r.subject,
  body: r.body,
  isActive: !!r.is_active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function useNotificationTemplates() {
  return useQuery({
    queryKey: qk.notificationTemplates,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_notification_templates")
        .select("*")
        .order("key", { ascending: true });
      if (error) throw error;
      return (data ?? []).map(rowToTemplate);
    },
  });
}

export function useUpsertNotificationTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: { id?: string; key: string; subject: string; body: string; isActive: boolean }) => {
      const row: any = { key: t.key, subject: t.subject, body: t.body, is_active: t.isActive };
      if (t.id) {
        const { error } = await supabase
          .from("user_notification_templates")
          .update(row)
          .eq("id", t.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("user_notification_templates")
          .insert(row);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.notificationTemplates });
    },
  });
}

export function useDeleteNotificationTemplate() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("user_notification_templates")
        .delete()
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: qk.notificationTemplates });
    },
  });
}

/* ============================================================
 * Coupons
 * ============================================================ */

export type CouponType = "percent" | "fixed";

export interface Coupon {
  id: string;
  code: string;
  description: string;
  discountType: CouponType;
  discountValue: number;
  minOrderAmount: number;
  maxUses: number | null;
  usedCount: number;
  expiresAt: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

const rowToCoupon = (r: any): Coupon => ({
  id: r.id,
  code: r.code,
  description: r.description ?? "",
  discountType: r.discount_type,
  discountValue: Number(r.discount_value),
  minOrderAmount: Number(r.min_order_amount ?? 0),
  maxUses: r.max_uses ?? null,
  usedCount: r.used_count ?? 0,
  expiresAt: r.expires_at ?? null,
  isActive: !!r.is_active,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

export function useCoupons() {
  return useQuery({
    queryKey: qk.coupons,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("coupons")
        .select("*")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []).map(rowToCoupon);
    },
  });
}

export interface CouponInput {
  id?: string;
  code: string;
  description?: string;
  discountType: CouponType;
  discountValue: number;
  minOrderAmount?: number;
  maxUses?: number | null;
  expiresAt?: string | null;
  isActive?: boolean;
}

export function useUpsertCoupon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (c: CouponInput) => {
      const row: any = {
        code: c.code.trim().toUpperCase(),
        description: c.description ?? "",
        discount_type: c.discountType,
        discount_value: c.discountValue,
        min_order_amount: c.minOrderAmount ?? 0,
        max_uses: c.maxUses ?? null,
        expires_at: c.expiresAt ?? null,
        is_active: c.isActive ?? true,
      };
      if (c.id) {
        const { error } = await supabase.from("coupons").update(row).eq("id", c.id);
        if (error) throw error;
      } else {
        const { error } = await supabase.from("coupons").insert(row);
        if (error) throw error;
      }
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.coupons });
      logOperation({ category: "admin", operation: vars.id ? "coupon_updated" : "coupon_created", status: "success", metadata: { code: vars.code, type: vars.discountType } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "coupon_upserted", status: "failed", errorMessage: (err as Error).message, metadata: { code: vars.code } });
    },
  });
}

export function useDeleteCoupon() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("coupons").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: qk.coupons });
      logOperation({ category: "admin", operation: "coupon_deleted", status: "success", metadata: { id } });
    },
    onError: (err) => {
      logOperation({ category: "admin", operation: "coupon_deleted", status: "failed", errorMessage: (err as Error).message });
    },
  });
}

export async function validateCoupon(code: string, subtotal: number): Promise<{ ok: true; coupon: Coupon; discount: number } | { ok: false; reason: string }> {
  const { data, error } = await supabase.rpc("validate_coupon", {
    _code: code,
    _subtotal: subtotal,
  });
  if (error) return { ok: false, reason: error.message };
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return { ok: false, reason: "Invalid coupon code" };
  if (!row.ok) return { ok: false, reason: row.reason ?? "Invalid coupon code" };
  const coupon: Coupon = {
    id: row.coupon_id,
    code: code.trim().toUpperCase(),
    description: "",
    discountType: row.discount_type as Coupon["discountType"],
    discountValue: Number(row.discount_value),
    minOrderAmount: Number(row.min_order_amount ?? 0),
    maxUses: null,
    usedCount: 0,
    expiresAt: null,
    isActive: true,
    createdAt: "",
    updatedAt: "",
  };
  return { ok: true, coupon, discount: Number(row.discount) };
}


/* ============================================================
 * Admin: Users
 * ============================================================ */

export interface AdminUserRow {
  profile: Profile;
  isAdmin: boolean;
  orderCount: number;
}

export function useAdminUsers() {
  return useQuery({
    queryKey: qk.adminUsers,
    queryFn: async (): Promise<AdminUserRow[]> => {
      const [{ data: profiles, error: pErr }, { data: roles, error: rErr }, { data: orderCounts, error: oErr }] = await Promise.all([
        supabase.from("profiles").select("*").order("created_at", { ascending: false }),
        supabase.from("user_roles").select("user_id, role"),
        supabase.from("orders").select("user_id"),
      ]);
      if (pErr) throw pErr;
      if (rErr) throw rErr;
      if (oErr) throw oErr;
      const adminSet = new Set((roles ?? []).filter((r: any) => r.role === "admin").map((r: any) => r.user_id));
      const orderMap = new Map<string, number>();
      for (const o of (orderCounts ?? []) as { user_id: string | null }[]) {
        if (!o.user_id) continue;
        orderMap.set(o.user_id, (orderMap.get(o.user_id) ?? 0) + 1);
      }
      return (profiles ?? []).map((p: any) => ({
        profile: rowToProfile(p),
        isAdmin: adminSet.has(p.id),
        orderCount: orderMap.get(p.id) ?? 0,
      }));
    },
  });
}

export function useToggleAdminRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, makeAdmin }: { userId: string; makeAdmin: boolean }) => {
      if (makeAdmin) {
        const { error } = await supabase
          .from("user_roles")
          .insert({ user_id: userId, role: "admin" });
        if (error && !`${error.message}`.toLowerCase().includes("duplicate")) throw error;
      } else {
        const { error } = await supabase
          .from("user_roles")
          .delete()
          .eq("user_id", userId)
          .eq("role", "admin");
        if (error) throw error;
      }
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.adminUsers });
      logOperation({ category: "admin", operation: "user_role_changed", status: "success", metadata: { userId: vars.userId, makeAdmin: vars.makeAdmin } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "user_role_changed", status: "failed", errorMessage: (err as Error).message, metadata: { userId: vars.userId } });
    },
  });
}

export function useToggleUserBlock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ userId, blocked }: { userId: string; blocked: boolean }) => {
      const { error } = await supabase
        .from("profiles")
        .update({ is_blocked: blocked })
        .eq("id", userId);
      if (error) throw error;
    },
    onSuccess: (_, vars) => {
      qc.invalidateQueries({ queryKey: qk.adminUsers });
      logOperation({ category: "admin", operation: vars.blocked ? "user_blocked" : "user_unblocked", status: "success", metadata: { userId: vars.userId } });
    },
    onError: (err, vars) => {
      logOperation({ category: "admin", operation: "user_blocked", status: "failed", errorMessage: (err as Error).message, metadata: { userId: vars.userId } });
    },
  });
}

/* ============================================================
 * App Logs (admin observability)
 * ============================================================ */

export interface AppLog {
  id: string;
  createdAt: string;
  category: string;
  operation: string;
  status: string;
  userId: string | null;
  userEmail: string | null;
  metadata: Record<string, unknown>;
  errorMessage: string | null;
  durationMs: number | null;
}

export function useAppLogs(dateFrom?: string, dateTo?: string) {
  return useQuery({
    queryKey: qk.appLogs(dateFrom, dateTo),
    queryFn: async (): Promise<AppLog[]> => {
      let q = supabase
        .from("app_logs")
        .select("*")
        .order("created_at", { ascending: false })
        .limit(1000);
      if (dateFrom) q = q.gte("created_at", dateFrom);
      if (dateTo) q = q.lte("created_at", dateTo + "T23:59:59");
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []).map((r: any) => ({
        id: r.id,
        createdAt: r.created_at,
        category: r.category,
        operation: r.operation,
        status: r.status,
        userId: r.user_id ?? null,
        userEmail: r.user_email ?? null,
        metadata: r.metadata ?? {},
        errorMessage: r.error_message ?? null,
        durationMs: r.duration_ms ?? null,
      }));
    },
  });
}

export function useBulkDeleteAppLogs() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (ids: string[]) => {
      if (!ids.length) return;
      const CHUNK = 100;
      for (let i = 0; i < ids.length; i += CHUNK) {
        const slice = ids.slice(i, i + CHUNK);
        const { error } = await supabase.from("app_logs").delete().in("id", slice);
        if (error) throw error;
      }
    },
    onSuccess: (_, ids) => {
      qc.invalidateQueries({ queryKey: ["app_logs"] });
      logOperation({
        category: "admin",
        operation: "app_logs_bulk_deleted",
        status: "success",
        metadata: { count: ids.length },
      });
    },
    onError: (err, ids) => {
      logOperation({
        category: "admin",
        operation: "app_logs_bulk_deleted",
        status: "failed",
        errorMessage: (err as Error).message,
        metadata: { count: ids.length },
      });
    },
  });
}
