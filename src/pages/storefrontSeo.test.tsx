import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import defaultLogo from "@/assets/curemed-logo.png";
import { BRANDS } from "@/lib/brands";
import { absoluteImageUrl, absoluteUrl } from "@/lib/siteSeo";
import BrandPage from "@/pages/BrandPage";
import { I18nPreview } from "@/lib/i18n";
import { HelmetProvider } from "react-helmet-async";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import ProductDetail from "@/pages/ProductDetail";
import CategoryPage from "@/pages/CategoryPage";
import ReleasesSales from "@/pages/ReleasesSales";

type Q<T> = { data?: T; isLoading: boolean; isError: boolean; isSuccess: boolean };
const ok = <T,>(data: T): Q<T> => ({ data, isLoading: false, isError: false, isSuccess: true });
const failed = <T,>(): Q<T> => ({ data: undefined, isLoading: false, isError: true, isSuccess: false });

const state = vi.hoisted(() => ({
  product: undefined as unknown,
  visibility: undefined as unknown,
  ecommerce: undefined as unknown,
  autoplay: undefined as unknown,
  category: undefined as unknown,
  related: [] as unknown[],
  siteLogo: "" as string,
  removeBg: false,
  brandHeaderLogo: "" as string,
  brandCardLogo: "" as string,
}));

vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/site/ProductReviews", () => ({ ProductReviews: () => null }));
vi.mock("@/components/site/AddToCartButton", () => ({ AddToCartButton: () => null }));
vi.mock("@/components/site/ImageZoom", () => ({
  ImageZoom: ({ src, alt }: { src: string; alt: string }) => <img src={src} alt={alt} />,
}));
vi.mock("@/components/site/ProductCard", () => ({ ProductCard: () => null }));
vi.mock("@/components/site/SubcategoryCarousel", () => ({ SubcategoryCarousel: () => null }));
vi.mock("@/components/site/HeroSlider", () => ({ HeroSlider: () => null }));
vi.mock("@/components/site/CategoryCarousel", () => ({ CategoryCarousel: () => null }));
vi.mock("@/components/site/AutoCarousel", () => ({ AutoCarousel: () => null }));
vi.mock("@/components/site/Testimonials", () => ({ Testimonials: () => null }));
vi.mock("@/components/site/FAQ", () => ({ FAQ: () => null }));
vi.mock("@/components/site/ContactSection", () => ({ ContactSection: () => null }));
vi.mock("@/components/site/Newsletter", () => ({ Newsletter: () => null }));
vi.mock("@/lib/admin", () => ({ useAdminSession: () => ({ isAdmin: false }) }));
vi.mock("@/lib/db", () => ({
  useProduct: () => state.product,
  useProductsByBrand: () => ({ data: state.related, isPending: false, isLoadingError: false }),
  usePriceVisibility: () => state.visibility,
  useEcommerceGates: () => ({ canAddToCart: true }),
  useSiteSetting: (key: string) => key === "product_gallery_autoplay" ? state.autoplay : state.ecommerce,
  useCategoryBySlug: () => state.category,
  useProductsByCategory: () => ({ data: [baseProduct], isSuccess: true }),
  useOfferReleaseProducts: () => ({ data: [{ ...baseProduct, isOfferRelease: true }], isPending: false, isError: false, isLoadingError: false, isSuccess: true, refetch: vi.fn() }),
  useCategories: () => ({ data: [] }),
  useBrandingLogo: () => ({ data: state.siteLogo, isLoading: false, isPending: false, isError: false }),
  useBrandingLogoRemoveBg: () => ({ data: state.removeBg, isLoading: false, isPending: false, isError: false }),
  useBrandingBrandLogo: () => ({ data: state.brandHeaderLogo, isLoading: false, isPending: false, isError: false }),
  useBrandingBrandCardLogo: () => ({ data: state.brandCardLogo, isLoading: false, isPending: false, isError: false }),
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
  isOfferRelease: false,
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
  state.autoplay = ok(true);
  state.category = ok({ id: "c1", slug: "skin", nameEn: "Skin", nameAr: "", parentId: null, isActive: true, sortOrder: 0 });
  state.related = [];
  state.siteLogo = "";
  state.removeBg = false;
  state.brandHeaderLogo = "";
  state.brandCardLogo = "";
});

describe("Product hero autoplay", () => {
  beforeEach(() => { sessionStorage.clear(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); sessionStorage.clear(); });
  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  const cases = [
    ["kapiva", "", ".aspect-square > img"],
    ["kapiva", "gold_landing", "#overview .aspect-square > img"],
    ["flexitol", "flexitol_aqua", ".fx-art img"],
    ["flexitol", "flexitol_routine", ".fx-art img"],
    ["flexitol", "flexitol_quick", ".fx-art img"],
    ["abc", "abc_botanical", ".fx-art img"],
    ["kapiva", "kapiva_peaks", ".kp-main > img"],
    ["kapiva", "kapiva_routine", ".fx-art img"],
    ["kapiva", "kapiva_quick", ".fx-art img"],
    ...["hartington", "phytophar", "lafes", "hualunhongli"].flatMap(brand =>
      ["showcase", "routine", "quick"].map(style => [brand, brand + "_" + style, ".fx-art img"])),
  ];
  for (const lang of ["ar", "en"] as const) {
    it.each(cases)(lang + " loops %s %s starting with the layout's own image", (brand, landingTheme, selector) => {
      const path = brand === "abc" ? "australian-bodycare" : brand;
      state.product = ok({ ...baseProduct, brand, landingTheme, landingAssets: {}, usage: "",
        mainImage: "/pack", gallery: ["/pack", "/side", "/back"] });
      const { container } = renderAt("/" + path + "/product/rich-cream",
        <I18nPreview lang={lang} setLang={() => {}}><ProductDetail /></I18nPreview>, PRODUCT_ROUTE);
      const photo = () => container.querySelector(selector)?.getAttribute("src");
      const order = ["flexitol_routine", "kapiva_routine"].includes(landingTheme)
        ? ["/side", "/back", "/pack"] : ["/pack", "/side", "/back"];
      expect(photo()).toBe(order[0]);
      advance(3999);
      expect(photo()).toBe(order[0]);
      advance(1);
      expect(photo()).toBe(order[1]);
      advance(4000);
      expect(photo()).toBe(order[2]);
      advance(4000);
      expect(photo()).toBe(order[0]);
      expect(screen.getByRole("button", { name: lang === "ar" ? /إيقاف عرض/ : /Pause product/ })).toBeEnabled();
    });
  }
  it.each([
    [undefined, null, false], [false, null, false], [false, true, true],
    [true, false, false], [true, null, true], [undefined, true, true],
  ] as const)("global %s, override %s, plays %s", (global, galleryAutoplay, play) => {
    state.autoplay = { data: global };
    state.product = ok({ ...baseProduct, gallery: ["/side"], galleryAutoplay });
    const { container } = visit(baseProduct.slug);
    advance(4000);
    expect(container.querySelector(".aspect-square > img")).toHaveAttribute("src", play ? "/side" : baseProduct.mainImage);
  });
  it.each([["abc", "abc_botanical", ".fx-art img"], ["kapiva", "kapiva_peaks", ".kp-main img"]])(
    "skips a failed image in %s and stops at one", (brand, landingTheme, selector) => {
      state.product = ok({ ...baseProduct, brand, landingTheme, landingAssets: {}, usage: "", gallery: ["/bad", "/good"] });
      const path = brand === "abc" ? "australian-bodycare" : brand;
      const { container } = renderAt("/" + path + "/product/rich-cream", <ProductDetail />, PRODUCT_ROUTE);
      fireEvent.error(container.querySelector('img[src="/bad"]')!);
      advance(4000);
      expect(container.querySelector(selector)).toHaveAttribute("src", "/good");
      fireEvent.error(container.querySelector(selector)!);
      advance(4000);
      expect(container.querySelector(selector)).toHaveAttribute("src", baseProduct.mainImage);
      expect(container.querySelector(".gallery-playback")).toBeNull();
    });
});

describe("ProductDetail SEO", () => {
  it("formats Kapiva headings and lists on the default page", () => {
    state.product = ok({ ...baseProduct, longDescription: "## Overview\n- **Pack size**" });
    visit(baseProduct.slug);
    expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByText("Pack size").closest("li")).toBeInTheDocument();
  });

  it("starts the Kapiva routine on the cover when it is also the main photo", () => {
    state.product = ok({ ...baseProduct, landingTheme: "kapiva_routine", gallery: ["/back"],
      landingAssets: { hero: [baseProduct.mainImage] } });
    const { container } = visit(baseProduct.slug);
    expect(container.querySelector(".fx-art img")).toHaveAttribute("src", baseProduct.mainImage);
    expect(container.querySelector(".fx-medallion")).toBeNull();
  });

  it.each(["routine", "quick"])("keeps uncaptioned Kapiva %s photos in the gallery only", variant => {
    state.product = ok({ ...baseProduct, landingTheme: "kapiva_" + variant,
      benefits: [], landingAssets: { benefits: ["/first", "/second"] } });
    const { container } = visit(baseProduct.slug);
    const root = container.querySelector(".fx-shop--" + variant + "[data-kapiva]")!;
    expect(root.querySelector(".fx-thumb img[src='/first']")).toBeInTheDocument();
    expect(root.querySelector(".fx-thumb img[src='/second']")).toBeInTheDocument();
    expect(root.querySelector("#benefits, .fx-tile, .fx-chapter")).toBeNull();
  });

  it.each(["routine", "quick"])("uses the Kapiva cover, original pack and shared %s layout", variant => {
    state.product = ok({ ...baseProduct, landingTheme: "kapiva_" + variant,
      landingAssets: { hero: ["/cover"], benefits: ["/benefit", "/extra"], highlights: ["/feature"],
        howToUse: ["/step"], ingredients: ["/formula"] },
      benefits: ["Benefit"], usage: "Directions", ingredients: ["Ingredient"],
    });
    const { container } = visit(baseProduct.slug);
    const root = container.querySelector(".fx-shop--" + variant + "[data-kapiva]")!;
    expect(root.querySelector(".fx-art img")).toHaveAttribute("src", "/cover");
    expect(root.querySelector(".fx-thumb img[src='/extra']")).toBeInTheDocument();
    expect(root.querySelectorAll(".fx-tile")).toHaveLength(1);
    expect(root.querySelector("#highlights img")).toHaveAttribute("src", "/feature");
    expect(root.querySelector("#ingredients img")).toHaveAttribute("src", "/formula");
    expect(root.querySelector("#usage img")).toHaveAttribute("src", "/step");
    if (variant === "routine") {
      expect(root.querySelector(".fx-medallion img")).toHaveAttribute("src", baseProduct.mainImage);
      expect(root.querySelector("#usage")!.compareDocumentPosition(root.querySelector("#benefits")!))
        .toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    } else {
      expect(root.querySelector("#usage summary")).toBeInTheDocument();
      expect(root.querySelector("#ingredients summary")).toBeInTheDocument();
    }
  });

  it("uses the serum campaign in both crops and retains the original image on selection", () => {
    const slug = "australian-body-care-squalane-serum-30ml";
    state.product = ok({ ...baseProduct, brand: "abc", slug, landingTheme: "abc_botanical", landingAssets: {} });
    const { container } = renderAt(`/australian-bodycare/product/${slug}`, <ProductDetail />, PRODUCT_ROUTE);
    const shop = container.querySelector(".fx-shop--botanical")!;
    expect(shop).toHaveAttribute("data-abc-tone", "copper");
    const shot = `/landing/abc-botanical/${slug}.webp`;
    expect(shop.querySelector(".fx-cover img")).toHaveAttribute("src", shot);
    expect(shop.querySelector(".abc-closing img")).toHaveAttribute("src", shot);
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(shop.querySelector(".fx-art img")).toHaveAttribute("src", baseProduct.mainImage);
    expect(shop.querySelector(".fx-cover")).toBeNull();
  });

  it("shows the ABC wash cover first, preserves the real pack in the gallery and keeps SEO product-specific", async () => {
    const slug = "australian-body-care-tea-tree-oil-body-wash-500ml";
    state.product = ok({
      ...baseProduct, slug, brand: "abc", landingTheme: "abc_botanical", landingAssets: {},
      name: "Body Wash 500ml", size: "", gallery: [baseProduct.mainImage, "/back.jpg"],
    });
    const path = `/australian-bodycare/product/${slug}`;
    const { container } = renderAt(path, <ProductDetail />, PRODUCT_ROUTE);
    const root = container.querySelector(".fx-shop--botanical")!;
    expect(root.querySelector(".fx-art img")).toHaveAttribute("src", "/landing/abc-body-wash-500ml/botanical.jpg");
    expect(root.querySelector(".fx-seal")).toHaveTextContent("500ml");
    expect(root.querySelectorAll(".fx-thumb")).toHaveLength(6);
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(root.querySelector(".fx-art img")).toHaveAttribute("src", baseProduct.mainImage);
    fireEvent.click(screen.getByRole("button", { name: "Image 3" }));
    expect(root.querySelector(".fx-art img")).toHaveAttribute("src", "/back.jpg");
    expect(root.querySelector(".abc-closing img")).toHaveAttribute("src", "/landing/abc-body-wash-500ml/closing.jpg");
    await waitFor(() => expect(head().canonical).toBe("https://curemedkw.com" + path));
    expect(head().ld).not.toContain("/landing/abc-body-wash");
  });

  it("omits unavailable gallery controls and price on an ABC item with one photo and a hidden price", () => {
    state.product = ok({ ...baseProduct, brand: "abc", landingTheme: "abc_botanical", landingAssets: {} });
    state.visibility = { data: { global: false, brands: { abc: true } } };
    const { container } = renderAt("/australian-bodycare/product/rich-cream", <ProductDetail />, PRODUCT_ROUTE);
    expect(container.querySelector(".fx-shop--botanical .fx-art img")).toHaveAttribute("src", baseProduct.mainImage);
    expect(container.querySelector(".fx-thumbs, .abc-next, .abc-quantity, .abc-closing, #usage, #benefits")).toBeNull();
    expect(container.textContent).not.toContain("4.50");
  });

  it.each(["flexitol_aqua", "flexitol_routine", "flexitol_quick"])(
    "includes the six Heel Balm assets with the packshot in %s",
    (landingTheme) => {
      state.product = ok({
        ...baseProduct, slug: "heel-balm", brand: "flexitol", landingTheme, landingAssets: {},
        usage: "", gallery: [baseProduct.mainImage],
      });
      const { container } = renderAt("/flexitol/product/heel-balm", <ProductDetail />, PRODUCT_ROUTE);
      const thumbs = screen.getByRole("group", { name: "Product images" }).querySelectorAll("button");
      expect(thumbs).toHaveLength(7);
      expect(container.querySelector("#usage img")).toHaveAttribute("src", "/landing/flexitol-heel-balm/howToUse.jpg");
      fireEvent.click(thumbs[6]);
      expect(thumbs[6]).toHaveAttribute("aria-pressed", "true");
      expect(container.querySelector(".fx-art img")).toHaveAttribute("src", "/landing/flexitol-heel-balm/ingredients.jpg");
    },
  );

  it.each(["flexitol_aqua", "flexitol_routine", "flexitol_quick"])(
    "keeps the product canonical and suppresses hidden prices for %s",
    async (landingTheme) => {
      state.product = ok({
        ...baseProduct, brand: "flexitol", landingTheme, landingAssets: {},
        usage: "", shortDescription: "", longDescription: "## Overview\n- **Skin care**",
      });
      state.visibility = { data: { global: false, brands: { flexitol: true } } };
      const { container } = renderAt("/flexitol/product/rich-cream", <ProductDetail />, PRODUCT_ROUTE);
      await waitFor(() => expect(head().canonical).toBe("https://curemedkw.com/flexitol/product/rich-cream"));
      expect(JSON.parse(head().ld).description).toBe("Overview Skin care");
      expect(JSON.parse(head().ld)).not.toHaveProperty("offers");
      expect(container.textContent).not.toContain("4.50");
      expect(container.querySelectorAll("h1")).toHaveLength(1);
      expect(container.querySelector("li strong")).toHaveTextContent("Skin care");
    },
  );

  it("falls back to the classic page for a misplaced Flexitol style on another brand", () => {
    state.product = ok({ ...baseProduct, landingTheme: "flexitol_aqua", usage: "" });
    visit("rich-cream");
    expect(screen.getByText(baseProduct.sku)).toBeInTheDocument();
    expect(screen.getByText(baseProduct.longDescription)).toBeInTheDocument();
  });

  it.each(["flexitol_aqua", "flexitol_routine", "flexitol_quick"])(
    "uses only the current product's artwork in %s after switching products",
    (landingTheme) => {
      const product = {
        ...baseProduct, brand: "flexitol", usage: "", landingTheme,
        mainImage: "/first/pack.webp", gallery: ["/first/side.webp"],
        landingAssets: { highlights: ["/first/banner.webp"] },
      };
      const page = () => (
        <HelmetProvider>
          <MemoryRouter initialEntries={["/flexitol/product/rich-cream"]}>
            <Routes><Route path={PRODUCT_ROUTE} element={<ProductDetail />} /></Routes>
          </MemoryRouter>
        </HelmetProvider>
      );
      state.product = ok(product);
      const { container, rerender } = render(page());
      expect(container.querySelector('img[src="/first/pack.webp"]')).toBeInTheDocument();
      expect(container.innerHTML).toContain("/first/banner.webp");
      state.product = ok({
        ...product, id: "second", mainImage: "/second/pack.webp", gallery: [], landingAssets: {},
      });
      rerender(page());
      expect(container.innerHTML).not.toContain("/first/");
      expect(container.querySelector('img[src="/second/pack.webp"]')).toBeInTheDocument();
    },
  );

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
    await waitFor(() => expect(head().canonical).toBe("https://curemedkw.com/kapiva/product/rich-cream"));
    expect(head().robots).toBeUndefined();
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

describe("gold_landing sticky store logo", () => {
  it.each(["en", "ar"] as const)("uses the CureMed site logo and retains section/partner links (%s)", (lang) => {
    const siteLogo = "https://cdn.example.com/curemed-sticky.png";
    state.siteLogo = `  ${siteLogo}  `;
    state.removeBg = true;
    state.brandHeaderLogo = "https://cdn.example.com/legacy-kapiva-header.png";
    state.product = ok({ ...baseProduct, brand: "kapiva", landingTheme: "gold_landing", landingAssets: {} });
    state.related = [{ ...baseProduct, id: "rel-1", slug: "related-item", name: "Related Item" }];

    const { container } = renderAt(
      "/kapiva/product/rich-cream",
      <I18nPreview lang={lang} setLang={() => {}}><ProductDetail /></I18nPreview>,
      PRODUCT_ROUTE,
    );

    const sticky = container.querySelector(".sticky") as HTMLElement;
    const scopedSticky = within(sticky);
    const homeLink = scopedSticky.getByRole("link", { name: "CureMed" });
    expect(homeLink).toHaveAttribute("href", "/curemed");
    const stickyImg = within(homeLink).getByRole("img", { name: "CureMed" });
    expect(stickyImg).toHaveAttribute("src", siteLogo);
    expect(stickyImg).toHaveClass("brand-logo-img", "brand-logo-img--remove-white");
    expect(sticky.querySelector('a[href="#overview"]')).toBeInTheDocument();
    expect(sticky.querySelector('a[href="#reviews"]')).toBeInTheDocument();

    const partnerLink = container.querySelector('a[href="/kapiva"]');
    expect(partnerLink).toBeInTheDocument();
  });

  it("falls back to defaultLogo on gold_landing when site logo is blank", () => {
    state.siteLogo = "   ";
    state.product = ok({ ...baseProduct, brand: "kapiva", landingTheme: "gold_landing", landingAssets: {} });

    const { container } = renderAt("/kapiva/product/rich-cream", <ProductDetail />, PRODUCT_ROUTE);
    const sticky = within(container.querySelector(".sticky") as HTMLElement);
    expect(sticky.getByRole("img", { name: "CureMed" })).toHaveAttribute("src", defaultLogo);
  });
});

describe("BrandPage SEO", () => {
  it.each(["en", "ar"] as const)("preserves Brand catalog logo and Product brand attribution (%s)", async (lang) => {
    state.siteLogo = "https://cdn.example.com/curemed-store.png";
    state.brandCardLogo = "https://cdn.example.com/kapiva-card.png";
    const meta = BRANDS.kapiva;

    renderAt(
      `/${meta.slug}`,
      <I18nPreview lang={lang} setLang={() => {}}><BrandPage /></I18nPreview>,
      "/:brand",
    );

    await waitFor(() => expect(head().canonical).toBe(absoluteUrl(`/${meta.slug}`)));
    const brandLd = JSON.parse(head().ld);
    expect(brandLd).toMatchObject({
      "@type": "Brand",
      name: meta.name,
      url: absoluteUrl(`/${meta.slug}`),
      logo: absoluteImageUrl(meta.logo),
    });
    expect(brandLd.logo).not.toBe(state.siteLogo);
    expect(brandLd.logo).not.toBe(state.brandCardLogo);
  });

  it("preserves actual manufacturer brand.name and product images in Product JSON-LD", async () => {
    state.siteLogo = "https://cdn.example.com/curemed-store.png";
    state.product = ok({ ...baseProduct, brand: "kapiva", mainImage: "https://cdn.example.com/prod-a.jpg" });
    visit(baseProduct.slug);
    await waitFor(() => expect(head().ld).not.toBe(""));
    const ld = JSON.parse(head().ld);
    expect(ld.brand?.name).toBe(BRANDS.kapiva.name);
    expect(ld.image).toEqual(["https://cdn.example.com/prod-a.jpg"]);
  });
});

describe("Releases & Sales SEO & product badge / discount guards (T015 + T029)", () => {
  it("updates localized title/meta on language switch and keeps canonical/og:image on /releases-sales", async () => {
    const view = renderAt(
      "/releases-sales",
      <I18nPreview lang="en" setLang={() => {}}><ReleasesSales /></I18nPreview>,
      "/releases-sales",
    );
    await waitFor(() => {
      expect(head().canonical).toBe("https://curemedkw.com/releases-sales");
      expect(document.head.querySelector('meta[property="og:image"]')?.getAttribute("content")).toBe("https://curemedkw.com/favicon.png");
      expect(document.title).toContain("Releases & Sales");
    });

    view.rerender(
      <HelmetProvider>
        <MemoryRouter initialEntries={["/releases-sales"]}>
          <Routes>
            <Route path="/releases-sales" element={<I18nPreview lang="ar" setLang={() => {}}><ReleasesSales /></I18nPreview>} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );
    await waitFor(() => expect(document.title).toContain("الجديد والعروض"));
  });

  it("keeps Product JSON-LD offer gating unchanged by isOfferRelease", async () => {
    state.product = ok({ ...baseProduct, isOfferRelease: true });
    state.ecommerce = ok({ shoppingEnabled: false });
    visit(baseProduct.slug);
    await waitFor(() => expect(head().ld).not.toBe(""));
    expect(JSON.parse(head().ld)).not.toHaveProperty("offers");
  });

  it("renders Offer badge above DefaultGallery and suppresses -0% / invalid discounts", () => {
    state.product = ok({
      ...baseProduct,
      isOfferRelease: true,
      price: 10,
      originalPrice: 10.01,
    });
    const { container } = visit(baseProduct.slug);
    const badge = screen.getByText("Offer");
    expect(badge).toHaveClass("bg-red-700", "text-white");
    expect(container.textContent).not.toContain("-0%");
    const galleryWrapper = container.querySelector(".aspect-square")?.parentElement;
    expect(galleryWrapper?.firstElementChild?.contains(badge)).toBe(true);
  });

  it("renders Offer and Featured together above gold_landing glow wrapper and suppresses -0%", () => {
    state.product = ok({
      ...baseProduct,
      brand: "kapiva",
      landingTheme: "gold_landing",
      landingAssets: {},
      featured: true,
      isOfferRelease: true,
      price: 10,
      originalPrice: 10.01,
    });
    const { container } = renderAt("/kapiva/product/rich-cream", <ProductDetail />, PRODUCT_ROUTE);
    const overview = within(container.querySelector("#overview") as HTMLElement);
    const offer = overview.getByText("Offer");
    const featured = overview.getByText("Featured");
    expect(offer).toHaveClass("bg-red-700", "text-white");
    expect(offer.parentElement?.contains(featured)).toBe(true);
    expect(container.textContent).not.toContain("-0%");
  });

  it("suppresses sticky mobile prices when hidden or price <= 0 in ProductDetail", () => {
    state.product = ok({ ...baseProduct, isOfferRelease: true, price: 0, originalPrice: 10 });
    const { container } = visit(baseProduct.slug);
    expect(container.textContent).not.toContain("-100%");
    expect(container.textContent).not.toContain("-0%");
  });
});
