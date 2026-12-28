import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import defaultLogo from "@/assets/curemed-logo.png";
import { BRAND_LIST } from "@/lib/brands";
import { I18nPreview } from "@/lib/i18n";
import { copy, createLandingDocument, type LandingDocument } from "@/lib/landingBuilder";
import { resolveLandingMedia } from "@/lib/landingStore";
import { readLandingRecents, rememberLandingProduct } from "@/lib/landingRecents";
import type { BrandKey, Product } from "@/lib/db";
import { LandingPage } from "./LandingPage";

const SITE_LOGO = "https://cdn.example.com/curemed-landing-site.png";
const LEGACY_HEADER_LOGO = "asset:00000000-0000-4000-8000-000000000001";
const LEGACY_FOOTER_LOGO = "https://cdn.example.com/legacy-footer-logo.png";

const catalog = vi.hoisted(() => ({
  product: {
    id: "heel-balm", slug: "heel-balm", brand: "flexitol", name: "Heel Balm", nameAr: "بلسم الكعب",
    mainImage: "https://example.com/heel.webp", shortDescription: "Catalog description", shortDescriptionAr: "وصف الكتالوج",
    stockStatus: "in_stock", price: 4, originalPrice: 6, featured: true, createdAt: "2026-12-18", categoryIds: ["skin"],
    isOfferRelease: false,
  } as Product,
  held: false,
  hiddenPrices: false,
  siteLogo: undefined as string | undefined,
  removeBg: false,
  brandHeaderLogos: {} as Partial<Record<BrandKey, string>>,
  brandCardLogos: {} as Partial<Record<BrandKey, string>>,
}));

vi.mock("@/lib/db", () => ({
  useProducts: () => ({ data: [catalog.product] }),
  useCategories: () => ({ data: [{ id: "skin", slug: "skin", nameEn: "Skin care", isActive: true, showInCarousel: true, visiblePages: [] }] }),
  useApprovedReviews: (ids?: readonly string[]) => ({ data: [
    { id: "approved", productId: "heel-balm", isApproved: true, rating: 4, comment: "Approved comment", reviewerName: "Visitor" },
    { id: "pending", productId: "heel-balm", isApproved: false, rating: 3, comment: "Pending comment", reviewerName: "Visitor" },
  ].filter(({ productId }) => !ids || ids.includes(productId)) }),
  usePriceVisibility: () => ({ data: { global: catalog.hiddenPrices, brands: {} } }),
  useEcommerceGates: () => ({ canAddToCart: !catalog.held }),
  useBrandingLogo: () => ({ data: catalog.siteLogo }),
  useBrandingLogoRemoveBg: () => ({ data: catalog.removeBg }),
  useBrandingBrandLogo: (key: BrandKey | null | undefined) => ({ data: key ? catalog.brandHeaderLogos[key] : undefined }),
  useBrandingBrandCardLogo: (key: BrandKey | null | undefined) => ({ data: key ? catalog.brandCardLogos[key] : undefined }),
}));
vi.mock("@/lib/landingStore", () => ({ resolveLandingMedia: vi.fn() }));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/auth", () => ({ useAuth: () => ({ user: null }) }));
vi.mock("@/lib/theme", () => ({ useTheme: () => ({ theme: "light", toggle: vi.fn() }) }));
vi.mock("@/components/site/CartIcon", () => ({ CartIcon: () => null }));
vi.mock("@/components/site/UserNotificationBell", () => ({ UserNotificationBell: () => null }));
vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children, header, footer }: Record<string, React.ReactNode>) => <>{header}<main>{children}</main>{footer}</>,
}));
vi.mock("@/components/site/AddToCartButton", () => ({ AddToCartButton: () => <button type="button">Cart action</button> }));

function CurrentLocation() {
  return <output aria-label="Current route">{useLocation().pathname}</output>;
}

function mountLanding(document: LandingDocument, lang: "ar" | "en", preview: boolean) {
  return <MemoryRouter initialEntries={[preview ? "/admin/landing/homepage" : "/curemed"]}
    future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <I18nPreview lang={lang} setLang={vi.fn()}><LandingPage document={document} preview={preview} /></I18nPreview>
    <CurrentLocation />
  </MemoryRouter>;
}

function renderLanding(lang: "ar" | "en" = "en", preview = false) {
  const document = createLandingDocument();
  document.sections = document.sections.filter(({ type }) => ["picks", "films", "reels"].includes(type));
  document.sections[0].settings.automatic = false;
  document.sections[0].items = [{ id: "override", productId: catalog.product.id, title: copy("Local balm", "بلسم مختار"),
    description: copy("Local description", "وصف محلي"), href: "/flexitol/product/heel-balm" }];
  document.sections[1].items = [{ id: "film", title: copy("Routine film", "فيديو الروتين"), video: "https://example.com/film.mp4" }];
  document.sections[2].items = [
    { id: "reel", href: "https://www.instagram.com/reel/ABC123/", title: copy("Reel cover", "غلاف المقطع") },
    { id: "invalid", href: "https://example.com/reel/no" },
  ];
  return render(mountLanding(document, lang, preview));
}

