import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Product } from "@/lib/db";
import { I18nPreview, type Lang } from "@/lib/i18n";
import { ProductCard } from "./ProductCard";

const state = vi.hoisted(() => ({
  visibility: { global: false, brands: {} as Record<string, boolean> } as { global: boolean; brands: Record<string, boolean> } | undefined,
  canAddToCart: true,
}));

vi.mock("@/lib/db", () => ({
  DEFAULT_PRODUCT_CARD_HOVER: { mode: "crossfade", intervalSec: 1 },
  usePriceVisibility: () => ({ data: state.visibility }),
  useProductCardHover: () => ({ data: { mode: "crossfade", intervalSec: 1 } }),
  useEcommerceGates: () => ({ canAddToCart: state.canAddToCart }),
}));
vi.mock("@/components/site/AddToCartButton", () => ({
  AddToCartButton: () => <button type="button">Add to cart</button>,
}));

const makeProduct = (overrides: Partial<Product> = {}): Product => ({
  id: "p1",
  slug: "heel-balm",
  brand: "flexitol",
  name: "Heel Balm",
  nameAr: "بلسم الكعب",
  category: "Foot Care",
  categoryAr: "العناية بالقدم",
  categoryId: null,
  categoryIds: [],
  price: 8,
  originalPrice: null,
  shortDescription: "Rich balm",
  shortDescriptionAr: "بلسم غني",
  longDescription: "",
  longDescriptionAr: "",
  mainImage: "/heel.png",
  gallery: [],
  ingredients: [],
  ingredientsAr: [],
  benefits: [],
  benefitsAr: [],
  usage: "",
  usageAr: "",
  size: "50ml",
  sku: "FX-1",
  stockStatus: "in_stock",
  featured: false,
  tags: [],
  sourceUrl: "",
  createdAt: "",
  updatedAt: "",
  landingTheme: "",
  landingAssets: {},
  isOfferRelease: false,
  ...overrides,
});

function renderCard(product: Product, lang: Lang = "en", compact = false) {
  return render(
    <I18nPreview lang={lang} setLang={vi.fn()}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <ProductCard product={product} compact={compact} />
      </MemoryRouter>
    </I18nPreview>,
  );
}

beforeEach(() => {
  state.visibility = { global: false, brands: {} };
  state.canAddToCart = true;
});

afterEach(() => {
  cleanup();
});

describe("ProductCard Offer badge placement and guards (T027)", () => {
  it.each([
    ["en", "Offer", "Featured"],
    ["ar", "عرض", "مميز"],
  ] as const)("renders wrapping badge row below image: Offer then Featured at start, -XX%% ms-auto (%s)", (lang, offerLabel, featuredLabel) => {
    const { container } = renderCard(
      makeProduct({ isOfferRelease: true, featured: true, price: 8, originalPrice: 10 }),
      lang,
    );
    const offer = screen.getByText(offerLabel);
    const featured = screen.getByText(featuredLabel);
    const pct = screen.getByText("-20%");

    expect(offer).toHaveClass("bg-red-700", "text-white");
    expect(pct).toHaveClass("ms-auto");
    const row = offer.parentElement!;
    expect(row).toHaveClass("flex", "flex-wrap");
    expect(row.contains(featured)).toBe(true);
    expect(row.contains(pct)).toBe(true);
    // Placed in the padded copy block below the square image, not inside the image container.
    const imageBox = container.querySelector(".aspect-square")!;
    expect(imageBox.contains(offer)).toBe(false);
    expect(imageBox.contains(featured)).toBe(false);
    expect(imageBox.contains(pct)).toBe(false);
  });

  it("shows discount without Offer badge for unselected discounted products", () => {
    renderCard(makeProduct({ isOfferRelease: false, price: 8, originalPrice: 10 }));
    expect(screen.getByText("-20%")).toBeVisible();
    expect(screen.queryByText("Offer")).toBeNull();
  });

  it("suppresses -0%, price <= 0, and hidden-price discounts while keeping Offer badge", () => {
    const zeroPct = renderCard(makeProduct({ isOfferRelease: true, price: 10, originalPrice: 10.01 }));
    expect(screen.getByText("Offer")).toBeVisible();
    expect(screen.queryByText("-0%")).toBeNull();
    zeroPct.unmount();

    const zeroPrice = renderCard(makeProduct({ isOfferRelease: true, price: 0, originalPrice: 10 }));
    expect(screen.getByText("Offer")).toBeVisible();
    expect(screen.queryByText("-100%")).toBeNull();
    zeroPrice.unmount();

    state.visibility = { global: true, brands: {} };
    renderCard(makeProduct({ isOfferRelease: true, price: 8, originalPrice: 10 }));
    expect(screen.getByText("Offer")).toBeVisible();
    expect(screen.queryByText("-20%")).toBeNull();
    expect(screen.queryByText(/KD\s*8/)).toBeNull();
  });

  it("keeps stock overlay centered in image and suppresses add action for sold-out selected product", () => {
    const { container } = renderCard(
      makeProduct({ isOfferRelease: true, featured: true, stockStatus: "out_of_stock" }),
    );
    const stock = screen.getByText("Out of Stock");
    expect(container.querySelector(".aspect-square")?.contains(stock)).toBe(true);
    expect(screen.getByText("Offer")).toBeVisible();
    expect(screen.getByText("Featured")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
  });
});
