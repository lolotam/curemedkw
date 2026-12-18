import { useEffect, useState, type ReactNode } from "react";
import { ArrowUpRight, PackageSearch } from "lucide-react";
import { useApprovedReviews, useCategories, usePriceVisibility, type Product } from "@/lib/db";
import { useI18n } from "@/lib/i18n";
import { landingProductPath, landingUsesAutomatic, resolveLandingItemProduct, type LandingItem, type LandingSection } from "@/lib/landingBuilder";
import { clearLandingRecents, readLandingRecents } from "@/lib/landingRecents";
import { LandingAnchor } from "./LandingAnchor";
import { LandingProductCard } from "./LandingProductCard";
import { useLandingPreview } from "./LandingPreviewContext";

function useLandingCategories() {
  const { data: categories = [] } = useCategories();
  return categories.filter((category) => category.isActive && category.showInCarousel &&
    (!category.visiblePages.length || category.visiblePages.includes("curemed")));
}

export function CategoryTiles({ type, limit }: { type: "categories" | "needs"; limit: number }) {
  const { lang } = useI18n();
  const categories = useLandingCategories();
  return <div className="lb-category-grid">{categories.slice(0, limit).map((category) => (
    <LandingAnchor key={category.id} className="lb-category" href={`/categories/${encodeURIComponent(category.slug)}`}>
      {type === "categories" && category.imageUrl && <img src={category.imageUrl} alt="" loading="lazy" />}
      <span>{(lang === "ar" && category.nameAr) || category.nameEn}</span>
      {type === "needs" && <ArrowUpRight size={17} />}
    </LandingAnchor>
  ))}</div>;
}

export function ProductShelf({ section, products, items, limit }: {
  section: LandingSection; products: Product[]; items: LandingItem[]; limit: number;
}) {
  const { lang } = useI18n();
  const { data: visibility } = usePriceVisibility();
  const categories = useLandingCategories();
  const [category, setCategory] = useState("");
  const deals = section.type === "deals";
  const candidates = !landingUsesAutomatic(section)
    ? items.flatMap((item) => {
        const product = resolveLandingItemProduct(item, products);
        return product ? [{ item, product }] : [];
      })
    : products
        .filter((product) => section.type !== "picks" || product.featured)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map((product) => ({ item: undefined as LandingItem | undefined, product }));
  const valid = deals ? candidates.filter(({ product }) => visibility && !visibility.global &&
    !visibility.brands[product.brand] && product.stockStatus !== "out_of_stock" &&
    product.price > 0 && product.originalPrice > product.price) : candidates;
  const filters = section.type === "picks" ? categories.filter((option) =>
    valid.some(({ product }) => product.categoryIds.includes(option.id))).slice(0, 6) : [];
  const selected = filters.some(({ id }) => id === category) ? category : "";
  const listed = valid.filter(({ product }) => !selected || product.categoryIds.includes(selected)).slice(0, limit);
  const ar = lang === "ar";
  return <>
    {filters.length > 0 && <div className="lb-filters" aria-label={ar ? "تصفية حسب الفئة" : "Filter by category"}>
      <button type="button" aria-pressed={selected === ""} onClick={() => setCategory("")}>{ar ? "الكل" : "All"}</button>
      {filters.map((option) => <button key={option.id} type="button" aria-pressed={selected === option.id}
        onClick={() => setCategory(option.id)}>{(ar && option.nameAr) || option.nameEn}</button>)}
    </div>}
    {listed.length ? <div className="lb-product-grid">{listed.map(({ product, item }) =>
      <LandingProductCard key={item?.id ?? product.id} product={product} item={item} />,
    )}</div> : <p className="lb-empty">{deals
      ? (ar ? "لا توجد عروض معروضة حاليًا." : "No offers are currently listed.")
      : (ar ? "لا توجد منتجات معروضة حاليًا." : "No products are currently listed.")}</p>}
  </>;
}

