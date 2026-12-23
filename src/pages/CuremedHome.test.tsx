import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Link, MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { BRAND_LIST } from "@/lib/brands";
import type { BrandKey, Product } from "@/lib/db";
import { I18nPreview } from "@/lib/i18n";
import { getBrandLogo } from "@/lib/placeholder";
import { getPublished } from "@/lib/landingStore";
import { createLandingDocument } from "@/lib/landingBuilder";
import { useRevealStorefront } from "@/hooks/useRevealStorefront";
import CuremedHome from "./CuremedHome";

const cardLogos = vi.hoisted(() => ({
  byBrand: {} as Partial<Record<BrandKey, string>>,
  featured: [] as Product[],
  visibility: { global: false, brands: {} as Record<string, boolean> } as { global: boolean; brands: Record<string, boolean> } | undefined,
  canAddToCart: true,
  add: vi.fn(),
}));

vi.mock("@/lib/landingStore", () => ({ getPublished: vi.fn() }));
vi.mock("@/lib/db", () => ({
  DEFAULT_PRODUCT_CARD_HOVER: {},
  useFeaturedProducts: () => ({ data: cardLogos.featured }),
  useBrandingBrandCardLogo: (key: BrandKey) => ({ data: cardLogos.byBrand[key] }),
  useFeaturedGlassOpacity: () => ({}),
  useProductCardHover: () => ({}),
  usePriceVisibility: () => ({ data: cardLogos.visibility }),
  useSiteSetting: () => ({}),
  useEcommerceGates: () => ({ canAddToCart: cardLogos.canAddToCart }),
}));
vi.mock("@/lib/cart", () => ({ useCart: () => ({ add: cardLogos.add }) }));
vi.mock("@/components/landing/LandingPage", () => ({
  LandingPage: () => {
    useRevealStorefront(true);
    return <div>Published builder homepage</div>;
  },
}));
vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children, contentReady = true }: { children: React.ReactNode; contentReady?: boolean }) => {
    useRevealStorefront(contentReady);
    return <><header><nav><Link to="/about">About</Link></nav></header><main>{children}</main></>;
  },
}));
vi.mock("@/components/site/Seo", () => ({
  Seo: ({ path }: { path: string }) => <meta data-testid="seo" content={path} />,
}));
vi.mock("@/components/site/HeroSlider", () => ({ HeroSlider: () => <div>Legacy hero</div> }));
vi.mock("@/components/site/CategoryCarousel", () => ({ CategoryCarousel: () => null }));
vi.mock("@/components/site/ProductCard", () => ({ ProductCard: () => null }));
vi.mock("@/components/site/Testimonials", () => ({ Testimonials: () => null }));
vi.mock("@/components/site/FAQ", () => ({ FAQ: () => null }));
vi.mock("@/components/site/Newsletter", () => ({ Newsletter: () => null }));
vi.mock("@/components/site/AutoScrollMarquee", () => ({
  AutoScrollMarquee: ({ children }: { children: React.ReactNode }) => <div data-testid="brands-marquee">{children}</div>,
}));

const published = vi.mocked(getPublished);
beforeEach(() => {
  cardLogos.byBrand = {};
  cardLogos.featured = [];
  cardLogos.visibility = { global: false, brands: {} };
  cardLogos.canAddToCart = true;
  cardLogos.add.mockClear();
});
afterEach(() => {
  cleanup();
  document.getElementById("store-preview")?.remove();
  published.mockReset();
});

function renderHome(container?: HTMLElement) {
  const cache = new QueryClient();
  render(<QueryClientProvider client={cache}>
    <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><CuremedHome /></MemoryRouter>
  </QueryClientProvider>, { container });
  return cache;
}

