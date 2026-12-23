import { useAdminText } from "@/lib/adminText";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Plus, Package, Search, Star, Trash2, Pencil, Loader2, ExternalLink, ChevronDown, Check, ArrowUp, ArrowDown, ArrowUpDown, X } from "lucide-react";
import { AdminPageHeader } from "@/components/admin/AdminPageHeader";
import { AdminResultsPagination } from "@/components/admin/AdminResultsPagination";
import { OfferBadge } from "@/components/site/OfferBadge";
import { useAdminResultsPage } from "@/hooks/useAdminResultsPage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useProducts, useDeleteProduct, useBulkDeleteProducts, useUpdateProduct, useBulkUpdateLandingTheme, useCategories, type Category, type Product, type ProductInput, type BrandKey } from "@/lib/db";
import { BRAND_LIST, BRANDS } from "@/lib/brands";
import {
  DEFAULT_LANDING_THEME_OPTION,
  NO_LANDING_THEME,
  findLandingTheme,
  findProductLandingTheme,
  isLandingThemeAllowedForBrand,
  landingThemeLabel,
  landingThemeOptionsForBrand,
  normalizeLandingThemeForBrand,
} from "@/lib/landingThemes";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import "./admin-results.css";

type SortKey = "name" | "brand" | "category" | "price" | "originalPrice" | "stock" | "featured";
type SortDir = "asc" | "desc";
type FeaturedFilter = "all" | "yes" | "no";
type StockFilter = "all" | "in_stock" | "low_stock" | "out_of_stock";

const STOCK_ORDER: Record<string, number> = { in_stock: 0, low_stock: 1, out_of_stock: 2 };
const SORT_COLUMNS = [
  { key: "name", label: "Product", width: "w-[18rem]" },
  { key: "brand", label: "Brand", width: "w-32" },
  { key: "category", label: "Category", width: "w-36" },
  { key: "price", label: "Price", width: "w-[6.5rem]" },
  { key: "originalPrice", label: "Original price", width: "w-[8rem]" },
  { key: "stock", label: "Stock", width: "w-24" },
  { key: "featured", label: "Featured", width: "w-20" },
] satisfies { key: SortKey; label: string; width?: string }[];
const SORT_OPTIONS = SORT_COLUMNS.flatMap(({ key, label }) => ([
  { key, dir: "asc" as const, value: `${key}:asc`, label: `${label} (ascending)` },
  { key, dir: "desc" as const, value: `${key}:desc`, label: `${label} (descending)` },
]));

/* Search, filters and sort survive leaving the table (editing a product, switching admin pages, reloading). */
const FILTERS_KEY = "admin.products.filters";

interface StoredFilters {
  q: string;
  brand: string;
  cats: string[];
  priceMin: string;
  priceMax: string;
  featured: FeaturedFilter;
  stock: StockFilter;
  sort: { key: SortKey; dir: SortDir } | null;
}

function readStoredFilters(): Partial<StoredFilters> {
  try {
    const raw = localStorage.getItem(FILTERS_KEY);
    return raw ? (JSON.parse(raw) as Partial<StoredFilters>) : {};
  } catch {
    return {};
  }
}

