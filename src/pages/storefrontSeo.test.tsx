import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ProductDetail from "@/pages/ProductDetail";
import CategoryPage from "@/pages/CategoryPage";

type Q<T> = { data?: T; isLoading: boolean; isError: boolean; isSuccess: boolean };
const ok = <T,>(data: T): Q<T> => ({ data, isLoading: false, isError: false, isSuccess: true });
const failed = <T,>(): Q<T> => ({ data: undefined, isLoading: false, isError: true, isSuccess: false });

const state = vi.hoisted(() => ({
  product: undefined as unknown,
  visibility: undefined as unknown,
  ecommerce: undefined as unknown,
  category: undefined as unknown,
}));

vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/site/ProductReviews", () => ({ ProductReviews: () => null }));
vi.mock("@/components/site/AddToCartButton", () => ({ AddToCartButton: () => null }));
vi.mock("@/components/site/ImageZoom", () => ({ ImageZoom: () => null }));
vi.mock("@/components/site/ProductCard", () => ({ ProductCard: () => null }));
vi.mock("@/components/site/SubcategoryCarousel", () => ({ SubcategoryCarousel: () => null }));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/db", () => ({
  useProduct: () => state.product,
  useProductsByBrand: () => ({ data: [] }),
  usePriceVisibility: () => state.visibility,
  useSiteSetting: () => state.ecommerce,
  useCategoryBySlug: () => state.category,
  useProductsByCategory: () => ({ data: [baseProduct], isSuccess: true }),
  useCategories: () => ({ data: [] }),
}));

const UUID = "0b1c2d3e-0000-4000-8000-000000000001";
const baseProduct = {
  id: UUID,
  slug: "rich-cream",
  brand: "kapiva",
  name: "Rich Cream </script><b>",
  nameAr: "",
  price: 4.5,
  stockStatus: "in_stock",
  mainImage: "https://cdn.example.com/a.jpg",
  gallery: [],
  benefits: [],
  benefitsAr: [],
  ingredients: [],
  ingredientsAr: [],
  shortDescription: "Short",
  longDescription: "Long",
  category: "Skin",
  size: "50ml",
  sku: "S1",
  featured: false,
  landingTheme: null,
};
const openVis = { global: false, brands: { kapiva: false } };
const openSales = ok<unknown>({ shoppingEnabled: true, addToCartEnabled: true, checkoutEnabled: true });

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

function renderAt(path: string, element: ReactNode, route: string) {
  return render(
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path={route} element={element} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>,
  );
}

const head = () => ({
  canonical: document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"),
  robots: document.head.querySelector('meta[name="robots"]')?.getAttribute("content"),
  ogUrl: document.head.querySelector('meta[property="og:url"]')?.getAttribute("content"),
  ld: document.head.querySelector('script[type="application/ld+json"]')?.textContent ?? "",
});

const PRODUCT_ROUTE = "/:brand/product/:slug";
const visit = (seg: string) => renderAt(`/kapiva/product/${seg}`, <ProductDetail />, PRODUCT_ROUTE);

beforeEach(() => {
  state.product = ok(baseProduct);
  state.visibility = { data: openVis };
  state.ecommerce = openSales;
  state.category = ok({ id: "c1", slug: "skin", nameEn: "Skin", nameAr: "", parentId: null, isActive: true, sortOrder: 0 });
});

describe("ProductDetail SEO", () => {
  it("serves a UUID URL in place, canonical is the slug URL on the production origin", async () => {
    visit(UUID);
    await waitFor(() => expect(head().canonical).toBe("https://curemedkw.com/kapiva/product/rich-cream"));
    expect(screen.queryByTestId("where")).toBeNull();
    expect(head().ogUrl).toBe("https://curemedkw.com/kapiva/product/rich-cream");
  });

  it("falls back to the id when the product has no slug", async () => {
    state.product = ok({ ...baseProduct, slug: "" });
    visit(UUID);
    await waitFor(() => expect(head().canonical).toBe(`https://curemedkw.com/kapiva/product/${UUID}`));
  });

  it("escapes catalogue text inside JSON-LD", async () => {
    visit("rich-cream");
    await waitFor(() => expect(head().ld).not.toBe(""));
    expect(head().ld).not.toContain("<");
    expect(JSON.parse(head().ld).name).toBe(baseProduct.name);
  });

  it("does not redirect on a transient fetch failure and does not noindex it", async () => {
    state.product = failed();
    visit("rich-cream");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByTestId("where")).toBeNull();
    expect(head().robots).toBeUndefined();
    expect(head().canonical).toBe("https://curemedkw.com/kapiva/product/rich-cream");
  });

  it("shows a missing product in place when the lookup succeeded and found nothing", async () => {
    state.product = ok(null);
    visit("nope");
    expect(await screen.findByRole("heading", { name: "404" })).toBeInTheDocument();
  });

  it("emits offers only when price is known public and selling is open", async () => {
    visit("rich-cream");
    await waitFor(() => expect(head().ld).not.toBe(""));
    expect(JSON.parse(head().ld).offers).toMatchObject({ price: 4.5, priceCurrency: "KWD" });
  });

  it.each([
    ["visibility unknown", () => { state.visibility = { data: undefined }; }],
    ["price hidden globally", () => { state.visibility = { data: { global: true, brands: { kapiva: false } } }; }],
    ["price hidden for brand", () => { state.visibility = { data: { global: false, brands: { kapiva: true } } }; }],
    ["ecommerce setting unknown", () => { state.ecommerce = { data: undefined, isSuccess: false }; }],
    ["no ecommerce row", () => { state.ecommerce = ok(null); }],
    ["empty ecommerce row", () => { state.ecommerce = ok({}); }],
    ["sales on hold", () => { state.ecommerce = ok({ shoppingEnabled: false }); }],
  ])("omits offers when %s", async (_label, arrange) => {
    arrange();
    visit("rich-cream");
    await waitFor(() => expect(head().ld).not.toBe(""));
    expect(JSON.parse(head().ld)).not.toHaveProperty("offers");
  });
});

describe("CategoryPage SEO", () => {
  const visitCat = () => renderAt("/categories/skin", <CategoryPage />, "/categories/:slug");

  it("does not redirect on a transient failure", async () => {
    state.category = failed();
    visitCat();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByTestId("where")).toBeNull();
    expect(head().robots).toBeUndefined();
  });

  it("shows a missing category in place", async () => {
    state.category = ok(null);
    visitCat();
    expect(await screen.findByRole("heading", { name: "404" })).toBeInTheDocument();
  });

  it("canonicalizes on the production origin", async () => {
    visitCat();
    await waitFor(() => expect(head().canonical).toBe("https://curemedkw.com/categories/skin"));
  });
});