const hidden = createLandingDocument();
hidden.sections.forEach((section) => { section.enabled = false; });
it.each([null, { schemaVersion: 2 }, { ...createLandingDocument(), sections: [] }, hidden, new Error("RPC unavailable")])(
  "renders the legacy home when the published snapshot cannot be used",
  async (response) => {
    if (response instanceof Error) published.mockRejectedValue(response);
    else published.mockResolvedValue(response);
    const cache = renderHome();
    await waitFor(() => expect(cache.isFetching()).toBe(0));
    expect(screen.getByText("Legacy hero")).toBeInTheDocument();
    expect(screen.queryByText("Published builder homepage")).not.toBeInTheDocument();
  },
);

it("keeps storefront navigation visible while the homepage query is pending without a server preview", async () => {
  let finish: (value: null) => void;
  published.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  renderHome();
  expect(screen.getByRole("navigation")).toBeVisible();
  expect(screen.getByRole("link", { name: "About" })).toHaveAttribute("href", "/about");
  expect(screen.getByRole("status")).toHaveTextContent("Loading the homepage…");
  expect(screen.queryByText("Legacy hero")).not.toBeInTheDocument();
  await act(async () => finish(null));
  expect(await screen.findByText("Legacy hero")).toBeVisible();
  expect(screen.getByRole("navigation")).toBeVisible();
});

it.each(["published", "empty", "error"])("retains server preview and SEO until the query finishes %s", async (outcome) => {
  let settle: () => void;
  published.mockImplementation(() => new Promise((resolve, reject) => {
    settle = () => {
      if (outcome === "error") reject(new Error("RPC unavailable"));
      else resolve(outcome === "published" ? createLandingDocument() : null);
    };
  }));
  const preview = document.createElement("main");
  preview.id = "store-preview";
  preview.textContent = "Static storefront preview";
  const root = document.createElement("div");
  root.id = "root";
  root.hidden = true;
  document.body.append(preview, root);
  renderHome(root);

  expect(preview).toBeVisible();
  expect(root).not.toBeVisible();
  expect(screen.getByTestId("seo")).toHaveAttribute("content", "/curemed");
  expect(screen.queryByText("Legacy hero")).not.toBeInTheDocument();
  await act(async () => settle());
  expect(await screen.findByText(outcome === "published" ? "Published builder homepage" : "Legacy hero")).toBeVisible();
  expect(preview).not.toBeInTheDocument();
  expect(root).toBeVisible();
  expect(screen.getByTestId("seo")).toHaveAttribute("content", "/curemed");
});

it.each(["en", "ar"] as const)("renders all 8 original BrandTile partners with card overrides, fallbacks, and hidden clones (%s)", async (lang) => {
  published.mockResolvedValue(null);
  cardLogos.byBrand = {
    flexitol: "  https://cdn.example.com/flexitol-tile.png  ",
    kapiva: "   ",
  };
  const cache = new QueryClient();
  render(
    <QueryClientProvider client={cache}>
      <I18nPreview lang={lang} setLang={vi.fn()}>
        <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
          <CuremedHome />
        </MemoryRouter>
      </I18nPreview>
    </QueryClientProvider>,
  );

  await waitFor(() => expect(cache.isFetching()).toBe(0));
  const marquee = await screen.findByTestId("brands-marquee");
  const allLinks = Array.from(marquee.querySelectorAll("a"));
  expect(allLinks).toHaveLength(BRAND_LIST.length * 2);

  const originals = allLinks.slice(0, BRAND_LIST.length);
  const clones = allLinks.slice(BRAND_LIST.length);

  for (let i = 0; i < BRAND_LIST.length; i += 1) {
    const brand = BRAND_LIST[i];
    const original = originals[i];
    expect(original).toHaveAttribute("href", `/${brand.slug}`);
    expect(original).not.toHaveAttribute("aria-hidden");
    const img = within(original).getByRole("img", { name: brand.name });
    const expectedSrc = brand.key === "flexitol"
      ? "https://cdn.example.com/flexitol-tile.png"
      : getBrandLogo(brand.themeAttr, brand.name).src;
    expect(img).toHaveAttribute("src", expectedSrc);

    const clone = clones[i];
    expect(clone).toHaveAttribute("aria-hidden", "true");
    expect(clone).toHaveAttribute("tabindex", "-1");
  }
});