export default function AdminProducts() {
  const tr = useAdminText();
  const { dir, lang } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [stored] = useState(readStoredFilters);
  const [q, setQ] = useState(stored.q ?? "");
  const { data: allProducts = [] } = useProducts();
  const { data: categories = [] } = useCategories();
  const del = useDeleteProduct();
  const bulkDel = useBulkDeleteProducts();
  const bulkStyle = useBulkUpdateLandingTheme();
  const updateProduct = useUpdateProduct();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const brandFilter = searchParams.get("brand") || "all";

  const [catFilter, setCatFilter] = useState<Set<string>>(() => new Set(stored.cats ?? []));
  const [priceMin, setPriceMin] = useState<string>(stored.priceMin ?? "");
  const [priceMax, setPriceMax] = useState<string>(stored.priceMax ?? "");
  const [featuredFilter, setFeaturedFilter] = useState<FeaturedFilter>(stored.featured ?? "all");
  const [stockFilter, setStockFilter] = useState<StockFilter>(stored.stock ?? "all");
  const [sort, setSort] = useState<{ key: SortKey; dir: SortDir } | null>(stored.sort ?? null);

  // The sidebar link drops ?brand=, so restore the last brand when the URL has none.
  useEffect(() => {
    if (!searchParams.get("brand") && stored.brand && stored.brand !== "all") {
      const next = new URLSearchParams(searchParams);
      next.set("brand", stored.brand);
      setSearchParams(next, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const data: StoredFilters = {
      q, brand: brandFilter, cats: Array.from(catFilter), priceMin, priceMax,
      featured: featuredFilter, stock: stockFilter, sort,
    };
    try { localStorage.setItem(FILTERS_KEY, JSON.stringify(data)); } catch { /* storage unavailable */ }
  }, [q, brandFilter, catFilter, priceMin, priceMax, featuredFilter, stockFilter, sort]);

  // Products narrowed by brand only — used to compute category counts
  const brandScoped = useMemo(
    () => (brandFilter === "all" ? allProducts : allProducts.filter((p) => p.brand === brandFilter)),
    [allProducts, brandFilter],
  );

  const categoryCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of brandScoped) {
      const ids = p.categoryIds.length ? p.categoryIds : (p.categoryId ? [p.categoryId] : []);
      for (const id of ids) m.set(id, (m.get(id) || 0) + 1);
    }
    return m;
  }, [brandScoped]);

  const list = useMemo(() => {
    let items = brandScoped;
    const query = q.trim().toLowerCase();
    if (query) items = items.filter((p) => p.name.toLowerCase().includes(query) || p.sku.toLowerCase().includes(query) || p.category.toLowerCase().includes(query));
    if (catFilter.size > 0) {
      items = items.filter((p) => {
        const ids = p.categoryIds.length ? p.categoryIds : (p.categoryId ? [p.categoryId] : []);
        return ids.some((id) => catFilter.has(id));
      });
    }
    const minN = priceMin.trim() === "" ? null : Number(priceMin);
    const maxN = priceMax.trim() === "" ? null : Number(priceMax);
    if (minN !== null && !Number.isNaN(minN)) items = items.filter((p) => p.price >= minN);
    if (maxN !== null && !Number.isNaN(maxN)) items = items.filter((p) => p.price <= maxN);
    if (featuredFilter !== "all") items = items.filter((p) => (featuredFilter === "yes" ? p.featured : !p.featured));
    if (stockFilter !== "all") items = items.filter((p) => p.stockStatus === stockFilter);

    const sorted = [...items];
    if (!sort) {
      sorted.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1));
    } else {
      const dir = sort.dir === "asc" ? 1 : -1;
      const catName = (p: Product) => {
        const ids = p.categoryIds.length ? p.categoryIds : (p.categoryId ? [p.categoryId] : []);
        const c = ids.length ? categories.find((x) => x.id === ids[0]) : null;
        return (c?.nameEn || p.category || "").toLowerCase();
      };
      const brandName = (p: Product) => (BRANDS[p.brand]?.name || p.brand).toLowerCase();
      sorted.sort((a, b) => {
        let av: number | string, bv: number | string;
        switch (sort.key) {
          case "name": av = a.name.toLowerCase(); bv = b.name.toLowerCase(); break;
          case "brand": av = brandName(a); bv = brandName(b); break;
          case "category": av = catName(a); bv = catName(b); break;
          case "price": av = a.price; bv = b.price; break;
          case "originalPrice":
            // Nulls last regardless of direction
            if (a.originalPrice == null && b.originalPrice == null) return 0;
            if (a.originalPrice == null) return 1;
            if (b.originalPrice == null) return -1;
            av = a.originalPrice; bv = b.originalPrice; break;
          case "stock": av = STOCK_ORDER[a.stockStatus] ?? 99; bv = STOCK_ORDER[b.stockStatus] ?? 99; break;
          case "featured": av = a.featured ? 1 : 0; bv = b.featured ? 1 : 0; break;
        }
        if (av < bv) return -1 * dir;
        if (av > bv) return 1 * dir;
        return 0;
      });
    }
    return sorted;
  }, [brandScoped, q, catFilter, priceMin, priceMax, featuredFilter, stockFilter, sort, categories]);

  const remove = (id: string, name: string) => { if (confirm(dir === "rtl" ? `حذف «${name}»؟` : `Delete "${name}"?`)) { del.mutate(id, { onSuccess: () => toast.success(tr("Product deleted")) }); } };
  const setBrand = (b: string) => { const next = new URLSearchParams(searchParams); if (b === "all") next.delete("brand"); else next.set("brand", b); setSearchParams(next); };

  const cycleSort = (key: SortKey) => {
    setSort((prev) => {
      if (!prev || prev.key !== key) return { key, dir: "asc" };
      if (prev.dir === "asc") return { key, dir: "desc" };
      return null;
    });
  };

  const filterKey = JSON.stringify([q, brandFilter, [...catFilter].sort(), priceMin, priceMax, featuredFilter, stockFilter]);
  const paging = useAdminResultsPage(list, JSON.stringify([filterKey, sort]));
  // Selection spans pages of a single result set. A new filter starts a new selection.
  useEffect(() => { setSelected(new Set()); }, [filterKey]);
  const selectedIds = list.filter((p) => selected.has(p.id)).map((p) => p.id);
  const allChecked = list.length > 0 && list.every((p) => selected.has(p.id));
  const toggleAll = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allChecked) list.forEach((p) => next.delete(p.id));
      else list.forEach((p) => next.add(p.id));
      return next;
    });
  };
  const toggleOne = (id: string) => {
    setSelected((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };
  const bulkRemove = () => {
    const ids = selectedIds;
    if (!ids.length) return;
    if (!confirm(dir === "rtl" ? `حذف المنتجات المحددة وعددها ${ids.length}؟` : `Delete ${ids.length} product${ids.length === 1 ? "" : "s"}?`)) return;
    bulkDel.mutate(ids, {
      onSuccess: () => { toast.success(`Deleted ${ids.length}`); setSelected(new Set()); },
      onError: (e) => toast.error(e.message),
    });
  };

  // Bulk style change works on one brand at a time, so the write can be
  // filtered to that brand and every selected product gets the same choices.
  const selectedProducts = list.filter((p) => selected.has(p.id));
  const selectedBrands = Array.from(new Set(selectedProducts.map((p) => p.brand)));
  const bulkStyleBrand = selectedBrands.length === 1 ? selectedBrands[0] : null;
  const bulkStyleOptions = bulkStyleBrand ? landingThemeOptionsForBrand(bulkStyleBrand) : [];

  const applyBulkStyle = (option: string) => {
    const theme = option === DEFAULT_LANDING_THEME_OPTION ? NO_LANDING_THEME : option;
    const products = list.filter((p) => selected.has(p.id));
    const brands = Array.from(new Set(products.map((p) => p.brand)));
    if (!products.length) return;
    if (brands.length !== 1) {
      toast.error(dir === "rtl"
        ? "تغيير الستايل الجماعي يحتاج منتجات من علامة واحدة فقط."
        : "Bulk style change needs products from a single brand.");
      return;
    }
    const brand = brands[0];
    if (!isLandingThemeAllowedForBrand(theme, brand)) {
      toast.error(dir === "rtl" ? "هذا الستايل غير متاح لهذه العلامة." : "That style is not available for this brand.");
      return;
    }
    const label = theme === NO_LANDING_THEME ? tr("Default") : landingThemeLabel(findLandingTheme(theme)!, lang);
    const brandName = BRANDS[brand]?.name || brand;
    const count = products.length;
    const message = dir === "rtl"
      ? `تطبيق «${label}» على ${count} من منتجات ${brandName}؟`
      : `Apply "${label}" to ${count} ${brandName} product${count === 1 ? "" : "s"}?`;
    if (!confirm(message)) return;
    const ids = products.map((p) => p.id);
    bulkStyle.mutate({ ids, brand, theme }, {
      onSuccess: (result) => {
        if (result.updated !== result.requested) {
          toast.error(dir === "rtl"
            ? `تم تحديث ${result.updated} من ${result.requested} منتج فقط. تم تحديث القائمة — راجعها وحاول مرة أخرى.`
            : `Only ${result.updated} of ${result.requested} products were updated. The list was refreshed — review it and try again.`);
          return;
        }
        toast.success(dir === "rtl"
          ? `تم تطبيق «${label}» على ${count} منتج`
          : `Applied "${label}" to ${count} product${count === 1 ? "" : "s"}`);
        setSelected(new Set());
      },
      onError: (e) => toast.error(e.message),
    });
  };

  const hasExtraFilters =
    catFilter.size > 0 ||
    priceMin.trim() !== "" ||
    priceMax.trim() !== "" ||
    featuredFilter !== "all" ||
    stockFilter !== "all";

  const clearAllFilters = () => {
    setCatFilter(new Set());
    setPriceMin("");
    setPriceMax("");
    setFeaturedFilter("all");
    setStockFilter("all");
  };

  const selectedCategories = categories.filter((c) => catFilter.has(c.id));

  return (
    <div dir={dir} className="w-full min-w-0 px-3 py-5 sm:p-6 xl:p-8">
      <AdminPageHeader
        eyebrow="Catalog"
        eyebrowIcon={Package}
        title={
          <span className="inline-flex items-center gap-3">
            {tr("Products")}
            <span className="inline-flex items-center justify-center min-w-[2rem] h-8 px-2.5 rounded-full bg-brand/10 text-brand text-base font-semibold tabular-nums align-middle">
              {allProducts.length}
            </span>
          </span>
        }
        subtitle={tr("Manage products across all four brands")}
        gradient="sky-violet-pink"
        actions={
          <Button asChild className="bg-brand hover:bg-brand/90 text-white gap-2"><Link to="/admin/products/new"><Plus className="h-4 w-4" /> {tr("Add product")}</Link></Button>
        }
      />

      <Card className="p-3 sm:p-4 mb-4 space-y-3">
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative w-full min-w-0 md:w-auto md:flex-[1_1_16rem]">
            <Search className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input type="search" aria-label={tr("Search products")} value={q} onChange={(e) => setQ(e.target.value)} placeholder={tr("Search by name, SKU, category…")} className="ps-9" />
          </div>
          <div className="flex min-w-0 flex-wrap gap-1.5">
            <Chip active={brandFilter === "all"} onClick={() => setBrand("all")}>
              {tr("All brands")}
              <CountBadge active={brandFilter === "all"} count={allProducts.length} />
            </Chip>
            {BRAND_LIST.map((b) => {
              const count = allProducts.filter((p) => p.brand === b.key).length;
              return (
                <Chip key={b.key} active={brandFilter === b.key} onClick={() => setBrand(b.key)}>
                  {b.name}
                  <CountBadge active={brandFilter === b.key} count={count} />
                </Chip>
              );
            })}
          </div>
          {selectedIds.length > 0 && (
            <>
              {bulkStyleBrand ? (
                <Select dir={dir} value="" onValueChange={applyBulkStyle} disabled={bulkStyle.isPending}>
                  <SelectTrigger aria-label={tr("Set style for selected products")} className="h-8 w-[11rem] max-w-full px-2 text-sm">
                    <SelectValue placeholder={tr("Set style…")} />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_LANDING_THEME_OPTION}>{tr("Default")}</SelectItem>
                    {bulkStyleOptions.map((option) => (
                      <SelectItem key={option.id} value={option.id}>{landingThemeLabel(option, lang)}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <span className="text-xs text-muted-foreground">
                  {tr("Mixed brands selected — pick products from one brand to change style")}
                </span>
              )}
              <Button variant="destructive" size="sm" onClick={bulkRemove} className="gap-1.5">
                <Trash2 className="h-3.5 w-3.5" /> {tr("Delete")} {selectedIds.length}
              </Button>
            </>
          )}
        </div>

        <div className="flex flex-wrap gap-2 items-center pt-1 border-t">
          <CategoryFilterPopover
            categories={categories}
            counts={categoryCounts}
            selected={catFilter}
            onChange={setCatFilter}
          />
          <PriceFilterPopover
            min={priceMin}
            max={priceMax}
            onChange={(mn, mx) => { setPriceMin(mn); setPriceMax(mx); }}
          />
          <Segmented
            label={tr("Featured")}
            value={featuredFilter}
            options={[
              { v: "all", label: tr("All") },
              { v: "yes", label: tr("Featured") },
              { v: "no", label: tr("Not featured") },
            ]}
            onChange={(v) => setFeaturedFilter(v as FeaturedFilter)}
          />
          <Segmented
            label={tr("Stock")}
            value={stockFilter}
            options={[
              { v: "all", label: tr("All") },
              { v: "in_stock", label: tr("In stock") },
              { v: "low_stock", label: tr("Low") },
              { v: "out_of_stock", label: tr("Out") },
            ]}
            onChange={(v) => setStockFilter(v as StockFilter)}
          />
          {hasExtraFilters && (
            <Button variant="ghost" size="sm" className="h-8 gap-1" onClick={clearAllFilters}>
              <X className="h-3.5 w-3.5" /> {tr("Clear filters")}
            </Button>
          )}
        </div>

        {hasExtraFilters && (
          <div className="flex flex-wrap gap-1.5 items-center">
            {selectedCategories.map(({ id, nameEn }) => (
              <ActiveChip key={id} onRemove={() => setCatFilter((prev) => { const n = new Set(prev); n.delete(id); return n; })}>
                {tr("Category:")} {nameEn}
              </ActiveChip>
            ))}
            {(priceMin.trim() !== "" || priceMax.trim() !== "") && (
              <ActiveChip onRemove={() => { setPriceMin(""); setPriceMax(""); }}>
                {tr("Price:")} {priceMin || "0"}–{priceMax || "∞"} {tr("KD")}
              </ActiveChip>
            )}
            {featuredFilter !== "all" && (
              <ActiveChip onRemove={() => setFeaturedFilter("all")}>
                {featuredFilter === "yes" ? tr("Featured") : tr("Not featured")}
              </ActiveChip>
            )}
            {stockFilter !== "all" && (
              <ActiveChip onRemove={() => setStockFilter("all")}>
                {tr("Stock:")} {stockFilter === "in_stock" ? tr("In stock") : stockFilter === "low_stock" ? "Low" : "Out"}
              </ActiveChip>
            )}
          </div>
        )}
      </Card>
      <Card className="admin-results min-w-0" ref={paging.resultsRef} role="region" aria-label={tr("Product results")} tabIndex={-1}>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 sm:px-4">
          <label className="inline-flex min-h-9 items-center gap-2 text-sm">
            <Checkbox checked={allChecked} disabled={list.length === 0} onCheckedChange={toggleAll} />
            {tr("Select all filtered products")}
          </label>
          <label className="admin-results-sort w-full min-w-0 items-center gap-2 text-sm sm:w-auto">
            {tr("Sort by")}
            <select
              className="h-9 min-w-0 flex-1 rounded-md border border-input bg-background px-2"
              value={sort ? `${sort.key}:${sort.dir}` : ""}
              onChange={(event) => {
                const option = SORT_OPTIONS.find(({ value }) => value === event.target.value);
                setSort(option ? { key: option.key, dir: option.dir } : null);
              }}
            >
              <option value="">{tr("Recently updated")}</option>
              {SORT_OPTIONS.map(({ value, label }) => <option value={value} key={value}>{tr(label)}</option>)}
            </select>
          </label>
        </div>
        <div className="w-full overflow-x-auto">
          <table role="table" aria-label={tr("Products")} className="admin-products-table w-full min-w-[79.5rem] table-fixed text-sm">
            <thead role="rowgroup" className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground">
              <tr role="row">
                <th scope="col" className="w-10 px-2 py-3 text-start whitespace-nowrap">#</th>
                {SORT_COLUMNS.map(({ key, label, width }) => (
                  <SortTH key={key} label={tr(label)} sortKey={key} sort={sort} onClick={cycleSort} width={width} />
                ))}
                <th scope="col" className="w-36 px-2 py-3 text-start whitespace-nowrap">{tr("Style")}</th>
                <th scope="col" className="w-[7.5rem] px-2 py-3 text-end whitespace-nowrap">{tr("Actions")}</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {paging.rows.map((p, i) => (
                <tr role="row" key={p.id} className="border-t border-border hover:bg-muted/30">
                  <td role="cell" className="admin-result-index px-2 py-2.5 align-middle font-mono text-xs text-muted-foreground tabular-nums whitespace-nowrap">{paging.pagination.start + i + 1}</td>
                  <td role="cell" className="admin-result-product px-2 py-2.5 align-middle">
                    <div className="flex min-w-0 items-center gap-2">
                      <Checkbox className="shrink-0" aria-label={`${tr("Select")} ${p.name}`} checked={selected.has(p.id)} onCheckedChange={() => toggleOne(p.id)} />
                      <Link to={`/admin/products/${p.slug || p.id}`} className="flex min-w-0 flex-1 items-center gap-2">
                        <img src={p.mainImage} alt="" className="h-9 w-9 rounded-md object-cover shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium" title={p.name} dir="auto">{p.name}</p>
                          <p className="truncate text-xs text-muted-foreground" title={p.sku} dir="auto">{p.sku}</p>
                        </div>
                      </Link>
                      {p.isOfferRelease === true && <OfferBadge label={tr("Offer")} />}
                    </div>
                  </td>
                  <td role="cell" className="px-2 py-2.5 align-middle">
                    <InlineBrandCell product={p} dir={dir} />
                  </td>
                  <td role="cell" className="px-2 py-2.5 align-middle">
                    <InlineCategoriesCell product={p} categories={categories} />
                  </td>
                  <td role="cell" className="px-2 py-2.5 align-middle whitespace-nowrap">
                    <InlinePriceCell
                      label={tr("Price")}
                      value={p.price}
                      saving={updateProduct.isPending}
                      onSave={(v) =>
                        updateProduct.mutateAsync({ id: p.id, patch: { price: v ?? 0 } })
                          .then(() => toast.success(tr("Price updated")))
                          .catch((e) => toast.error(e.message))
                      }
                    />
                  </td>
                  <td role="cell" className="px-2 py-2.5 align-middle whitespace-nowrap">
                    <InlinePriceCell
                      label={tr("Original price")}
                      value={p.originalPrice}
                      allowEmpty
                      saving={updateProduct.isPending}
                      onSave={(v) =>
                        updateProduct.mutateAsync({ id: p.id, patch: { originalPrice: v } })
                          .then(() => toast.success(tr("Original price updated")))
                          .catch((e) => toast.error(e.message))
                      }
                    />
                  </td>
                  <td role="cell" className="px-2 py-2.5 align-middle whitespace-nowrap"><StockPill status={p.stockStatus} /></td>
                  <td role="cell" className="px-2 py-2.5 align-middle whitespace-nowrap"><FeaturedToggleCell id={p.id} featured={p.featured} /></td>
                  <td role="cell" className="admin-result-style px-2 py-2.5 align-middle">
                    <InlineStyleCell product={p} dir={dir} />
                  </td>
                  <td role="cell" className="admin-result-actions px-2 py-2.5 align-middle text-end whitespace-nowrap"><div className="inline-flex flex-nowrap justify-end gap-0.5">
                    <Button asChild variant="ghost" size="icon" className="h-9 w-9" title={tr("View product page")} aria-label={tr("View product page")}>
                      <Link to={`/${BRANDS[p.brand].slug}/product/${p.slug}`}>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </Link>
                    </Button>
                    <Button asChild variant="ghost" size="icon" className="h-9 w-9" title={tr("Edit product")} aria-label={tr("Edit product")}><Link to={`/admin/products/${p.slug || p.id}`}><Pencil className="h-3.5 w-3.5" /></Link></Button>
                    <Button variant="ghost" size="icon" onClick={() => remove(p.id, p.name)} className="h-9 w-9 text-destructive hover:text-destructive" title={tr("Delete product")} aria-label={tr("Delete product")}><Trash2 className="h-3.5 w-3.5" /></Button>
                  </div></td>
                </tr>
              ))}
              {list.length === 0 && <tr role="row"><td role="cell" colSpan={10} className="admin-result-message text-center py-12 text-muted-foreground">{tr("No products found.")}</td></tr>}
            </tbody>
          </table>
        </div>
        <AdminResultsPagination {...paging.pagination} />
      </Card>
    </div>
  );
}

function SortTH({ label, sortKey, sort, onClick, width }: { label: string; sortKey: SortKey; sort: { key: SortKey; dir: SortDir } | null; onClick: (k: SortKey) => void; width?: string }) {
  const active = sort?.key === sortKey;
  const Icon = !active ? ArrowUpDown : sort!.dir === "asc" ? ArrowUp : ArrowDown;
  return (
    <th scope="col" className={cn("text-start px-2 py-3 whitespace-nowrap", width)} aria-sort={active ? (sort.dir === "asc" ? "ascending" : "descending") : undefined}>
      <button
        type="button"
        onClick={() => onClick(sortKey)}
        className={cn(
          "inline-flex items-center gap-1 text-start uppercase tracking-wider text-xs font-medium whitespace-nowrap hover:text-foreground transition-colors",
          active ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {label}
        <Icon className={cn("h-3 w-3 shrink-0", !active && "opacity-50")} />
      </button>
    </th>
  );
}

function Segmented({ label, value, options, onChange }: { label: string; value: string; options: { v: string; label: string }[]; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex max-w-full flex-wrap items-center gap-1.5">
      <span className="text-xs font-medium text-muted-foreground">{label}:</span>
      <div className="inline-flex max-w-full flex-wrap rounded-md border border-input overflow-hidden">
        {options.map((o) => (
          <button
            key={o.v}
            type="button"
            onClick={() => onChange(o.v)}
            className={cn(
              "px-2.5 h-8 text-xs font-medium transition-colors",
              value === o.v ? "bg-brand text-white" : "bg-background hover:bg-muted/60",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function ActiveChip({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) {
  const tr = useAdminText();
  return (
    <span className="inline-flex max-w-full items-center gap-1 px-2 py-1 rounded-full bg-brand/10 text-brand text-xs font-medium">
      <span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
      <button type="button" onClick={onRemove} className="shrink-0 hover:bg-brand/20 rounded-full p-0.5" title={tr("Remove")}>
        <X className="h-3 w-3" />
      </button>
    </span>
  );
}

function PriceFilterPopover({ min, max, onChange }: { min: string; max: string; onChange: (mn: string, mx: string) => void }) {
  const tr = useAdminText();
  const [open, setOpen] = useState(false);
  const [mn, setMn] = useState(min);
  const [mx, setMx] = useState(max);
  useEffect(() => { if (open) { setMn(min); setMx(max); } }, [open, min, max]);
  const active = min.trim() !== "" || max.trim() !== "";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-input text-xs font-medium hover:bg-muted/60 transition-colors",
            active ? "bg-brand/10 text-brand border-brand/30" : "bg-background",
          )}
        >
          {tr("Price")}{active ? `: ${min || "0"}–${max || "∞"}` : ""}
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-64 max-w-[calc(100vw-1.5rem)] p-3" align="start">
        <p className="text-xs font-medium mb-2">{tr("Price range (KD)")}</p>
        <div className="flex items-center gap-2">
          <Input type="number" placeholder={tr("Min")} value={mn} onChange={(e) => setMn(e.target.value)} className="h-8 text-sm" />
          <span className="text-muted-foreground">–</span>
          <Input type="number" placeholder={tr("Max")} value={mx} onChange={(e) => setMx(e.target.value)} className="h-8 text-sm" />
        </div>
        <div className="flex justify-between gap-2 mt-3">
          <Button variant="ghost" size="sm" className="h-7" onClick={() => { setMn(""); setMx(""); onChange("", ""); setOpen(false); }}>{tr("Clear")}</Button>
          <Button size="sm" className="h-7" onClick={() => { onChange(mn, mx); setOpen(false); }}>{tr("Apply")}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}

function CategoryFilterPopover({ categories, counts, selected, onChange }: { categories: Category[]; counts: Map<string, number>; selected: Set<string>; onChange: (s: Set<string>) => void }) {
  const tr = useAdminText();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [draft, setDraft] = useState<Set<string>>(selected);
  useEffect(() => { if (open) setDraft(selected); }, [open, selected]);
  const visible = useMemo(() => {
    const list = categories.filter((c) => c.isActive !== false);
    const q = search.trim().toLowerCase();
    const filtered = q ? list.filter((c) => c.nameEn.toLowerCase().includes(q) || c.nameAr.toLowerCase().includes(q)) : list;
    return filtered.slice().sort((a, b) => a.sortOrder - b.sortOrder || a.nameEn.localeCompare(b.nameEn));
  }, [categories, search]);
  const toggle = (id: string) => setDraft((prev) => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });
  const apply = () => { onChange(new Set(draft)); setOpen(false); };
  const active = selected.size > 0;
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          className={cn(
            "inline-flex items-center gap-1.5 h-8 px-2.5 rounded-md border border-input text-xs font-medium hover:bg-muted/60 transition-colors",
            active ? "bg-brand/10 text-brand border-brand/30" : "bg-background",
          )}
        >
          {tr("Category")}{active ? ` (${selected.size})` : ""}
          <ChevronDown className="h-3.5 w-3.5" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="flex max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto p-0" align="start">
        <div className="p-2 border-b">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={tr("Search categories…")} className="h-8 text-sm" autoFocus />
        </div>
        <div className="min-h-0 max-h-64 overflow-y-auto py-1">
          {visible.length === 0 && <p className="px-3 py-4 text-sm text-muted-foreground text-center">{tr("No categories")}</p>}
          {visible.map((c) => {
            const checked = draft.has(c.id);
            const count = counts.get(c.id) || 0;
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => toggle(c.id)}
                className="w-full flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/60 text-start"
              >
                <span className={cn(
                  "h-4 w-4 rounded border flex items-center justify-center shrink-0",
                  checked ? "bg-primary border-primary text-primary-foreground" : "border-input",
                )}>
                  {checked && <Check className="h-3 w-3" />}
                </span>
                <span className="truncate flex-1">{c.nameEn}</span>
                <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
              </button>
            );
          })}
        </div>
        <div className="flex items-center justify-between gap-2 p-2 border-t">
          <Button variant="ghost" size="sm" className="h-7" onClick={() => setDraft(new Set())}>{tr("Clear")}</Button>
          <Button size="sm" className="h-7" onClick={apply}>{tr("Apply")}</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}


function InlinePriceCell({
  label,
  value,
  onSave,
  allowEmpty = false,
  saving = false,
}: {
  label: string;
  value: number | null;
  onSave: (v: number | null) => Promise<unknown>;
  allowEmpty?: boolean;
  saving?: boolean;
}) {
  const tr = useAdminText();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<string>(value === null ? "" : value.toFixed(2));
  const [busy, setBusy] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setDraft(value === null ? "" : value.toFixed(2));
  }, [value]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const commit = async () => {
    const trimmed = draft.trim();
    let next: number | null;
    if (trimmed === "") {
      if (!allowEmpty) {
        setDraft(value === null ? "" : value.toFixed(2));
        setEditing(false);
        return;
      }
      next = null;
    } else {
      const n = Number(trimmed);
      if (Number.isNaN(n) || n < 0) {
        toast.error(tr("Enter a valid price"));
        setDraft(value === null ? "" : value.toFixed(2));
        setEditing(false);
        return;
      }
      next = n;
    }
    if (next === value) {
      setEditing(false);
      return;
    }
    setBusy(true);
    try {
      await onSave(next);
    } finally {
      setBusy(false);
      setEditing(false);
    }
  };

  if (!editing) {
    return (
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="inline-flex min-h-8 max-w-full items-center gap-1 whitespace-nowrap rounded-md px-1 hover:bg-muted/60 transition-colors"
        aria-label={`Edit ${label.toLowerCase()}: ${value === null ? "empty" : `KD ${value.toFixed(2)}`}`}
      >
        <span className={cn("min-w-0 font-medium tabular-nums whitespace-nowrap", value === null && "text-muted-foreground")} dir="ltr">
          {value === null ? "—" : `KD ${value.toFixed(2)}`}
        </span>
        <Pencil className="h-3 w-3 shrink-0 text-muted-foreground" />
      </button>
    );
  }

  return (
    <div className="inline-flex max-w-full items-center gap-1">
      <Input
        ref={inputRef}
        type="number"
        aria-label={label}
        step="0.01"
        min={0}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            commit();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setDraft(value === null ? "" : value.toFixed(2));
            setEditing(false);
          }
        }}
        disabled={busy || saving}
        className="h-8 w-24 min-w-0 px-2 text-sm tabular-nums"
        autoFocus
      />
      {(busy || saving) && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
    </div>
  );
}

function CountBadge({ count, active }: { count: number; active: boolean }) {
  return (
    <span className={cn(
      "ms-1.5 inline-flex items-center justify-center min-w-[1.25rem] h-4 px-1 rounded-full text-[10px] font-semibold tabular-nums",
      active ? "bg-white/25 text-white" : "bg-foreground/10 text-foreground/70",
    )}>
      {count}
    </span>
  );
}

function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button onClick={onClick} className={cn("px-3 py-1.5 rounded-full text-xs font-medium transition-colors", active ? "bg-brand text-white" : "bg-muted hover:bg-muted/70")}>{children}</button>;
}

function FeaturedToggleCell({ id, featured }: { id: string; featured: boolean }) {
  const tr = useAdminText();
  const updateProduct = useUpdateProduct();
  const [busy, setBusy] = useState(false);
  const toggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    try {
      await updateProduct.mutateAsync({ id, patch: { featured: !featured } });
      toast.success(!featured ? "Added to featured" : "Removed from featured");
    } catch (err) {
      toast.error((err as Error | null)?.message || "Failed to update");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      title={featured ? tr("Click to remove from featured") : tr("Click to feature on home page")}
      aria-pressed={featured}
      className="inline-flex items-center justify-center h-9 w-9 rounded-md hover:bg-muted/60 transition-colors disabled:opacity-60"
    >
      {busy ? (
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      ) : (
        <Star
          className={cn(
            "h-4 w-4 transition-colors",
            featured ? "fill-amber-400 text-amber-400" : "text-muted-foreground hover:text-amber-400",
          )}
        />
      )}
    </button>
  );
}

function StockPill({ status }: { status: string }) {
  const tr = useAdminText();
  const map: Record<string, { label: string; cls: string }> = {
    in_stock: { label: tr("In stock"), cls: "bg-green-500/10 text-green-700 dark:text-green-400" },
    low_stock: { label: tr("Low"), cls: "bg-amber-500/10 text-amber-700 dark:text-amber-400" },
    out_of_stock: { label: tr("Out"), cls: "bg-red-500/10 text-red-700 dark:text-red-400" },
  };
  const m = map[status] || map.in_stock;
  return <span className={cn("inline-flex whitespace-nowrap px-2 py-0.5 text-xs font-medium rounded-full", m.cls)}>{m.label}</span>;
}

function InlineStyleCell({ product, dir }: { product: Product; dir: "ltr" | "rtl" }) {
  const tr = useAdminText();
  const { lang } = useI18n();
  const updateProduct = useUpdateProduct();
  const [busy, setBusy] = useState(false);
  const options = landingThemeOptionsForBrand(product.brand);
  const selected = findProductLandingTheme(product.landingTheme, product.brand);
  const current = selected ? landingThemeLabel(selected, lang) : tr("Default");
  const onChange = async (option: string) => {
    const theme = option === DEFAULT_LANDING_THEME_OPTION ? NO_LANDING_THEME : option;
    if (theme === (product.landingTheme ?? NO_LANDING_THEME)) return;
    setBusy(true);
    try {
      await updateProduct.mutateAsync({ id: product.id, patch: { landingTheme: theme } });
      toast.success(tr("Style updated"));
    } catch (err) {
      toast.error((err as Error | null)?.message || tr("Failed to update style"));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="inline-flex w-full min-w-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <Select dir={dir} value={selected ? selected.id : DEFAULT_LANDING_THEME_OPTION} onValueChange={onChange} disabled={busy}>
        <SelectTrigger aria-label={`${tr("Style")}: ${current}`} className="h-8 min-w-0 px-2 text-sm [&>svg]:shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={DEFAULT_LANDING_THEME_OPTION}>{tr("Default")}</SelectItem>
          {options.map((option) => (
            <SelectItem key={option.id} value={option.id}>{landingThemeLabel(option, lang)}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
    </div>
  );
}

function InlineBrandCell({ product, dir }: { product: Product; dir: "ltr" | "rtl" }) {
  const tr = useAdminText();
  const updateProduct = useUpdateProduct();
  const [busy, setBusy] = useState(false);
  const onChange = async (next: string) => {
    if (next === product.brand) return;
    const brand = next as BrandKey;
    // The new brand must not inherit a style it cannot use.
    const landingTheme = normalizeLandingThemeForBrand(product.landingTheme, brand);
    const reset = landingTheme !== (product.landingTheme ?? NO_LANDING_THEME);
    const patch: Partial<ProductInput> = reset ? { brand, landingTheme } : { brand };
    setBusy(true);
    try {
      await updateProduct.mutateAsync({ id: product.id, patch });
      toast.success(reset ? tr("Brand updated — style reset to Default") : tr("Brand updated"));
    } catch (err) {
      toast.error((err as Error | null)?.message || "Failed to update brand");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="inline-flex w-full min-w-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <Select dir={dir} value={product.brand} onValueChange={onChange} disabled={busy}>
        <SelectTrigger aria-label={`Brand: ${BRANDS[product.brand]?.name || product.brand}`} className="h-8 min-w-0 px-2 text-sm [&>svg]:shrink-0">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {BRAND_LIST.map((b) => (
            <SelectItem key={b.key} value={b.key}>{b.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
    </div>
  );
}

function InlineCategoriesCell({ product, categories }: { product: Product; categories: Category[] }) {
  const tr = useAdminText();
  const updateProduct = useUpdateProduct();
  const initial = useMemo(() => {
    const ids = product.categoryIds && product.categoryIds.length > 0
      ? product.categoryIds
      : (product.categoryId ? [product.categoryId] : []);
    return new Set(ids);
  }, [product.categoryIds, product.categoryId]);

  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Set<string>>(initial);
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) setDraft(initial);
  }, [open, initial]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => c.nameEn.toLowerCase().includes(q) || c.nameAr.toLowerCase().includes(q));
  }, [categories, search]);

  const toggle = (id: string) => {
    setDraft((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const commit = async () => {
    const before = Array.from(initial).sort().join(",");
    const after = Array.from(draft).sort().join(",");
    setOpen(false);
    if (before === after) return;
    setBusy(true);
    try {
      await updateProduct.mutateAsync({ id: product.id, patch: { categoryIds: Array.from(draft) } });
      toast.success(tr("Categories updated"));
    } catch (err) {
      toast.error((err as Error | null)?.message || "Failed to update categories");
    } finally {
      setBusy(false);
    }
  };

  const selectedCats = categories.filter((c) => initial.has(c.id));
  const summary = selectedCats.length === 0
    ? (product.category || "—")
    : selectedCats.length === 1
      ? selectedCats[0].nameEn
      : `${selectedCats[0].nameEn} +${selectedCats.length - 1}`;

  return (
    <div className="inline-flex w-full min-w-0 items-center gap-1" onClick={(e) => e.stopPropagation()}>
      <Popover open={open} onOpenChange={(o) => { if (!o) commit(); else setOpen(true); }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            disabled={busy}
            className="inline-flex h-8 w-full min-w-0 items-center gap-1 rounded-md border border-input bg-background px-2 text-start text-sm transition-colors hover:bg-muted/60"
            title={tr("Click to edit categories")}
          >
            <span className={cn("truncate flex-1", selectedCats.length === 0 && "text-muted-foreground")}>{summary}</span>
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          </button>
        </PopoverTrigger>
        <PopoverContent className="flex max-h-[var(--radix-popover-content-available-height)] w-72 max-w-[calc(100vw-1.5rem)] flex-col overflow-y-auto p-0" align="start">
          <div className="p-2 border-b">
            <Input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={tr("Search categories…")}
              className="h-8 text-sm"
              autoFocus
            />
          </div>
          <div className="min-h-0 max-h-64 overflow-y-auto py-1">
            {filtered.length === 0 && (
              <p className="px-3 py-4 text-sm text-muted-foreground text-center">{tr("No categories")}</p>
            )}
            {filtered.map((c) => {
              const checked = draft.has(c.id);
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => toggle(c.id)}
                  className="w-full flex items-center gap-2 px-3 py-1.5 text-sm hover:bg-muted/60 text-start"
                >
                  <span className={cn(
                    "h-4 w-4 rounded border flex items-center justify-center shrink-0",
                    checked ? "bg-primary border-primary text-primary-foreground" : "border-input",
                  )}>
                    {checked && <Check className="h-3 w-3" />}
                  </span>
                  <span className="truncate">{c.nameEn}</span>
                </button>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 p-2 border-t">
            <span className="text-xs text-muted-foreground">{draft.size} {tr("selected")}</span>
            <Button size="sm" className="h-7" onClick={commit}>{tr("Done")}</Button>
          </div>
        </PopoverContent>
      </Popover>
      {busy && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-muted-foreground" />}
    </div>
  );
}
