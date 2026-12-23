import { render, screen } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import BrandPage from "./BrandPage";
import CategoryPage from "./CategoryPage";
import ReleasesSales from "./ReleasesSales";

const catalog = vi.hoisted(() => ({ products: vi.fn() }));
vi.mock("@/lib/db", () => ({
  useEcommerceGates: () => ({ canCheckout: false }),
  useCategories: () => ({ data: [] }),
  useCategoryBySlug: (slug: string) => ({
    data: slug === "skin" ? { id: "c1", slug, nameEn: "Skin", isActive: true } : null,
    isSuccess: true,
  }),
  useProductsByBrand: catalog.products,
  useProductsByCategory: catalog.products,
  useOfferReleaseProducts: catalog.products,
}));
vi.mock("@/components/site/SiteHeader", () => ({ SiteHeader: () => <h1>Header</h1> }));
vi.mock("@/components/site/SiteFooter", () => ({ SiteFooter: () => null }));
vi.mock("@/components/site/WhatsAppFab", () => ({ WhatsAppFab: () => null }));
vi.mock("@/components/site/EcommerceHoldNotice", () => ({ EcommerceHoldNotice: () => null }));
vi.mock("@/components/site/LiveOrdersToast", () => ({ LiveOrdersToast: () => null }));
vi.mock("@/components/site/HeroSlider", () => ({ HeroSlider: () => null }));
vi.mock("@/components/site/CategoryCarousel", () => ({ CategoryCarousel: () => null }));
vi.mock("@/components/site/SubcategoryCarousel", () => ({ SubcategoryCarousel: () => null }));
vi.mock("@/components/site/Testimonials", () => ({ Testimonials: () => null }));
vi.mock("@/components/site/FAQ", () => ({ FAQ: () => null }));
vi.mock("@/components/site/ContactSection", () => ({ ContactSection: () => null }));
vi.mock("@/components/site/Newsletter", () => ({ Newsletter: () => null }));
vi.mock("@/components/site/ProductCard", () => ({
  ProductCard: ({ product }: { product: { name: string } }) => <a href="/kapiva/product/cream">{product.name}</a>,
}));

function storefront(path: string) {
  return (
    <HelmetProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/releases-sales" element={<ReleasesSales />} />
          <Route path="/:brand" element={<BrandPage />} />
          <Route path="/categories/:slug" element={<CategoryPage />} />
        </Routes>
      </MemoryRouter>
    </HelmetProvider>
  );
}

function mountPreview(path: string) {
  const preview = document.createElement("main");
  preview.id = "store-preview";
  const link = document.createElement("a");
  link.href = "/kapiva/product/cream";
  link.textContent = "Server link";
  preview.append(link);
  const root = document.createElement("div");
  root.id = "root";
  root.hidden = true;
  document.body.append(preview, root);
  catalog.products.mockReturnValue({ isPending: true });
  const view = render(storefront(path), { container: root });
  return { root, preview, view };
}

afterEach(() => document.getElementById("store-preview")?.remove());

it("reveals a missing category even though its dependent product query never starts", () => {
  const { root, preview } = mountPreview("/categories/absent");
  expect(preview).not.toBeInTheDocument();
  expect(root).toBeVisible();
  expect(screen.getByRole("heading", { name: "404" })).toBeVisible();
});

describe.each(["/kapiva", "/categories/skin", "/releases-sales"])("Server preview at %s", (path) => {
  it.each(["populated", "empty", "failed"])("keeps server links until the list is %s", (outcome) => {
    const { root, preview, view } = mountPreview(path);
    expect(root.querySelector("h1")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Server link" })).toBeVisible();
    expect(root).not.toBeVisible();
    expect(root).not.toHaveTextContent(/no products|no releases or offers/i);

    catalog.products.mockReturnValue({
      isPending: false,
      isLoadingError: outcome === "failed",
      isSuccess: outcome !== "failed",
      data: outcome === "failed" ? undefined : outcome === "empty" ? [] :
        [{ id: "p1", name: "Cream", brand: "kapiva", categoryIds: [], isOfferRelease: true }],
    });
    view.rerender(storefront(path));
    expect(preview).not.toBeInTheDocument();
    expect(root).toBeVisible();
    if (outcome === "populated") expect(screen.getByRole("link", { name: "Cream" })).toBeVisible();
    if (outcome === "empty") expect(screen.getByText(/no products|no releases or offers/i)).toBeVisible();
    if (outcome === "failed") {
      expect(screen.getByRole("alert")).toBeVisible();
      expect(root).not.toHaveTextContent(/no products|no releases or offers/i);
    }
  });
});