beforeEach(() => {
  catalog.held = false;
  catalog.hiddenPrices = false;
  catalog.product.stockStatus = "in_stock";
  catalog.product.isOfferRelease = false;
  catalog.siteLogo = undefined;
  catalog.removeBg = false;
  catalog.brandHeaderLogos = {};
  catalog.brandCardLogos = {};
  vi.mocked(resolveLandingMedia).mockReset().mockResolvedValue("");
});
afterEach(() => { cleanup(); sessionStorage.clear(); vi.unstubAllGlobals(); });

function stubCarouselObservers() {
  // Embla uses both browser observers, which jsdom does not implement.
  class Observer {
    observe = vi.fn();
    disconnect = vi.fn();
  }
  vi.stubGlobal("IntersectionObserver", Observer);
  vi.stubGlobal("ResizeObserver", Observer);
}

it("defers uploaded hero slides and films in the landing renderer", async () => {
  const resolveMedia = vi.mocked(resolveLandingMedia);
  const heroVideo = "asset:00000000-0000-0000-0000-000000000001";
  const filmVideo = "asset:00000000-0000-0000-0000-000000000002";
  const revoke = vi.fn();
  vi.stubGlobal("IntersectionObserver", undefined);
  vi.stubGlobal("URL", Object.assign(class extends URL {}, { revokeObjectURL: revoke }));
  resolveMedia.mockResolvedValueOnce("blob:hero").mockResolvedValueOnce("blob:film");
  const document = createLandingDocument();
  document.sections = document.sections.filter(({ type }) => ["hero", "films"].includes(type));
  const [hero, films] = document.sections;
  hero.items = [{ id: "hero-video", video: heroVideo }];
  films.items = [{ id: "film-video", video: filmVideo }];
  try {
    const { container, unmount } = render(mountLanding(document, "en", true));
    const [heroPlayer, filmPlayer] = container.querySelectorAll("video");
    const [loadHero, loadFilm] = screen.getAllByRole("button", { name: "Load video" });
    expect(resolveMedia).not.toHaveBeenCalled();
    fireEvent.click(loadHero);
    await waitFor(() => expect(heroPlayer).toHaveAttribute("src", "blob:hero"));
    expect(filmPlayer).not.toHaveAttribute("src");
    fireEvent.click(loadFilm);
    await waitFor(() => expect(filmPlayer).toHaveAttribute("src", "blob:film"));
    expect(heroPlayer).not.toHaveAttribute("src");
    expect(resolveMedia.mock.calls).toEqual([[heroVideo], [filmVideo]]);
    unmount();
    await waitFor(() => expect(revoke.mock.calls).toEqual([["blob:hero"], ["blob:film"]]));
  } finally {
    cleanup();
    vi.unstubAllGlobals();
    resolveMedia.mockReset();
  }
});

it("uses one catalogue card and opens localized product details with the correct product action", () => {
  renderLanding("ar");
  expect(screen.getByText("بلسم مختار")).toBeInTheDocument();
  expect(screen.queryByText("أين أجد المنتج")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "التفاصيل" }));
  const details = screen.getByRole("dialog");
  expect(details).toHaveAttribute("dir", "rtl");
  expect(within(details).getByRole("heading", { name: "بلسم مختار" })).toBeInTheDocument();
  expect(within(details).getAllByText("وصف محلي").length).toBeGreaterThan(0);
  expect(within(details).getByRole("link", { name: "صفحة المنتج" })).toHaveAttribute("href", "/flexitol/product/heel-balm");
  expect(within(details).getByRole("button", { name: "Cart action" })).toBeInTheDocument();
});

it.each(["HOLD", "hidden price", "out of stock"])("suppresses purchase actions with %s", (gate) => {
  if (gate === "HOLD") catalog.held = true;
  if (gate === "hidden price") catalog.hiddenPrices = true;
  if (gate === "out of stock") catalog.product.stockStatus = "out_of_stock";
  renderLanding();
  expect(screen.queryByRole("button", { name: "Cart action" })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  expect(within(screen.getByRole("dialog")).queryByRole("button", { name: "Cart action" })).not.toBeInTheDocument();
});

it("renders films followed by valid link-only Instagram covers and scrolls physically in RTL", () => {
  const { container } = renderLanding("ar");
  const href = screen.getByRole("link", { name: "غلاف المقطع" });
  expect(href).toHaveAttribute("href", "https://www.instagram.com/reel/ABC123/");
  expect(href).toHaveAttribute("target", "_blank");
  expect(container.querySelector("#films")?.nextElementSibling?.id).toBe("reels");
  const rail = screen.getByRole("region", { name: "مقاطع إنستغرام" });
  const scrollBy = vi.fn();
  rail.scrollBy = scrollBy;
  fireEvent.keyDown(rail, { key: "ArrowLeft" });
  expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: -12 }));
  fireEvent.click(screen.getByRole("button", { name: "تمرير لليمين" }));
  expect(scrollBy).toHaveBeenLastCalledWith(expect.objectContaining({ left: 12 }));
});

