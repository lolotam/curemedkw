import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Product } from "@/lib/db";
import { I18nPreview, type Lang } from "@/lib/i18n";
import ReleasesSales from "./ReleasesSales";

const state = vi.hoisted(() => ({
  query: {
    data: [] as Product[] | undefined,
    isPending: false,
    isLoading: false,
    isError: false,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: true,
    refetch: vi.fn(),
  },
  visibility: { global: false, brands: {} as Record<string, boolean> } as { global: boolean; brands: Record<string, boolean> } | undefined,
  ecommerce: { canAddToCart: false, canCheckout: false, showCart: false, isOnHold: true, mode: { shoppingEnabled: false, addToCartEnabled: false, checkoutEnabled: false, noticeEn: "Orders are paused.", noticeAr: "الطلبات متوقفة مؤقتًا." } },
}));

vi.mock("@/lib/db", () => ({
  DEFAULT_PRODUCT_CARD_HOVER: { mode: "crossfade", intervalSec: 1 },
  useOfferReleaseProducts: () => state.query,
  usePriceVisibility: () => ({ data: state.visibility }),
  useProductCardHover: () => ({ data: { mode: "crossfade", intervalSec: 1 } }),
  useEcommerceGates: () => state.ecommerce,
  useBrandingLogo: () => ({ data: "https://cdn.example.com/curemed.png", isLoading: false, isPending: false, isError: false }),
  useBrandingLogoRemoveBg: () => ({ data: false, isLoading: false, isPending: false, isError: false }),
  useBrandingBrandCardLogo: () => ({ data: undefined, isLoading: false, isPending: false, isError: false }),
  useMessages: () => ({ data: [] }),
  useUnreadMessageCount: () => ({ data: 0 }),
}));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null, signOut: vi.fn() }) }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/lib/cart", () => ({ useCart: () => ({ add: vi.fn(), items: [], count: 0 }) }));
vi.mock("@/components/site/CartIcon", () => ({ CartIcon: () => null }));
vi.mock("@/components/site/UserNotificationBell", () => ({ UserNotificationBell: () => null }));
vi.mock("@/components/site/WhatsAppFab", () => ({ WhatsAppFab: () => null }));
vi.mock("@/components/site/LiveOrdersToast", () => ({ LiveOrdersToast: () => null }));

const makeProduct = (id: string, overrides: Partial<Product> = {}): Product => ({
  id,
  slug: id,
  brand: "flexitol",
  name: `Product ${id}`,
  nameAr: `منتج ${id}`,
  category: "Skin",
  categoryAr: "بشرة",
  categoryId: null,
  categoryIds: [],
  price: 10,
  originalPrice: null,
  shortDescription: "Short",
  shortDescriptionAr: "قصير",
  longDescription: "Long",
  longDescriptionAr: "طويل",
  mainImage: `/img/${id}.png`,
  gallery: [],
  ingredients: [],
  ingredientsAr: [],
  benefits: [],
  benefitsAr: [],
  usage: "",
  usageAr: "",
  size: "50ml",
  sku: `SKU-${id}`,
  stockStatus: "in_stock",
  featured: false,
  tags: [],
  sourceUrl: "",
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  landingTheme: "",
  landingAssets: {},
  isOfferRelease: true,
  ...overrides,
});

const productA = makeProduct("prod-a", { brand: "flexitol", price: 12, originalPrice: null });
const productB = makeProduct("prod-b", { brand: "kapiva", featured: true, price: 8, originalPrice: 10 });
const productD = makeProduct("prod-d", { brand: "abc", stockStatus: "out_of_stock", price: 9, originalPrice: null });