const featuredFixture = (overrides: Partial<Product> = {}): Product => ({
  id: "feat-1",
  slug: "feat-1",
  brand: "flexitol",
  name: "Featured Balm",
  nameAr: "بلسم مميز",
  category: "Skin",
  categoryAr: "بشرة",
  categoryId: null,
  categoryIds: [],
  price: 8,
  originalPrice: 10,
  shortDescription: "",
  shortDescriptionAr: "",
  longDescription: "",
  longDescriptionAr: "",
  mainImage: "/feat.png",
  gallery: [],
  ingredients: [],
  ingredientsAr: [],
  benefits: [],
  benefitsAr: [],
  usage: "",
  usageAr: "",
  size: "50ml",
  sku: "F-1",
  stockStatus: "in_stock",
  featured: true,
  tags: [],
  sourceUrl: "",
  createdAt: "",
  updatedAt: "",
  landingTheme: "",
  landingAssets: {},
  isOfferRelease: true,
  ...overrides,
});

it("renders FeaturedGlassCard Offer badge, guards hidden prices, -0%, sold-out stock/add, and keeps clone controls non-focusable (T028)", async () => {
  published.mockResolvedValue(null);
  cardLogos.visibility = { global: true, brands: {} };
  cardLogos.featured = [
    featuredFixture({ id: "feat-sold", slug: "feat-sold", name: "Sold Out Balm", stockStatus: "out_of_stock", isOfferRelease: true, price: 8, originalPrice: 10 }),
  ];

  renderHome();
  const soldCard = (await screen.findAllByRole("link", { name: /Sold Out Balm/ }))[0];
  expect(within(soldCard).getByText("Offer")).toHaveClass("bg-red-700", "text-white");
  expect(within(soldCard).getByText("Contact us")).toBeVisible();
  expect(within(soldCard).getByText("Out of Stock")).toBeVisible();
  expect(within(soldCard).queryByText(/8\.000/)).toBeNull();
  expect(within(soldCard).queryByText("-20%")).toBeNull();
  expect(within(soldCard).queryByRole("button", { name: /add to cart/i })).toBeNull();

  cleanup();
  cardLogos.visibility = { global: false, brands: {} };
  cardLogos.featured = [
    featuredFixture({ id: "feat-zero", slug: "feat-zero", name: "Zero Price Balm", price: 0, originalPrice: 10, isOfferRelease: true }),
  ];
  renderHome();
  const zeroCard = (await screen.findAllByRole("link", { name: /Zero Price Balm/ }))[0];
  expect(within(zeroCard).getByText("Offer")).toBeVisible();
  expect(within(zeroCard).queryByText("-100%")).toBeNull();
  expect(within(zeroCard).queryByText("-0%")).toBeNull();

  cleanup();
  cardLogos.featured = [
    featuredFixture({ id: "feat-open", slug: "feat-open", name: "Open Balm", price: 8, originalPrice: 10, isOfferRelease: true }),
  ];
  const cache = new QueryClient();
  const { container } = render(
    <QueryClientProvider client={cache}>
      <MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}><CuremedHome /></MemoryRouter>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(cache.isFetching()).toBe(0));
  const allOpenCards = [...container.querySelectorAll('a[href="/flexitol/product/feat-open"]')];
  expect(allOpenCards.length).toBeGreaterThanOrEqual(2);
  const clone = allOpenCards.find((el) => el.getAttribute("aria-hidden") === "true")!;
  expect(clone).toHaveAttribute("tabindex", "-1");
  const cloneBtn = clone.querySelector("button");
  if (cloneBtn) expect(cloneBtn).toHaveAttribute("tabindex", "-1");

  const primary = allOpenCards.find((el) => el.getAttribute("aria-hidden") !== "true")!;
  const addBtn = within(primary as HTMLElement).getByRole("button", { name: /add to cart/i });
  fireEvent.click(addBtn);
  expect(cardLogos.add).toHaveBeenCalledOnce();
});