export function Finder({ products, limit }: { products: Product[]; limit: number }) {
  const { lang } = useI18n();
  const ar = lang === "ar";
  const categories = useLandingCategories();
  const [category, setCategory] = useState("");
  const selected = categories.find(({ id }) => id === category);
  const matches = selected && products.filter((product) => product.categoryIds.includes(selected.id)).slice(0, limit);
  return <div className="lb-finder-panel">
    <PackageSearch size={30} aria-hidden="true" />
    <label>{ar ? "اختر فئة لعرض المنتجات" : "Choose a category to see products"}
      <select value={category} onChange={(event) => setCategory(event.target.value)}>
        <option value="">{ar ? "اختر فئة" : "Choose a category"}</option>
        {categories.map((option) => <option key={option.id} value={option.id}>{(ar && option.nameAr) || option.nameEn}</option>)}
      </select>
    </label>
    {matches && (matches.length
      ? <div className="lb-product-grid">{matches.map((product) => <LandingProductCard key={product.id} product={product} />)}</div>
      : <p role="status">{ar ? "لا توجد منتجات في هذه الفئة." : "No products in this category."}</p>)}
  </div>;
}

export function Reviews({ products, items, limit }: { products: Product[]; items: LandingItem[]; limit: number }) {
  const { lang } = useI18n();
  const byProduct = new Map(products.map((product) => [product.id, product]));
  const selected = items.length ? items.flatMap((item) => {
    const product = resolveLandingItemProduct(item, products);
    return product ? [product.id] : [];
  }) : undefined;
  const { data: reviews = [] } = useApprovedReviews(selected, selected ? limit : undefined);
  const approved = reviews.filter((review) => review.isApproved && byProduct.has(review.productId)).slice(0, limit);
  const ar = lang === "ar";
  return approved.length ? <div className="lb-review-grid">{approved.map((review) => {
    const product = byProduct.get(review.productId)!;
    return <figure key={review.id}>
      <div className="lb-rating" aria-label={`${review.rating}/5`}>{"★".repeat(Math.max(0, Math.min(5, review.rating)))}<span className="sr-only"> / 5</span></div>
      <blockquote dir="auto">{review.comment}</blockquote>
      <figcaption><b>{review.reviewerName}</b> <LandingAnchor href={landingProductPath(product)}>{(ar && product.nameAr) || product.name}</LandingAnchor></figcaption>
    </figure>;
  })}</div> : <p className="lb-empty">{ar ? "لا توجد تقييمات منشورة حاليًا." : "No published reviews yet."}</p>;
}

export function RecentlyViewed({ products, items, limit, heading }: { products: Product[]; items: LandingItem[]; limit: number; heading: (action?: ReactNode) => ReactNode }) {
  const { lang } = useI18n();
  const preview = useLandingPreview();
  const [ids, setIds] = useState<string[]>([]);
  useEffect(() => { if (!preview) setIds(readLandingRecents()); }, [preview]);
  const byProduct = new Map(products.map((product) => [product.id, product]));
  const overrides = new Map(items.map((item) => [resolveLandingItemProduct(item, products)?.id, item]));
  const recent = (preview ? [] : ids).flatMap((id) => byProduct.has(id) ? [byProduct.get(id)!] : []).slice(0, limit);
  const ar = lang === "ar";
  return <>
    {heading(recent.length ? <button className="lb-text-link" type="button" onClick={() => { clearLandingRecents(); setIds([]); }}>
        {ar ? "مسح السجل" : "Clear history"}
      </button> : undefined)}
    {recent.length ? <div className="lb-product-grid">{recent.map((product) =>
      <LandingProductCard key={product.id} product={product} item={overrides.get(product.id)} />,
    )}</div> : <p className="lb-empty">{ar ? "المنتجات اللي فتحتها خلال الزيارة تظهر هنا." : "Products you open during this visit will appear here."}</p>}
  </>;
}