function renderPage(lang: Lang = "en", initialEntry = "/releases-sales") {
  return render(
    <HelmetProvider>
      <I18nPreview lang={lang} setLang={vi.fn()}>
        <MemoryRouter initialEntries={[initialEntry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <Routes>
            <Route path="/releases-sales" element={<ReleasesSales />} />
            <Route path="/:brand" element={<div>Brand fallback</div>} />
          </Routes>
        </MemoryRouter>
      </I18nPreview>
    </HelmetProvider>,
  );
}

beforeEach(() => {
  state.query = {
    data: [productA, productB, productD],
    isPending: false,
    isLoading: false,
    isError: false,
    isLoadingError: false,
    isRefetchError: false,
    isSuccess: true,
    refetch: vi.fn(),
  };
  state.visibility = { global: false, brands: {} };
});

afterEach(() => {
  cleanup();
});

describe("ReleasesSales page (T013)", () => {
  it.each([
    ["en", "Releases & Sales", "Explore new releases and selected offers from CureMed Kuwait.", "All"],
    ["ar", "الجديد والعروض", "اكتشف أحدث المنتجات والعروض المختارة من كيورميد الكويت.", "الكل"],
  ] as const)("renders localized heading, intro, CureMed logo, canonical and og:image (%s)", async (lang, heading, intro, allLabel) => {
    renderPage(lang);
    expect(screen.getByRole("heading", { level: 1, name: heading })).toBeVisible();
    expect(screen.getByText(intro)).toBeVisible();
    expect(screen.getByRole("button", { name: allLabel })).toHaveAttribute("aria-pressed", "true");

    const header = within(screen.getByRole("banner"));
    const logoLink = header.getByRole("link", { name: "CureMed" });
    expect(logoLink).toHaveAttribute("href", "/curemed");

    await waitFor(() => {
      expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe("https://curemedkw.com/releases-sales");
      expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe("https://curemedkw.com/favicon.png");
    });
  });

  it("filters locally by represented brands in BRAND_LIST order and resets to All when chosen brand disappears", () => {
    const view = renderPage("en");
    const filterButtons = screen.getAllByRole("button").filter((b) => b.hasAttribute("aria-pressed"));
    expect(filterButtons.map((b) => b.textContent?.trim())).toEqual(["All", "Flexitol", "Kapiva", "Australian Bodycare"]);

    fireEvent.click(screen.getByRole("button", { name: "Kapiva" }));
    expect(screen.getByText("Product prod-b")).toBeVisible();
    expect(screen.queryByText("Product prod-a")).toBeNull();
    expect(screen.queryByText("Product prod-d")).toBeNull();

    // Remove Kapiva product on refresh -> reset back to All
    state.query = { ...state.query, data: [productA, productD] };
    view.rerender(
      <HelmetProvider>
        <I18nPreview lang="en" setLang={vi.fn()}>
          <MemoryRouter initialEntries={["/releases-sales"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
            <Routes>
              <Route path="/releases-sales" element={<ReleasesSales />} />
              <Route path="/:brand" element={<div>Brand fallback</div>} />
            </Routes>
          </MemoryRouter>
        </I18nPreview>
      </HelmetProvider>,
    );
    expect(screen.getByRole("button", { name: "All" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText("Product prod-a")).toBeVisible();
    expect(screen.getByText("Product prod-d")).toBeVisible();
  });

  it("renders loading status, error alert with Retry, background refetch failure with stale rows, and empty state linking to /curemed", () => {
    // Loading
    state.query = { ...state.query, data: undefined, isPending: true, isLoading: true, isSuccess: false };
    const loadingView = renderPage("en");
    expect(screen.getByRole("status", { name: "Loading products…" })).toHaveTextContent("Loading products…");
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(screen.getByText("Orders are paused.")).toBeVisible();
    loadingView.unmount();

    // Error
    const refetch = vi.fn();
    state.query = { ...state.query, data: undefined, isPending: false, isError: true, isLoadingError: true, isSuccess: false, refetch };
    const errView = renderPage("en");
    expect(document.querySelectorAll("main")).toHaveLength(1);
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load products.");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(refetch).toHaveBeenCalledOnce();
    errView.unmount();

    // Background refetch error with stale rows
    const retryStale = vi.fn();
    state.query = { ...state.query, data: [productA], isPending: false, isError: true, isRefetchError: true, isSuccess: true, refetch: retryStale };
    const staleView = renderPage("en");
    expect(screen.getByRole("alert")).toHaveTextContent("Could not load products.");
    expect(screen.getByText("Product prod-a")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retryStale).toHaveBeenCalledOnce();
    staleView.unmount();

    // Empty
    state.query = { ...state.query, data: [], isPending: false, isError: false, isLoadingError: false, isRefetchError: false, isSuccess: true };
    renderPage("en");
    expect(screen.getByText("No releases or offers yet.")).toBeVisible();
    expect(screen.getByRole("link", { name: "Back to CureMed" })).toHaveAttribute("href", "/curemed");
  });

  it("respects hidden price visibility and ecommerce hold gating (no forbidden prices or add buttons)", () => {
    state.visibility = { global: true, brands: {} };
    renderPage("en");
    expect(screen.getByText("Product prod-a")).toBeVisible();
    expect(screen.queryByText(/KD\s*12/)).toBeNull();
    expect(screen.queryByText(/KD\s*8/)).toBeNull();
    expect(screen.queryByRole("button", { name: /add to cart/i })).toBeNull();
  });
});