it("prevents draft preview from producing real shopping actions", () => {
  renderLanding("en", true);
  fireEvent.click(screen.getByRole("button", { name: "Details" }));
  const details = screen.getByRole("dialog");
  expect(within(details).getByRole("button", { name: "Product page" })).toBeDisabled();
  expect(within(details).getByRole("button", { name: "Add to cart" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Cart action" })).not.toBeInTheDocument();
});

it.each([
  { preview: true, lang: "ar", closeName: "إغلاق" },
  { preview: false, lang: "en", closeName: "Close" },
] as const)("restores Quick View focus to each opener ($lang, preview=$preview)", async ({ preview, lang, closeName }) => {
  catalog.held = true;
  const { container } = renderLanding(lang, preview);
  const openers = within(container.querySelector<HTMLElement>("#picks .lb-product")!).getAllByRole("button");
  expect(openers).toHaveLength(3);
  for (const opener of openers) {
    for (const closeWithEscape of [true, false]) {
      fireEvent.click(opener);
      const close = within(screen.getByRole("dialog")).getByRole("button", { name: closeName });
      if (closeWithEscape) fireEvent.keyDown(close, { key: "Escape" });
      else fireEvent.click(close);
      await waitFor(() => expect(opener).toHaveFocus());
    }
  }
});

it("keeps focus on the active hero link through consecutive ArrowRight presses", () => {
  const doc = createLandingDocument();
  const hero = doc.sections.find(({ type }) => type === "hero")!;
  doc.sections = [hero];
  hero.items = [
    { id: "first", image: "https://curemedkw.com/landing/hero/01-serums-desktop.webp",
      title: copy("Daily care", ""), label: copy("Explore daily care", ""), href: "/flexitol" },
    { id: "second", image: "https://example.com/second.webp",
      title: copy("Skin routine", ""), label: copy("Explore the routine", ""), href: "/categories/skin-care" },
  ];
  render(mountLanding(doc, "en", false));
  const first = screen.getByRole("link", { name: "Explore daily care" });
  act(() => first.focus());
  expect(first).toHaveFocus();
  fireEvent.keyDown(first, { key: "ArrowRight" });

  const second = screen.getByRole("link", { name: "Explore the routine" });
  expect(second).toHaveAttribute("href", "/categories/skin-care");
  expect(second).toHaveFocus();
  fireEvent.keyDown(second, { key: "ArrowRight" });

  const wrapped = screen.getByRole("link", { name: "Explore daily care" });
  expect(wrapped).toHaveAttribute("href", "/flexitol");
  expect(wrapped).toHaveFocus();
});

it("keeps the original artwork when switching hero direction and localizes both headings", () => {
  const document = createLandingDocument();
  const hero = document.sections.find(({ type }) => type === "hero")!;
  const image = "https://example.com/serum.png";
  hero.items = [{ id: "serum", image, title: copy("Hydration", "ترطيب"), description: copy("Serum", "سيروم"),
    href: "/flexitol", label: copy("Explore", "تصفّح") }];
  document.sections = [hero];
  const view = render(mountLanding(document, "ar", false));
  const original = view.container.querySelector("#hero img:not(.lb-hero-backdrop)");
  expect(original).toHaveAttribute("src", image);
  expect(original?.closest("[dir]")).toHaveAttribute("dir", "rtl");
  expect(view.container.querySelector(".lb-hero-backdrop")).toHaveAttribute("aria-hidden", "true");
  expect(screen.getByRole("heading", { level: 1, name: "ترطيب" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: "سيروم" })).toBeInTheDocument();
  view.rerender(mountLanding(document, "en", false));
  expect(original?.closest("[dir]")).toHaveAttribute("dir", "ltr");
  expect(screen.getByRole("heading", { level: 1, name: "Hydration" })).toBeInTheDocument();
  expect(screen.getByRole("heading", { level: 2, name: "Serum" })).toBeInTheDocument();
  expect(screen.getByRole("link", { name: "Explore" })).toHaveAttribute("href", "/flexitol");
});

it("switches only the active artwork and backdrop at the measured 42rem boundary", async () => {
  const listeners = new Map<ResizeObserverCallback, Set<Element>>();
  class Observer {
    private targets = new Set<Element>();
    constructor(callback: ResizeObserverCallback) { listeners.set(callback, this.targets); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  }
  vi.stubGlobal("ResizeObserver", Observer);
  vi.stubGlobal("innerWidth", 1200);
  const root = document.documentElement;
  const previousFontSize = root.style.fontSize;
  root.style.fontSize = "20px";
  function resizeHero(width: number) {
    act(() => {
      for (const [notify, targets] of listeners) {
        if (!targets.size) continue;
        const box = [{ inlineSize: width, blockSize: 400 }];
        const bounds = { x: 0, y: 0, width, height: 400, top: 0, right: width, bottom: 400, left: 0 };
        const contentRect: ResizeObserverEntry["contentRect"] = { ...bounds, toJSON: () => ({ ...bounds }) };
        notify([...targets].map((target) => ({
          target, contentRect,
          contentBoxSize: box, borderBoxSize: box, devicePixelContentBoxSize: box,
        })), {} as ResizeObserver);
      }
    });
  }

  const doc = createLandingDocument();
  const hero = doc.sections.find(({ type }) => type === "hero")!;
  doc.sections = [hero];
  const desktop = "https://example.com/desktop.webp";
  const legacy = "https://example.com/legacy.webp";
  const mobile = "https://example.com/mobile.webp";
  const asset = "asset:00000000-0000-4000-8000-000000000007";
  const item = { id: "responsive", image: desktop, mobile: { image: asset }, href: "/flexitol",
    title: copy("Daily care", "عناية يومية"), label: copy("Explore care", "تصفّح العناية") };
  hero.items = [item, { id: "legacy", image: legacy, title: copy("Legacy", "شريحة سابقة") }];
  const resolve = vi.mocked(resolveLandingMedia).mockResolvedValue(mobile);
  try {
    const view = render(mountLanding(doc, "en", false));
    const section = view.container.querySelector("#hero")!;
    function expectArtwork(url: string) {
      expect([...section.querySelectorAll("img")].map((image) => image.getAttribute("src"))).toEqual([url, url]);
      expect(section.querySelector('img[aria-hidden="true"]')).toHaveAttribute("src", url);
    }

    resizeHero(841);
    expectArtwork(desktop);
    expect(resolve).not.toHaveBeenCalled();
    resizeHero(840);
    await waitFor(() => expectArtwork(mobile));
    expect(resolve).toHaveBeenCalledWith(asset);
    expect(within(section as HTMLElement).getByRole("link", { name: "Explore care" })).toHaveAttribute("href", "/flexitol");

    view.rerender(mountLanding(doc, "ar", false));
    expectArtwork(mobile);
    expect(screen.getByRole("heading", { level: 1, name: "عناية يومية" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "تصفّح العناية" })).toHaveAttribute("href", "/flexitol");
    fireEvent.click(screen.getByRole("button", { name: "الشريحة التالية" }));
    expectArtwork(legacy);
    resizeHero(841);
    fireEvent.click(screen.getByRole("button", { name: "الشريحة السابقة" }));
    expectArtwork(desktop);
  } finally {
    root.style.fontSize = previousFontSize;
  }
});

it("sizes the mobile hero with localized inactive copy without loading other media or duplicating controls", () => {
  const document = createLandingDocument();
  const hero = document.sections.find(({ type }) => type === "hero")!;
  document.sections = [hero];
  hero.items = [
    { id: "first", image: "https://example.com/one.png", title: copy("Care", "عناية"), href: "/flexitol" },
    { id: "second", productId: catalog.product.id, description: copy("Daily routine", "الروتين اليومي") },
    { id: "hidden", visible: false, title: copy("Hidden", "مخفي"), image: "https://example.com/three.png" },
  ];
  const view = render(mountLanding(document, "ar", false));
  const measurements = () => view.container.querySelectorAll(".lb-hero-measure");
  expect(measurements()).toHaveLength(1);
  expect(measurements()[0]).toHaveAttribute("aria-hidden", "true");
  expect(measurements()[0]).toHaveTextContent("بلسم الكعب");
  expect(measurements()[0]).toHaveTextContent("الروتين اليومي");
  expect(measurements()[0].querySelector("a, img, video, button, h1, h2")).toBeNull();
  view.rerender(mountLanding(document, "en", false));
  expect(measurements()[0]).toHaveTextContent("Heel Balm");
  fireEvent.click(screen.getByRole("button", { name: "Next slide" }));
  expect(screen.getByRole("heading", { level: 1, name: "Heel Balm" })).toBeInTheDocument();
  expect(measurements()[0]).toHaveTextContent("Care");
});

it("preserves a media-only slide without an overlay or duplicate image", () => {
  const document = createLandingDocument();
  const hero = document.sections.find(({ type }) => type === "hero")!;
  hero.items = [{ id: "poster", image: "https://example.com/poster.png" }];
  document.sections = [hero];
  const view = render(mountLanding(document, "en", false));
  expect(view.container.querySelectorAll(".lb-hero-media-only img")).toHaveLength(1);
  expect(view.container.querySelector(".lb-hero-copy")).toBeNull();
});

it("keeps uploaded media in the reserved media-only slot while the URL resolves", async () => {
  const document = createLandingDocument();
  const hero = document.sections.find(({ type }) => type === "hero")!;
  hero.items = [{ id: "poster", image: "asset:00000000-0000-0000-0000-000000000019" }];
  document.sections = [hero];
  vi.mocked(resolveLandingMedia).mockResolvedValueOnce("https://example.com/upload.png");
  const view = render(mountLanding(document, "en", false));
  const slot = view.container.querySelector(".lb-hero-media-only .lb-hero-media");
  expect(slot).toBeEmptyDOMElement();
  await waitFor(() => expect(slot?.querySelector("img")).toHaveAttribute("src", "https://example.com/upload.png"));
});

it.each([
  { lang: "en", reduced: false }, { lang: "ar", reduced: false },
  { lang: "en", reduced: true }, { lang: "ar", reduced: true },
] as const)("keeps whole localized copy and links available immediately ($lang, reduced=$reduced)", ({ lang, reduced }) => {
  vi.stubGlobal("matchMedia", (media: string) => ({
    matches: reduced && media === "(prefers-reduced-motion: reduce)", addEventListener: vi.fn(), removeEventListener: vi.fn(),
  }));
  const doc = createLandingDocument();
  const hero = doc.sections.find(({ type }) => type === "hero")!;
  doc.sections = [hero];
  hero.settings.interval = 3;
  const first = {
    id: "first", image: "https://example.com/first.webp", href: "/flexitol",
    title: copy("Daily 🇰🇼 care", "عِناية يومية 🇰🇼"),
    description: copy("Your routine 👩🏽‍⚕️", "روتينك 👩🏽‍⚕️"), label: copy("Explore care", "تصفّح العناية"),
  };
  const second = { id: "second", title: copy("Next hero", "الشريحة التالية") };
  hero.items = [first, second];
  vi.useFakeTimers();
  try {
    render(mountLanding(doc, lang, false));
    const title = screen.getByRole("heading", { level: 1, name: first.title[lang] });
    const subtitle = screen.getByRole("heading", { level: 2, name: first.description[lang] });
    const cta = screen.getByRole("link", { name: first.label[lang] });
    for (const [element, text] of [[title, first.title[lang]], [subtitle, first.description[lang]], [cta, first.label[lang]]] as const) {
      expect(element).toHaveTextContent(text);
      expect([...element.querySelectorAll('[aria-hidden="true"]')].some((node) => node.textContent?.trim())).toBe(false);
    }
    expect(cta).toHaveAttribute("href", first.href);
    if (reduced) {
      expect(screen.queryByRole("button", { name: lang === "ar" ? "إيقاف" : "Pause" })).not.toBeInTheDocument();
      act(() => vi.advanceTimersByTime(3000));
      expect(title).toBeInTheDocument();
      fireEvent.click(screen.getByRole("button", { name: lang === "ar" ? "الشريحة التالية" : "Next slide" }));
      expect(screen.getByRole("heading", { level: 1, name: second.title[lang] })).toBeInTheDocument();
    }
  } finally {
    vi.useRealTimers();
  }
});

it("leaves reading time before advancing and can pause the hero carousel", () => {
  vi.useFakeTimers();
  try {
    const document = createLandingDocument();
    const hero = document.sections.find(({ type }) => type === "hero")!;
    document.sections = [hero];
    hero.settings.interval = 3;
    hero.items = ["First product", "Second product"].map((name) => ({
      id: name, image: "https://example.com/test.png", title: copy(name, "عناية"), description: copy("Description", "وصف"),
    }));
    render(mountLanding(document, "en", false));
    act(() => vi.advanceTimersByTime(2200));
    expect(screen.getByRole("heading", { name: "First product" })).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(800));
    expect(screen.getByRole("heading", { name: "Second product" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Pause" }));
    act(() => vi.advanceTimersByTime(3000));
    expect(screen.getByRole("heading", { name: "Second product" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play" })).toHaveAttribute("aria-pressed", "true");
  } finally {
    vi.useRealTimers();
  }
});

it("applies the published item order and limit to the hero preview", () => {
  const document = createLandingDocument();
  const hero = document.sections.find(({ type }) => type === "hero")!;
  hero.settings.limit = 1;
  hero.items = [
    { id: "disabled", enabled: false, title: copy("Disabled slide", "") },
    { id: "visible", title: copy("Visible slide", "") },
    { id: "overflow", title: copy("Overflow slide", "") },
  ];
  document.sections = [hero];

  render(<MemoryRouter future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <I18nPreview lang="en" setLang={vi.fn()}><LandingPage document={document} preview /></I18nPreview>
  </MemoryRouter>);
  expect(screen.getByText("Visible slide")).toBeInTheDocument();
  expect(screen.queryByText("Disabled slide")).not.toBeInTheDocument();
  expect(screen.queryByText("Overflow slide")).not.toBeInTheDocument();
});

it.each([
  { type: "picks", overflow: "Overflow product", fallback: "No products are currently listed." },
  { type: "reviews", overflow: "Approved comment", fallback: "No published reviews yet." },
  { type: "recent", overflow: "Overflow product", fallback: "Heel Balm" },
] as const)("truncates $type items before catalog matching", ({ type, overflow, fallback }) => {
  const document = createLandingDocument();
  const section = document.sections.find((candidate) => candidate.type === type)!;
  document.sections = [section];
  section.settings = { ...section.settings, automatic: false, limit: 1 };
  section.items = [
    { id: "disabled", enabled: false },
    { id: "hidden", visible: false },
    { id: "unavailable", productId: "unavailable" },
    { id: "overflow", productId: catalog.product.id, title: copy("Overflow product", "") },
  ];
  if (type === "recent") rememberLandingProduct(catalog.product.id);

  const view = render(mountLanding(document, "en", type !== "recent"));
  const block = within(view.container.querySelector<HTMLElement>(`#${type}`)!);
  expect(block.getByText(fallback)).toBeVisible();
  expect(block.queryByText(overflow)).not.toBeInTheDocument();

  const expanded = { ...section, settings: { ...section.settings, limit: 2 } };
  view.rerender(mountLanding({ ...document, sections: [expanded] }, "en", type !== "recent"));
  expect(block.getByText(overflow)).toBeVisible();
});

it("keeps curated brands on one track in editor order, respecting hidden cards and the limit", () => {
  stubCarouselObservers();
  const document = createLandingDocument();
  const brands = document.sections.find((section) => section.type === "brands")!;
  brands.settings = { automatic: false, limit: 2, title: copy("Our brands", "ماركاتنا") };
  brands.items = ["kapiva", "hidden", "flexitol", "extra"].map((id) => ({
    id, visible: id !== "hidden", title: copy(id, id), href: `/${id}`,
  }));
  document.sections = [brands];
  const view = render(mountLanding(document, "ar", false));
  const region = screen.getByRole("region", { name: "ماركاتنا" });
  expect(region.querySelectorAll(".lb-brand-track > .lb-brand-slide > article")).toHaveLength(2);
  expect(within(region).getAllByRole("link").map((link) => link.getAttribute("href"))).toEqual(["/kapiva", "/flexitol"]);
  view.rerender(mountLanding(document, "ar", true));
  expect(view.container.querySelectorAll(".lb-brand-track a[aria-disabled=true]")).toHaveLength(2);
});

it.each(["categories", "needs", "brands", "finder", "picks", "arrivals", "deals"] as const)(
  "lets automatic %s supersede retained manual items",
  async (type) => {
    if (type === "brands") stubCarouselObservers();
    const document = createLandingDocument();
    const section = document.sections.find((candidate) => candidate.type === type)!;
    document.sections = [section];
    section.items = [{ id: "manual", title: copy("Manual selection", ""), productId: catalog.product.id }];
    const view = render(mountLanding(document, "en", false));
    expect(screen.queryByText("Manual selection")).not.toBeInTheDocument();
    const block = within(view.container.querySelector<HTMLElement>(`#${type}`)!);
    if (type === "categories" || type === "needs") {
      expect(block.getByRole("link", { name: "Skin care" })).toHaveAttribute("href", "/categories/skin");
    } else if (type === "brands") {
      const brand = block.getByRole("link", { name: "Flexitol" });
      expect(brand).toHaveAttribute("href", "/flexitol");
      expect(brand.parentElement).toHaveClass("lb-brand-slide");
      fireEvent.error(brand.querySelector("img")!);
      expect(brand.querySelector("img")).not.toBeVisible();
      expect(brand).toHaveAccessibleName("Flexitol");
    } else {
      if (type === "finder") fireEvent.change(block.getByRole("combobox"), { target: { value: "skin" } });
      expect(block.getByRole("heading", { name: "Heel Balm" })).toBeInTheDocument();
    }
    view.rerender(mountLanding({ ...document, sections: [{ ...section, settings: { automatic: false } }] }, "en", false));
    expect(await block.findByRole("heading", { name: "Manual selection" })).toBeInTheDocument();
  },
);

it("routes storefront links and keeps legal details visible in an inert draft preview", async () => {
  const document = createLandingDocument();
  document.sections = document.sections.slice(0, 1);
  const { unmount } = render(mountLanding(document, "en", false));
  const header = within(screen.getByRole("banner"));
  const footer = within(screen.getByRole("contentinfo"));
  expect(header.getByRole("link", { name: "Shop by category" })).toHaveAttribute("href", "#categories");
  expect(footer.getByRole("link", { name: /on Instagram/ })).toHaveAttribute("href", "https://www.instagram.com/curemedkw/");
  expect(footer.getByText(/COS-2026-0010/)).toBeVisible();
  expect(header.queryByRole("link", { name: "About us" })).toBeNull();
  expect(header.queryByRole("link", { name: "Contact" })).toBeNull();
  const headerRelease = header.getByRole("link", { name: "Releases & Sales" });
  expect(headerRelease).toHaveClass("release-link");
  expect(headerRelease).not.toHaveClass("lb-nav-link");
  expect(headerRelease).toHaveAttribute("href", "/releases-sales");
  fireEvent.click(footer.getByRole("link", { name: "About us" }));
  expect(await screen.findByText("/about")).toBeVisible();
  expect(footer.getAllByRole("link").filter((l) => /\/about\/?$/i.test(l.getAttribute("href") ?? ""))).toHaveLength(1);
  fireEvent.click(footer.getByRole("link", { name: "Contact" }));
  expect(await screen.findByText("/contact")).toBeVisible();
  fireEvent.click(footer.getByRole("link", { name: "Privacy Policy" }));
  expect(await screen.findByText("/privacy-policy")).toBeVisible();
  fireEvent.click(footer.getByRole("link", { name: "Terms of Service" }));
  expect(await screen.findByText("/terms-of-service")).toBeVisible();
  unmount();

  const preview = render(mountLanding(document, "en", true));
  const links = [...preview.container.querySelectorAll(".lb-frame a[href]")];
  expect(links.length).toBeGreaterThan(0);
  expect(links.every((link) => link.getAttribute("href")?.startsWith("#"))).toBe(true);
  const previewFooter = within(screen.getByRole("contentinfo"));
  expect(previewFooter.getByText(/COS-2026-0010/)).toBeVisible();
  const terms = previewFooter.getByText("Terms of Service");
  expect(terms).toHaveAttribute("aria-disabled", "true");
  fireEvent.click(terms);
  expect(screen.getByLabelText("Current route")).toHaveTextContent("/admin/landing/homepage");
});

it("uses approved reviews and session history regardless of legacy toggle values", () => {
  const document = createLandingDocument();
  document.sections = document.sections.filter(({ type }) => type === "reviews" || type === "recent");
  document.sections.forEach((section) => { section.settings.automatic = false; });
  document.sections[1].items = [{ id: "unvisited", productId: "another-product", title: copy("Never visited", "") }];
  rememberLandingProduct("unavailable");
  rememberLandingProduct(catalog.product.id);
  const view = render(mountLanding(document, "en", false));
  expect(screen.getByText("Approved comment")).toBeVisible();
  expect(screen.queryByText("Pending comment")).not.toBeInTheDocument();
  const recents = within(view.container.querySelector<HTMLElement>("#recent")!);
  expect(recents.getByRole("heading", { name: "Heel Balm" })).toBeVisible();
  expect(recents.queryByText("Never visited")).not.toBeInTheDocument();

  const reviews = { ...document.sections[0], items: [{ id: "filter", productId: "another-product" }] };
  view.rerender(mountLanding({ ...document, sections: [reviews, document.sections[1]] }, "en", false));
  expect(screen.queryByText("Approved comment")).not.toBeInTheDocument();
  fireEvent.click(recents.getByRole("button", { name: "Clear history" }));
  expect(recents.queryByRole("heading", { name: "Heel Balm" })).not.toBeInTheDocument();
  expect(readLandingRecents()).toEqual([]);

  rememberLandingProduct(catalog.product.id);
  view.rerender(mountLanding(document, "en", true));
  expect(screen.getByText("Products you open during this visit will appear here.")).toBeVisible();
  expect(screen.queryByRole("button", { name: "Clear history" })).not.toBeInTheDocument();
  expect(readLandingRecents()).toEqual([catalog.product.id]);
});

const LOGO_CASES = (["en", "ar"] as const).flatMap((lang) =>
  ([false, true] as const).flatMap((preview) =>
    ([true, false] as const).flatMap((headerShow) =>
      ([true, false] as const).map((footerShow) => ({
        lang,
        preview,
        headerShow,
        footerShow,
      })),
    ),
  ),
);

it.each(LOGO_CASES)(
  "unifies store identity and ignores legacy logos (lang=$lang, preview=$preview, header=$headerShow, footer=$footerShow)",
  async ({ lang, preview, headerShow, footerShow }) => {
    const resolveMedia = vi.mocked(resolveLandingMedia);
    const sectionAsset = "asset:00000000-0000-4000-8000-000000000099";
    resolveMedia.mockResolvedValue("https://cdn.example.com/section-hero.png");
    catalog.siteLogo = SITE_LOGO;
    catalog.removeBg = true;

    const doc = createLandingDocument();
    doc.header = { ...doc.header, showLogo: headerShow, logo: LEGACY_HEADER_LOGO, variant: "compact" };
    doc.footer = { ...doc.footer, showLogo: footerShow, logo: LEGACY_FOOTER_LOGO, variant: "compact" };
    const hero = doc.sections.find((s) => s.type === "hero")!;
    hero.items = [{ id: "hero-1", image: sectionAsset, title: copy("Hero", "بطل") }];
    doc.sections = [hero];

    const routeStart = preview ? "/admin/landing/homepage" : "/curemed";
    const { container } = render(mountLanding(doc, lang, preview));
    expect(container.querySelector(".lb-frame")).toHaveAttribute("dir", lang === "ar" ? "rtl" : "ltr");

    // Section media still resolves, legacy header/footer logos must NEVER be resolved.
    await waitFor(() => expect(resolveMedia).toHaveBeenCalledWith(sectionAsset));
    expect(resolveMedia).not.toHaveBeenCalledWith(LEGACY_HEADER_LOGO);
    expect(resolveMedia).not.toHaveBeenCalledWith(LEGACY_FOOTER_LOGO);

    const checkSlot = (region: HTMLElement, showLogo: boolean) => {
      const scoped = within(region);
      if (showLogo) {
        const img = scoped.getByRole("img", { name: "CureMed" });
        expect(img).toHaveAttribute("src", SITE_LOGO);
        expect(img).toHaveClass("brand-logo-img", "brand-logo-img--remove-white");
        expect(img).not.toHaveAttribute("src", LEGACY_FOOTER_LOGO);
        const anchor = img.closest("a");
        expect(anchor).not.toBeNull();
        if (preview) {
          expect(anchor).toHaveAttribute("aria-disabled", "true");
          expect(anchor).not.toHaveAttribute("href");
          fireEvent.click(anchor!);
          expect(screen.getByLabelText("Current route")).toHaveTextContent(routeStart);
        } else {
          expect(anchor).toHaveAttribute("href", "/curemed");
        }
      } else {
        expect(scoped.queryByRole("img", { name: "CureMed" })).not.toBeInTheDocument();
        const textEl = scoped.getByText("CureMed");
        const anchor = textEl.closest("a");
        expect(anchor).not.toBeNull();
        if (preview) {
          expect(anchor).toHaveAttribute("aria-disabled", "true");
          expect(anchor).not.toHaveAttribute("href");
          fireEvent.click(anchor!);
          expect(screen.getByLabelText("Current route")).toHaveTextContent(routeStart);
        } else {
          expect(anchor).toHaveAttribute("href", "/curemed");
        }
      }
    };

    checkSlot(screen.getByRole("banner"), headerShow);
    checkSlot(screen.getByRole("contentinfo"), footerShow);
  },
);

it("treats omitted showLogo flags as visible CureMed image with defaultLogo fallback", () => {
  catalog.siteLogo = "   ";
  const doc = createLandingDocument();
  doc.header = { ...doc.header, logo: LEGACY_HEADER_LOGO, variant: "stacked" };
  delete (doc.header as Partial<typeof doc.header>).showLogo;
  doc.footer = { ...doc.footer, logo: LEGACY_FOOTER_LOGO, variant: "columns" };
  delete (doc.footer as Partial<typeof doc.footer>).showLogo;
  doc.sections = [];

  render(mountLanding(doc, "en", false));
  for (const role of ["banner", "contentinfo"] as const) {
    const img = within(screen.getByRole(role)).getByRole("img", { name: "CureMed" });
    expect(img).toHaveAttribute("src", defaultLogo);
  }
});

it("keeps automatic and manual landing brand cards independent of the store logo", () => {
  stubCarouselObservers();
  catalog.siteLogo = SITE_LOGO;
  const doc = createLandingDocument();
  const brands = doc.sections.find((s) => s.type === "brands")!;
  doc.sections = [brands];

  const autoView = render(mountLanding(doc, "ar", false));
  const autoBlock = within(autoView.container.querySelector<HTMLElement>("#brands")!);
  const firstBrand = BRAND_LIST[0];
  const autoLink = autoBlock.getByRole("link", { name: firstBrand.nameAr });
  expect(autoLink).toHaveAttribute("href", `/${firstBrand.slug}`);
  const autoImg = autoLink.querySelector("img");
  expect(autoImg).toHaveAttribute("alt", "");
  expect(autoImg).toHaveAttribute("src", firstBrand.logo);
  expect(autoImg).not.toHaveAttribute("src", SITE_LOGO);
  autoView.unmount();

  brands.settings = { automatic: false, limit: 2 };
  brands.items = [{ id: "manual-brand", title: copy("Partner Name", "اسم الشريك"), image: "https://cdn.example.com/manual-brand.png", href: "/flexitol" }];
  const manualView = render(mountLanding(doc, "en", true));
  const manualAnchor = manualView.container.querySelector("#brands a");
  expect(manualAnchor).toHaveAttribute("aria-disabled", "true");
  expect(manualAnchor).not.toHaveAttribute("href");
  expect(manualView.container.querySelector("#brands img")).toHaveAttribute("src", "https://cdn.example.com/manual-brand.png");
});

it("suppresses normalized /about, /contact and duplicate plain /releases-sales in header, keeps footer links without duplicates, and respects showMenu:false", () => {
  const doc = createLandingDocument();
  doc.sections = [];
  doc.header = {
    ...doc.header,
    showMenu: true,
    links: [
      { id: "a1", enabled: true, title: copy("About Old", "عن قديم"), href: "https://WWW.curemedkw.com/About/?ref=1#top" },
      { id: "c1", enabled: true, title: copy("Contact Old", "تواصل قديم"), href: "/CONTACT/" },
      { id: "r1", enabled: true, title: copy("Dup Release", "مكرر"), href: "/releases-sales/" },
      { id: "r2", enabled: true, title: copy("Filtered Release", "مصفى"), href: "/releases-sales?brand=flexitol" },
      { id: "port", enabled: true, title: copy("Port Link", "منفذ"), href: "https://curemedkw.com:8443/about" },
    ],
  };
  doc.footer = {
    ...doc.footer,
    links: [
      { id: "fa", enabled: true, title: copy("Company Info", "معلومات الشركة"), href: "https://curemedkw.com/about/" },
    ],
  };
  const snapshot = JSON.stringify(doc);
  const view = render(mountLanding(doc, "en", false));
  const header = within(screen.getByRole("banner"));
  expect(header.queryByRole("link", { name: "About Old" })).toBeNull();
  expect(header.queryByRole("link", { name: "Contact Old" })).toBeNull();
  expect(header.queryByRole("link", { name: "Dup Release" })).toBeNull();
  expect(header.getAllByRole("link", { name: "Releases & Sales" })).toHaveLength(1);
  expect(header.getByRole("link", { name: "Filtered Release" })).toHaveAttribute("href", "/releases-sales?brand=flexitol");
  expect(header.getByRole("link", { name: "Port Link" })).toHaveAttribute("href", "https://curemedkw.com:8443/about");

  const footer = within(screen.getByRole("contentinfo"));
  expect(footer.getAllByRole("link").filter((l) => /\/about\/?$/i.test(l.getAttribute("href") ?? ""))).toHaveLength(1);
  expect(footer.getByRole("link", { name: "Contact" })).toHaveAttribute("href", "/contact");
  expect(JSON.stringify(doc)).toBe(snapshot);

  // Empty custom links still render .release-link once when showMenu is true
  doc.header = { ...doc.header, showMenu: true, links: [] };
  view.rerender(mountLanding(doc, "en", false));
  expect(within(screen.getByRole("banner")).getAllByRole("link", { name: "Releases & Sales" })).toHaveLength(1);

  // showMenu: false stays hidden
  doc.header = { ...doc.header, showMenu: false, links: [] };
  view.rerender(mountLanding(doc, "en", false));
  expect(within(screen.getByRole("banner")).queryByRole("link", { name: "Releases & Sales" })).toBeNull();
});

it("renders Offer badge inside .lb-product-copy outside media trigger for selected landing product cards (T027)", () => {
  catalog.product.isOfferRelease = true;
  const { container } = renderLanding("en", false);
  const copyBlock = container.querySelector("#picks .lb-product-copy") as HTMLElement;
  const mediaBtn = container.querySelector("#picks .lb-product-media") as HTMLElement;
  expect(within(copyBlock).getByText("Offer")).toHaveClass("bg-red-700", "text-white");
  expect(within(mediaBtn).queryByText("Offer")).toBeNull();
  expect(copyBlock.firstElementChild).toHaveTextContent("Offer");
});
