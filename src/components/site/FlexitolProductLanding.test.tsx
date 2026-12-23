import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FlexitolProductLanding } from "@/components/site/FlexitolProductLanding";
import {
  galleryImages,
  landingSize,
  type FlexitolVariant,
} from "@/components/site/FlexitolLandingContent";
import { BRANDS } from "@/lib/brands";
import { I18nPreview, type Lang } from "@/lib/i18n";
import type { Product } from "@/lib/db";
import type { LandingAssets } from "@/lib/landingThemes";

// The landing reaches the store through two hooks and a toast. Everything
// else is the real thing: cart button, zoom lightbox, description renderer.
const state = vi.hoisted(() => ({
  canAddToCart: true,
  add: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  useEcommerceGates: () => ({ canAddToCart: state.canAddToCart }),
}));
vi.mock("@/lib/cart", () => ({ useCart: () => ({ add: state.add }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("@/components/site/ProductReviews", () => ({
  ProductReviews: ({ productId }: { productId: string }) => (
    <div data-testid="reviews">{productId}</div>
  ),
}));
vi.mock("@/components/site/ProductCard", () => ({
  ProductCard: ({ product }: { product: { id: string } }) => (
    <span data-testid="related">{product.id}</span>
  ),
}));

// Fixture copy is deliberately unlike any real product, so a test that passes
// can only have got its words from the product record.
const base: Product = {
  id: "p1",
  slug: "sample-balm",
  brand: "flexitol",
  name: "Sample Balm",
  category: "Foot Care",
  categoryId: null,
  categoryIds: [],
  price: 3.2,
  originalPrice: 4,
  shortDescription: "Short line for the sample.",
  longDescription: "## Overview\n- **Softens** rough skin\n- Fragrance free",
  mainImage: "/pack.webp",
  gallery: ["/side.webp", "/lifestyle.webp"],
  ingredients: ["Glycerin", "Aloe Vera"],
  benefits: ["Intense hydration. Keeps heels soft.", "Non-greasy formula"],
  usage: "1. Wash and dry feet\n2. Apply a small amount\n3. Massage in",
  size: "30ml",
  sku: "FX-1",
  stockStatus: "in_stock",
  featured: false,
  tags: [],
  sourceUrl: "",
  createdAt: "",
  updatedAt: "",
  nameAr: "بلسم تجريبي",
  categoryAr: "العناية بالقدم",
  shortDescriptionAr: "سطر قصير للتجربة.",
  longDescriptionAr: "## نظرة عامة\n- **ينعّم** البشرة الخشنة\n- خالٍ من العطور",
  usageAr: "1. اغسل القدمين وجففهما\n2. ضع كمية صغيرة",
  benefitsAr: ["ترطيب مكثّف. يحافظ على نعومة الكعبين.", "تركيبة غير دهنية"],
  ingredientsAr: ["جلسرين", "ألوفيرا"],
  landingTheme: "flexitol_aqua",
  landingAssets: {},
  isOfferRelease: false,
};

const assets: LandingAssets = {
  highlights: ["/banner.webp"],
  benefits: ["/benefit-1.webp", "/benefit-2.webp"],
  ingredients: ["/formula.webp"],
  howToUse: ["/step-1.webp", "/step-2.webp"],
  reviews: ["/review-1.webp"],
};

const VARIANTS: FlexitolVariant[] = ["aqua", "routine", "quick"];

interface Opts {
  campaignLayout?: boolean;
  variant: FlexitolVariant | "botanical" | "peaks";
  product?: Product;
  assets?: LandingAssets;
  priceHidden?: boolean;
  related?: Product[];
  lang?: Lang;
  canAddToCart?: boolean;
}

function Where() {
  return <span data-testid="where">{useLocation().pathname}</span>;
}

const noop = () => {};

function page(o: Opts) {
  const product = o.product ?? base;
  return (
    <I18nPreview lang={o.lang ?? "en"} setLang={noop}>
      <MemoryRouter initialEntries={["/flexitol/product/sample-balm"]}>
        <Routes>
          <Route
            path="/flexitol/product/:slug"
            element={
              <FlexitolProductLanding
                campaignLayout={o.campaignLayout}
                variant={o.variant}
                product={product}
                meta={BRANDS[product.brand]}
                salesOpen={o.canAddToCart ?? true}
                images={galleryImages(product.mainImage, product.gallery)}
                priceHidden={o.priceHidden ?? false}
                related={o.related ?? []}
                assets={o.assets ?? {}}
              />
            }
          />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </I18nPreview>
  );
}

function renderLanding(o: Opts) {
  state.canAddToCart = o.canAddToCart ?? true;
  return render(page(o));
}

const textOf = (container: HTMLElement) => container.textContent ?? "";

it.each(["en", "ar"] as const)("formats Lafe's highlight copy like the hero (%s)", lang => {
  const { container } = renderLanding({
    variant: "aqua", lang, campaignLayout: true, assets,
    product: { ...base, brand: "lafes", slug: "lafe-s-deodorant-stick-lavender-aloe-soothe",
      shortDescription: "**Daily care**", shortDescriptionAr: "**عناية يومية**" },
  });
  const caption = container.querySelector(".campaign-caption");
  expect(caption?.querySelector("strong")).toHaveTextContent(lang === "ar" ? "عناية يومية" : "Daily care");
  expect(caption).not.toHaveTextContent("**");
});

it.each(["en", "ar"] as const)("uses localized campaign details after stripping empty headings (%s)", lang => {
  const { container } = renderLanding({
    variant: "aqua", lang, campaignLayout: true, assets,
    product: {
      ...base, brand: "hartington", slug: "nasodren-nasal-spray-50mg",
      ingredients: ["Key Ingredients", "  "], ingredientsAr: ["المكونات الرئيسية"],
      usage: "How to use", usageAr: "كيفية الاستخدام",
    },
  });
  expect(container.querySelector("#ingredients")).toHaveTextContent(
    lang === "ar" ? "خلاصة السيكلامين الأوروبي" : "Cyclamen europaeum extract",
  );
  expect(container.querySelector("#usage")).toHaveTextContent(
    lang === "ar" ? "لا تستنشق" : "Do not inhale",
  );
});

it("keeps real saved directions after a campaign heading, including in the compact layout", () => {
  const { container } = renderLanding({
    variant: "quick", campaignLayout: true,
    product: { ...base, brand: "phytophar", slug: "lyso-syrup-100ml", usage: "How to use\n• Saved directions" },
  });
  expect(container.querySelector("#usage")).toHaveTextContent("Saved directions");
  expect(container.querySelector("#usage")).not.toHaveTextContent("pharmacist");
});

it.each([
  ["3-piece kit", "مجموعة من 3 قطع"],
  ["2-piece kit", "مجموعة من قطعتين"],
  ["3 pcs.", "3 قطع"],
  ["2 pcs.", "قطعتان"],
  ["24 pcs.", "24 قطعة"],
  ["3 pcs. (75 ml each)", "3 × 75 مل"],
  ["5x7ml", "5 × 7 مل"],
  ["2oz, 3oz, 4oz", "أونصتان، 3 أونصات، 4 أونصات"],
  ["1.5 oz", "1.5 أونصة"],
  ["28g, 56g, 112g", "28 جم، 56 جم، 112 جم"],
  ["10gm", "10 جم"],
  ["30 capsules", "30 كبسولة"],
  ["19 × 7 cm", "19 × 7 سم"],
  ["Special 15ml edition", "Special 15ml edition"],
])("localises the displayed pack size %s only in Arabic", (value, label) => {
  expect(landingSize(value, "ar")).toBe(label);
  expect(landingSize(value, "en")).toBe(value);
});

it("uses the Arabic category and pack size in the ABC gallery and details", () => {
  const product = { ...base, brand: "abc" as const, landingTheme: "abc_botanical" };
  const { container } = renderLanding({ variant: "botanical", product, lang: "ar" });
  expect(container.querySelector(".fx-facts")).toHaveTextContent("30 مل");
  expect(container.querySelector(".fx-seal")).toHaveTextContent("30 مل");
  expect(container.querySelector(".fx-hero-copy")).not.toHaveTextContent("Foot Care");
});

beforeEach(() => {
  state.canAddToCart = true;
  state.add.mockClear();
});

describe.each(["routine", "quick"] as const)("Kapiva %s", variant => {
  const product: Product = { ...base, brand: "kapiva", landingTheme: "kapiva_" + variant };
  it("uses the same quantity across the hero, closing and mobile cart actions", () => {
    renderLanding({ variant, product, assets });
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity" }));
    for (const button of screen.getAllByRole("button", { name: "Add to cart" })) fireEvent.click(button);
    expect(state.add.mock.calls).toEqual([[product, 2], [product, 2], [product, 2]]);
  });

  it.each([
    { priceHidden: true },
    { canAddToCart: false },
    { product: { ...product, stockStatus: "out_of_stock" as const } },
  ])("keeps quantity and cart controls unavailable when ordering is closed (%o)", opts => {
    const { container } = renderLanding({ variant, product, assets, ...opts });
    expect(container.querySelector(".abc-quantity")).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
  });
});

describe("Kapiva Gold Peaks", () => {
  const product: Product = { ...base, brand: "kapiva", landingTheme: "kapiva_peaks", gallery: ["/a", "/b", "/c"] };
  it("expands the image grid, skips an unavailable selection and keeps the cart quantity", () => {
    const { container } = renderLanding({ variant: "peaks", product, assets });
    fireEvent.click(screen.getByRole("button", { name: "Show all images" }));
    expect(container.querySelectorAll(".kp-rail button")).toHaveLength(4);
    const main = () => container.querySelector(".kp-main img")!;
    expect(main()).toHaveAttribute("src", "/b");
    fireEvent.error(main());
    expect(main()).toHaveAttribute("src", "/pack.webp");
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity" }));
    for (const button of screen.getAllByRole("button", { name: "Add to cart" })) fireEvent.click(button);
    expect(state.add.mock.calls).toEqual([[product, 2], [product, 2]]);
  });

  it("uses Arabic content and keeps hidden prices off the page", () => {
    const { container } = renderLanding({ variant: "peaks", product, assets, priceHidden: true, lang: "ar" });
    expect(container.querySelector("h1")).toHaveTextContent(product.nameAr!);
    expect(container.querySelector("#ingredients")).toHaveTextContent("جلسرين");
    expect(container.querySelector("#usage")).toHaveTextContent("اغسل");
    expect(container.querySelector(".fx-cost, .abc-quantity, .fx-mobile-price")).toBeNull();
  });
});

describe("Australian Bodycare Botanical Pure", () => {
  const product: Product = { ...base, brand: "abc", landingTheme: "abc_botanical" };

  it("keeps the chosen quantity across the three cart actions", () => {
    renderLanding({ variant: "botanical", product });
    expect(screen.getByRole("button", { name: "Decrease quantity" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Increase quantity" }));
    const actions = screen.getAllByRole("button", { name: "Add to cart" });
    expect(actions).toHaveLength(3);
    for (const action of actions) fireEvent.click(action);
    expect(state.add.mock.calls).toEqual([[product, 2], [product, 2], [product, 2]]);
  });

  it.each([
    { priceHidden: true },
    { canAddToCart: false },
    { product: { ...product, stockStatus: "out_of_stock" as const } },
  ])("omits the quantity selector when ordering is unavailable (%o)", (opts) => {
    renderLanding({ variant: "botanical", product, ...opts });
    expect(screen.queryByRole("button", { name: "Increase quantity" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
  });

  it("hides navigation for a single image and skips directions with no text", () => {
    const { container } = renderLanding({
      variant: "botanical", product: { ...product, gallery: [], usage: "" }, assets,
    });
    expect(container.querySelector(".abc-next, .fx-thumbs, #usage, a[href='#usage']")).toBeNull();
  });

  it("skips unavailable supplier images without losing the selected image or modifying the catalog", () => {
    const { container } = renderLanding({ variant: "botanical", product });
    const active = () => container.querySelector(".fx-art img")!;
    fireEvent.click(screen.getByRole("button", { name: "Image 3" }));
    fireEvent.error(container.querySelector(".fx-thumb img[src='/side.webp']")!);
    expect(active()).toHaveAttribute("src", "/lifestyle.webp");
    expect(container.querySelectorAll(".fx-thumb")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Next image" }));
    expect(active()).toHaveAttribute("src", "/pack.webp");
    fireEvent.error(active());
    expect(active()).toHaveAttribute("src", "/lifestyle.webp");
    expect(container.querySelector(".abc-next, .fx-thumbs")).toBeNull();
    expect(product.gallery).toEqual(["/side.webp", "/lifestyle.webp"]);
  });
});

describe.each(VARIANTS)("Flexitol %s landing", (variant) => {
  it("shows the product's own copy, facts and long description", () => {
    const { container } = renderLanding({ variant, assets });
    const text = textOf(container);

    expect(screen.getByRole("heading", { level: 1, name: "Sample Balm" })).toBeInTheDocument();
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(text).toContain("Short line for the sample.");

    // The long description is rendered, not printed as Markdown.
    expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(container.querySelector("li strong")).toHaveTextContent("Softens");
    expect(text).toContain("rough skin");
    expect(text).toContain("Fragrance free");
    expect(text).not.toContain("##");
    expect(text).not.toContain("**");

    expect(screen.getByRole("heading", { name: "Intense hydration" })).toBeInTheDocument();
    expect(text).toContain("Keeps heels soft.");
    expect(screen.getByRole("heading", { name: "Non-greasy formula" })).toBeInTheDocument();

    expect(text).toContain("Glycerin");
    expect(text).toContain("Aloe Vera");

    // Instructions lose their list markers and are not shown twice.
    expect(text).toContain("Wash and dry feet");
    expect(text).toContain("Apply a small amount");
    expect(text).toContain("Massage in");
    expect(text).not.toContain("1. Wash");

    expect(text).toContain("30ml");
    expect(text).toContain("FX-1");
    expect(screen.getByTestId("reviews")).toHaveTextContent("p1");
    expect(screen.getByRole("heading", { name: "Ready to order?" })).toBeInTheDocument();
  });

  it("shows the section images uploaded for the product", () => {
    const { container } = renderLanding({ variant, assets });
    const sources = [
      "/banner.webp",
      "/benefit-1.webp",
      "/benefit-2.webp",
      "/formula.webp",
      "/step-1.webp",
      "/step-2.webp",
      "/review-1.webp",
    ];
    for (const src of sources) {
      expect(container.querySelector('img[src="' + src + '"]')).toBeInTheDocument();
    }
  });

  it("keeps the price and the buy action when ordering is open", () => {
    const { container } = renderLanding({ variant, assets });
    const text = textOf(container);

    expect(text).toContain("KD 3.20");
    expect(text).toContain("KD 4.00");
    expect(text).toContain("-20% OFF");
    expect(text).toContain("In stock");

    fireEvent.click(screen.getAllByRole("button", { name: "Add to cart" })[0]);
    expect(state.add).toHaveBeenCalledTimes(1);
    expect(state.add).toHaveBeenCalledWith(base, 1);
  });

  it("offers an enquiry instead of a price when the price is hidden", () => {
    const { container } = renderLanding({ variant, assets, priceHidden: true });
    const text = textOf(container);

    expect(text).not.toContain("KD");
    expect(text).not.toContain("3.20");
    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();

    const links = screen.getAllByRole("link", { name: "Contact us for price" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute("href", "/contact");
    expect(text).toContain("In stock");
  });

  it("offers an inquiry instead of a cart when the product is sold out", () => {
    const product: Product = { ...base, stockStatus: "out_of_stock" };
    const { container } = renderLanding({ variant, assets, product });

    expect(screen.queryByRole("button", { name: "Add to cart" })).toBeNull();
    expect(textOf(container)).toContain("Out of stock");
    expect(container.querySelector(".fx-mobile-bar")).toBeNull();

    const links = screen.getAllByRole("link", { name: "Inquire about this product" });
    expect(links.length).toBeGreaterThan(0);
    for (const link of links) expect(link).toHaveAttribute("href", "/flexitol#contact");
  });

  it("turns the buy action into an enquiry while ordering is on hold", () => {
    renderLanding({ variant, assets, canAddToCart: false });

    fireEvent.click(screen.getAllByRole("button", { name: "Contact us" })[0]);
    expect(screen.getByTestId("where")).toHaveTextContent("/contact");
    expect(state.add).not.toHaveBeenCalled();
  });

  it("leaves out sections the product has no data for", () => {
    const product: Product = {
      ...base,
      id: "p2",
      name: "Plain Gel",
      price: 1.5,
      originalPrice: null,
      mainImage: "/only.webp",
      gallery: [],
      benefits: [],
      benefitsAr: [],
      ingredients: [],
      ingredientsAr: [],
      usage: "",
      usageAr: "",
      longDescription: "",
      longDescriptionAr: "",
      shortDescription: "",
      shortDescriptionAr: "",
      size: "",
      sku: "",
    };
    const { container } = renderLanding({ variant, product });
    const text = textOf(container);

    expect(screen.getByRole("heading", { level: 1, name: "Plain Gel" })).toBeInTheDocument();
    expect(container.querySelector(".fx-art img")).toHaveAttribute("src", "/only.webp");
    expect(container.querySelector("#benefits, #description, #ingredients, #usage")).toBeNull();
    expect(container.querySelector(".fx-thumbs")).toBeNull();
    expect(container.querySelector(".fx-facts")).toBeNull();
    expect(container.querySelector(".fx-band")).toBeNull();
    expect(container.querySelector(".fx-highlight")).toBeNull();
    expect(container.querySelector("details")).toBeNull();
    expect(screen.getByTestId("reviews")).toBeInTheDocument();

    for (const word of ["Benefits", "Ingredients", "How to use", "Description", "Glycerin", "Softens", "Wash and dry"]) {
      expect(text).not.toContain(word);
    }
  });

  it("survives a product with no images at all", () => {
    const product: Product = { ...base, mainImage: "", gallery: [] };
    const { container } = renderLanding({ variant, product });

    expect(screen.getByRole("heading", { level: 1, name: "Sample Balm" })).toBeInTheDocument();
    expect(container.querySelector(".fx-hero-art img")).toBeNull();
    expect(container.querySelector(".fx-thumbs")).toBeNull();
  });

  it("renders Arabic copy and labels", () => {
    const { container } = renderLanding({ variant, assets, lang: "ar" });
    const text = textOf(container);

    expect(screen.getByRole("heading", { level: 1, name: "بلسم تجريبي" })).toBeInTheDocument();
    expect(text).toContain("فليكسيتول / العناية بالقدم");
    expect(text).not.toContain("Flexitol / Foot Care");
    expect(container.querySelector(".fx-facts")).toHaveTextContent("30 مل");
    expect(text).toContain("سطر قصير للتجربة.");

    expect(screen.getByRole("heading", { name: "نظرة عامة" })).toBeInTheDocument();
    expect(container.querySelector("li strong")).toHaveTextContent("ينعّم");
    expect(screen.getByRole("heading", { name: "ترطيب مكثّف" })).toBeInTheDocument();
    expect(text).toContain("يحافظ على نعومة الكعبين.");
    expect(text).toContain("جلسرين");
    expect(text).toContain("ألوفيرا");
    expect(text).toContain("اغسل القدمين وجففهما");
    expect(text).not.toContain("1. اغسل");

    expect(text).toContain("الحجم");
    expect(text).toContain("رمز المنتج");
    expect(text).toContain("KD 3.20");
    expect(text).toContain("متوفر");
    expect(screen.getByRole("group", { name: "صور المنتج" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "صورة 2" })).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "أضف للسلة" }).length).toBeGreaterThan(0);
  });

  it("falls back to English copy for missing Arabic fields", () => {
    const product: Product = {
      ...base,
      nameAr: "",
      categoryAr: "",
      shortDescriptionAr: "",
      longDescriptionAr: "",
      usageAr: "",
      benefitsAr: [],
      ingredientsAr: [],
    };
    const { container } = renderLanding({ variant, assets, lang: "ar", product });
    const text = textOf(container);

    expect(screen.getByRole("heading", { level: 1, name: "Sample Balm" })).toBeInTheDocument();
    expect(text).toContain("Flexitol / Foot Care");
    expect(text).toContain("Short line for the sample.");
    expect(text).toContain("Glycerin");
    expect(text).toContain("Wash and dry feet");
    // The interface itself stays Arabic.
    expect(screen.getByRole("group", { name: "صور المنتج" })).toBeInTheDocument();
  });

  it("never adds claims the product record does not make", () => {
    const product: Product = {
      ...base,
      id: "p3",
      name: "Alpha Gel",
      category: "Test Category",
      price: 1.5,
      originalPrice: null,
      mainImage: "/alpha.webp",
      gallery: [],
      shortDescription: "Short line for the sample.",
      longDescription: "Plain description.",
      benefits: ["Calms skin. Fast absorbing."],
      ingredients: ["Aloe Vera"],
      usage: "Apply once",
      size: "15ml",
      sku: "AG-9",
    };
    const { container } = renderLanding({ variant, product });
    const text = textOf(container);

    const notInTheRecord = [
      "25%",
      "Urea",
      "urea",
      "يوريا",
      "Shea",
      "زبدة الشيا",
      "Heel Balm",
      "بلسم",
      "6.00",
      "د.ك",
      "Glycerin",
      "Softens",
      "Intense hydration",
      "Non-greasy",
      "30ml",
      "FX-1",
    ];
    for (const claim of notInTheRecord) expect(text).not.toContain(claim);

    expect(text).toContain("Alpha Gel");
    expect(text).toContain("Calms skin");
    expect(text).toContain("Fast absorbing.");
    expect(text).toContain("Aloe Vera");
    expect(text).toContain("Apply once");
    expect(text).toContain("15ml");
    expect(text).toContain("AG-9");
    expect(text).toContain("KD 1.50");
  });

  it("lists related products only when there are any", () => {
    const first = renderLanding({ variant });
    expect(screen.queryByTestId("related")).toBeNull();
    first.unmount();

    const related: Product = { ...base, id: "r1", name: "Related One" };
    renderLanding({ variant, related: [related, { ...related, id: "r2" }] });
    expect(screen.getAllByTestId("related").map((node) => node.textContent)).toEqual(["r1", "r2"]);
  });
});

describe("Flexitol gallery", () => {
  const thumbs = () => screen.getAllByRole("button", { name: /^Image \d$/ });
  const pressed = () => thumbs().map((button) => button.getAttribute("aria-pressed"));
  const activeImage = (container: HTMLElement) =>
    container.querySelector<HTMLImageElement>('.fx-art img:not([alt=""])');

  const OPENING: { variant: FlexitolVariant; src: string }[] = [
    { variant: "aqua", src: "/pack.webp" },
    { variant: "routine", src: "/side.webp" },
    { variant: "quick", src: "/pack.webp" },
  ];

  it.each(OPENING)("opens $variant on $src and follows thumbnail clicks", ({ variant, src }) => {
    const { container } = renderLanding({ variant, assets });

    expect(thumbs()).toHaveLength(3);
    expect(activeImage(container)).toHaveAttribute("src", src);
    expect(pressed()).toEqual(
      variant === "routine" ? ["false", "true", "false"] : ["true", "false", "false"],
    );

    fireEvent.click(screen.getByRole("button", { name: "Image 3" }));
    expect(activeImage(container)).toHaveAttribute("src", "/lifestyle.webp");
    expect(pressed()).toEqual(["false", "false", "true"]);

    fireEvent.click(screen.getByRole("button", { name: "Image 2" }));
    expect(activeImage(container)).toHaveAttribute("src", "/side.webp");
    expect(pressed()).toEqual(["false", "true", "false"]);

    fireEvent.click(screen.getByRole("button", { name: "Image 1" }));
    expect(activeImage(container)).toHaveAttribute("src", "/pack.webp");
    expect(pressed()).toEqual(["true", "false", "false"]);
  });

  it.each([
    ["aqua", "en", ".fx-art-media .start-3", "/pack.webp"],
    ["aqua", "ar", ".fx-art-media .start-3", "/pack.webp"],
    ["routine", "en", ".fx-art-photo .end-3", "/side.webp"],
    ["routine", "ar", ".fx-art-photo .end-3", "/side.webp"],
    ["routine", "ar", ".fx-medallion [class~='right-[15%]'][class~='bottom-[15%]']", "/pack.webp"],
    ["routine", "en", ".fx-medallion [class~='right-[15%]'][class~='bottom-[15%]']", "/pack.webp"],
    ["quick", "en", ".fx-art-media .right-3", "/pack.webp"],
  ] as const)("opens the correct %s image in %s from %s", async (variant, lang, selector, src) => {
    const { container } = renderLanding({ variant, lang, assets });
    fireEvent.click(container.querySelector(selector)!);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector("img")).toHaveAttribute("src", src);
    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("keeps the pack in a medallion beside a lifestyle shot in Care routine", () => {
    const { container } = renderLanding({ variant: "routine", assets });
    expect(container.querySelector(".fx-medallion img")).toHaveAttribute("src", "/pack.webp");

    fireEvent.click(screen.getByRole("button", { name: "Image 1" }));
    expect(activeImage(container)).toHaveAttribute("src", "/pack.webp");
    expect(container.querySelector(".fx-medallion")).toBeNull();
  });

  it("shows the size seal on the pack image only", () => {
    const { container } = renderLanding({ variant: "aqua", assets });
    const seal = container.querySelector(".fx-seal");
    expect(seal).toHaveTextContent("30ml");
    expect(seal).toHaveTextContent("Size");

    fireEvent.click(screen.getByRole("button", { name: "Image 2" }));
    expect(container.querySelector(".fx-seal")).toBeNull();
  });

  it("leaves the seal out when the product has no size", () => {
    const { container } = renderLanding({ variant: "aqua", product: { ...base, size: "" } });
    expect(container.querySelector(".fx-seal")).toBeNull();
  });

  it.each(VARIANTS)("starts again from %s's own opening image when the product changes", (variant) => {
    const first = { variant, assets };
    const { container, rerender } = renderLanding(first);
    fireEvent.click(screen.getByRole("button", { name: "Image 3" }));
    expect(activeImage(container)).toHaveAttribute("src", "/lifestyle.webp");

    const second: Product = {
      ...base,
      id: "p2",
      name: "Second Balm",
      mainImage: "/b-pack.webp",
      gallery: ["/b-side.webp"],
    };
    rerender(page({ ...first, product: second }));

    expect(container.innerHTML).not.toContain("/pack.webp");
    expect(container.innerHTML).not.toContain("/side.webp");
    expect(container.innerHTML).not.toContain("/lifestyle.webp");
    expect(activeImage(container)).toHaveAttribute(
      "src",
      variant === "routine" ? "/b-side.webp" : "/b-pack.webp",
    );
    expect(pressed()).toEqual(variant === "routine" ? ["false", "true"] : ["true", "false"]);
  });

  it("opens the picked image in the zoom dialog", async () => {
    const { container } = renderLanding({ variant: "aqua", assets });
    fireEvent.click(screen.getByRole("button", { name: "Image 2" }));
    fireEvent.click(activeImage(container) as HTMLElement);

    const dialog = await screen.findByRole("dialog");
    expect(dialog.querySelector('img[alt="Sample Balm"]')).toHaveAttribute("src", "/side.webp");

    fireEvent.click(screen.getAllByRole("button", { name: "Close" })[0]);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});

describe("layout differences", () => {
  const sectionIds = (container: HTMLElement) =>
    Array.from(container.querySelectorAll("section[id], details[id]")).map((el) => el.id);
  const navHrefs = (container: HTMLElement) =>
    Array.from(container.querySelectorAll(".fx-nav a")).map((a) => a.getAttribute("href"));

  it("Aqua links to every section and leads with the feature strip", () => {
    const { container } = renderLanding({ variant: "aqua", assets });

    expect(sectionIds(container)).toEqual([
      "benefits",
      "description",
      "ingredients",
      "usage",
      "reviews",
    ]);
    expect(navHrefs(container)).toEqual([
      "#benefits",
      "#description",
      "#ingredients",
      "#usage",
      "#reviews",
    ]);
    for (const href of navHrefs(container)) {
      expect(container.querySelector(href as string)).not.toBeNull();
    }

    const band = container.querySelector(".fx-band");
    expect(band).not.toBeNull();
    expect(band?.textContent).toContain("Intense hydration. Keeps heels soft.");
    expect(band?.textContent).toContain("Non-greasy formula");
  });

  it("Aqua links only to the sections the product has", () => {
    const product: Product = {
      ...base,
      benefits: [],
      ingredients: [],
      usage: "",
      longDescription: "",
    };
    const { container } = renderLanding({ variant: "aqua", product });

    expect(navHrefs(container)).toEqual(["#reviews"]);
    expect(container.querySelector(".fx-band")).toBeNull();
  });

  it("Care routine starts with usage and has no section links", () => {
    const { container } = renderLanding({ variant: "routine", assets });

    expect(container.querySelector(".fx-nav")).toBeNull();
    expect(sectionIds(container)).toEqual([
      "usage",
      "benefits",
      "description",
      "ingredients",
      "reviews",
    ]);
    expect(container.querySelector(".fx-highlight--bleed img")).toHaveAttribute("src", "/banner.webp");
    expect(container.querySelectorAll(".fx-chapter")).toHaveLength(2);
    expect(container.querySelector(".fx-cards")).not.toHaveAttribute("tabindex");
  });

  it("Quick shop folds the details away and opens them on demand", () => {
    const { container } = renderLanding({ variant: "quick", assets });

    expect(sectionIds(container)).toEqual([
      "benefits",
      "description",
      "ingredients",
      "usage",
      "reviews",
    ]);
    const folds = Array.from(container.querySelectorAll("details"));
    expect(folds.map((fold) => fold.id)).toEqual(["description", "ingredients", "usage"]);
    expect(folds.every((fold) => !fold.open)).toBe(true);

    fireEvent.click(screen.getByText("Ingredients"));
    expect(container.querySelector("details#ingredients")).toHaveAttribute("open");
    expect(container.querySelector("details#description")).not.toHaveAttribute("open");
    expect(container.querySelector("details#usage")).not.toHaveAttribute("open");
  });
});

describe("sparse product data", () => {
  it.each(VARIANTS)("draws stand-in artwork for a benefit without an image (%s)", (variant) => {
    const { container } = renderLanding({ variant, assets: { benefits: ["/benefit-1.webp"] } });

    expect(container.querySelectorAll(".fx-tile")).toHaveLength(2);
    expect(container.querySelectorAll(".fx-tile .fx-graphic")).toHaveLength(1);
    expect(container.querySelector('.fx-tile img[src="/benefit-1.webp"]')).toBeInTheDocument();
  });

  it.each(VARIANTS)("keeps an uploaded benefit image that has no text (%s)", (variant) => {
    const product: Product = { ...base, benefits: [], benefitsAr: [] };
    const { container } = renderLanding({
      variant,
      product,
      assets: { benefits: ["/benefit-1.webp"] },
    });

    expect(container.querySelectorAll(".fx-tile")).toHaveLength(1);
    expect(container.querySelector(".fx-tile img")).toHaveAttribute("src", "/benefit-1.webp");
    expect(container.querySelector(".fx-tile h3")).toBeNull();
    expect(container.querySelector(".fx-tile p")).toBeNull();
  });

  it.each(VARIANTS)("names the first ingredient when no formula image was uploaded (%s)", (variant) => {
    const { container } = renderLanding({ variant });

    expect(container.querySelector(".fx-chem img")).toBeNull();
    expect(container.querySelector(".fx-chem-word")).toHaveTextContent("Glycerin");
  });

  it.each(VARIANTS)("shows how-to images even when the product has no instructions (%s)", (variant) => {
    const product: Product = { ...base, usage: "", usageAr: "" };
    const { container } = renderLanding({ variant, assets, product });

    expect(container.querySelector('#usage img[src="/step-1.webp"]')).toBeInTheDocument();
    expect(container.querySelector("#usage .fx-step-text")).toBeNull();
    expect(container.querySelector("#usage ol")).toBeNull();
  });

  it.each(VARIANTS)("reads a single line of instructions as a sentence (%s)", (variant) => {
    const product: Product = { ...base, usage: "Apply twice daily.", usageAr: "" };
    const { container } = renderLanding({ variant, product });

    expect(container.querySelector("#usage .fx-step-text")).toHaveTextContent("Apply twice daily.");
    expect(container.querySelector("#usage ol")).toBeNull();
  });
});

describe("storefront identity boundary", () => {
  it.each(["en", "ar"] as const)("keeps section-only navigation and Peaks imagery free of extra CureMed store marks (%s)", (lang) => {
    for (const variant of ["aqua", "botanical", "peaks"] as const) {
      const product: Product = variant === "peaks"
        ? { ...base, brand: "kapiva", landingTheme: "kapiva_peaks" }
        : variant === "botanical"
          ? { ...base, brand: "abc", landingTheme: "abc_botanical" }
          : base;

      const { container, unmount } = renderLanding({
        variant,
        product,
        assets,
        lang,
        priceHidden: true,
        canAddToCart: false,
      });

      const nav = container.querySelector(".fx-nav");
      if (nav) {
        const navLinks = Array.from(nav.querySelectorAll("a"));
        expect(navLinks.every((a) => (a.getAttribute("href") ?? "").startsWith("#"))).toBe(true);
      }
      expect(container.querySelector('a[href="/curemed"]')).toBeNull();
      expect(container.querySelector('img[alt="CureMed"]')).toBeNull();
      expect(container.textContent).not.toContain("3.20");
      unmount();
    }
  });
});

describe("FlexitolProductLanding Offer badge across all campaign families (T029)", () => {
  const families: Array<{ label: string; brand: Product["brand"]; variant: Opts["variant"]; campaignLayout?: boolean }> = [
    { label: "Flexitol", brand: "flexitol", variant: "aqua" },
    { label: "Kapiva routine", brand: "kapiva", variant: "routine" },
    { label: "Kapiva Peaks", brand: "kapiva", variant: "peaks" },
    { label: "ABC botanical", brand: "abc", variant: "botanical" },
    { label: "Lafe's", brand: "lafes", variant: "aqua", campaignLayout: true },
    { label: "Hartington", brand: "hartington", variant: "aqua", campaignLayout: true },
    { label: "Hualunhongli", brand: "hualunhongli", variant: "aqua", campaignLayout: true },
    { label: "Phytophar", brand: "phytophar", variant: "aqua", campaignLayout: true },
  ];

  it.each(families)("renders EXACTLY ONE Offer badge inside .fx-offer before .fx-buy for $label", ({ brand, variant, campaignLayout }) => {
    const product: Product = { ...base, brand, isOfferRelease: true, price: 10, originalPrice: 10.01 };
    const { container } = renderLanding({ variant, product, campaignLayout, assets });
    const offerBadges = screen.getAllByText("Offer");
    expect(offerBadges).toHaveLength(1);
    expect(offerBadges[0]).toHaveClass("bg-red-700", "text-white");
    const slot = container.querySelector(".fx-offer");
    expect(slot).not.toBeNull();
    expect(slot!.contains(offerBadges[0])).toBe(true);
    expect(container.textContent).not.toContain("-0%");
  });

  it("renders Arabic عرض badge and suppresses sticky mobile prices/discounts when hidden or price <= 0", () => {
    const product: Product = { ...base, brand: "phytophar", isOfferRelease: true, price: 0, originalPrice: 10 };
    const { container } = renderLanding({ variant: "aqua", product, campaignLayout: true, lang: "ar" });
    expect(screen.getAllByText("عرض")).toHaveLength(1);
    expect(container.textContent).not.toContain("-100%");
    expect(container.textContent).not.toContain("-0%");
  });
});
