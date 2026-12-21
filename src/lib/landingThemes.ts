/**
 * Landing-page themes for product detail pages.
 *
 * A theme swaps the default two-column product layout for a long-form,
 * conversion-oriented page. The layout and section order come from the theme;
 * every asset comes from the product, so the same theme can be applied to any
 * product without carrying another product's imagery.
 *
 * Kept free of React and Supabase imports so the resolution rules stay
 * unit-testable and can be reused from the admin editor and the storefront.
 */

export const NO_LANDING_THEME = "";

/**
 * Radix rejects an empty-string SelectItem value, so admin dropdowns show
 * "no theme" through this sentinel and map it back to the stored empty string.
 */
export const DEFAULT_LANDING_THEME_OPTION = "__default__";

export type LandingAspect = "16/9" | "1/1";

export interface LandingSection {
  id: string;
  /** Admin-facing name, matching the heading the shopper sees. */
  label: string;
  hint: string;
  aspect: LandingAspect;
  /** Upper bound on uploads; the storefront renders one card per asset. */
  max: number;
}

export interface LandingTheme {
  id: string;
  /** Brand-specific editions of the three shared shop layouts. */
  shopLayout?: "aqua" | "routine" | "quick";
  /** Kapiva keeps square section artwork and its own cover across layouts. */
  kapivaLayout?: "peaks" | "routine" | "quick";
  label: string;
  /** Arabic admin-facing name; falls back to `label` when absent. */
  labelAr?: string;
  description: string;
  /** Arabic description; falls back to `description` when absent. */
  descriptionAr?: string;
  /**
   * Brands allowed to use this theme. Absent means every brand.
   *
   * A product's stored theme must be allowed for the product's brand, so the
   * admin only ever offers styles the brand can render and the storefront only
   * renders styles that belong to the brand.
   */
  brands?: readonly string[];
  /** Brands that may not use this theme, applied on top of `brands`. */
  excludedBrands?: readonly string[];
  sections: LandingSection[];
}

// Every theme uses the same section keys, so switching a product's style keeps
// all of its uploaded images — including when it goes back to the default page.
const LANDING_SECTIONS: LandingSection[] = [
  {
    id: "highlights",
    label: "What makes it different",
    hint: "One wide banner shown under the highlight pillars.",
    aspect: "16/9",
    max: 1,
  },
  {
    id: "benefits",
    label: "Benefits that build over time",
    hint: "Square images for the benefits carousel. Captions come from the product's Benefits list.",
    aspect: "1/1",
    max: 6,
  },
  {
    id: "ingredients",
    label: "Ingredients",
    hint: "One wide banner shown above the ingredient chips.",
    aspect: "16/9",
    max: 1,
  },
  {
    id: "howToUse",
    label: "How to use",
    hint: "Square images for the numbered steps. The text comes from the product's How to use field.",
    aspect: "1/1",
    max: 3,
  },
  {
    id: "reviews",
    label: "Reviews",
    hint: "Square lifestyle images shown above the real customer reviews.",
    aspect: "1/1",
    max: 6,
  },
];

const FLEXITOL_ONLY = ["flexitol"] as const;

const kapivaSections: LandingSection[] = [
  { id: "hero", label: "Gallery cover", hint: "Square campaign image. Keep the full pack in view.", aspect: "1/1", max: 1 },
  ...LANDING_SECTIONS.map((section): LandingSection => section.aspect === "1/1" ? section : {
    ...section,
    aspect: "1/1",
    hint: section.id === "highlights" ? "Square pack photo alongside the highlights." : "Square ingredient photo.",
  }),
];

const routineCopy = {
  label: "Care routine",
  labelAr: "روتين العناية",
  description: "Start with how to use the product, then present the benefits alongside large photos.",
  descriptionAr: "تظهر طريقة الاستخدام أولًا، ثم الفوائد بجوار صور كبيرة.",
};
const quickCopy = {
  label: "Quick shop",
  labelAr: "تسوّق سريع",
  description: "A compact shopping view with a gallery and expandable product details.",
  descriptionAr: "واجهة مختصرة للتسوّق مع معرض صور وتفاصيل يمكن فتحها حسب الحاجة.",
};

const campaignSections: LandingSection[] = [
  { id: "hero", label: "Gallery cover", hint: "Landscape campaign photo with the whole pack in view.", aspect: "16/9", max: 1 },
  ...LANDING_SECTIONS.map((section): LandingSection => {
    if (section.id === "highlights") return { ...section, aspect: "1/1", hint: "A square detail beside the key highlights." };
    if (section.id === "ingredients") return { ...section, aspect: "1/1", hint: "Square image beside the ingredients." };
    return section;
  }),
  { id: "closing", label: "Closing banner", hint: "A landscape product photo beside the final shopping controls.", aspect: "16/9", max: 1 },
];

const campaignLabels = {
  hartington: [["Studio", "الاستوديو"], ["Care journal", "دليل العناية"], ["Essentials", "الأساسيات"]],
  phytophar: [["Spectrum", "الطيف"], ["Daily guide", "الدليل اليومي"], ["At a glance", "نظرة سريعة"]],
  lafes: [["Fresh Air", "نسمة منعشة"], ["Care routine", "روتين العناية"], ["Quick shop", "تسوّق سريع"]],
  hualunhongli: [["Thermal Flow", "موجة دفء"], ["Care routine", "روتين العناية"], ["Quick shop", "تسوّق سريع"]],
} as const;

function campaignThemes(brand: keyof typeof campaignLabels): LandingTheme[] {
  const [showcase, routine, quick] = campaignLabels[brand];
  const shared = { brands: [brand], sections: campaignSections };
  return [
    {
      ...shared, id: brand + "_showcase", shopLayout: "aqua",
      label: showcase[0], labelAr: showcase[1],
      description: "A panoramic gallery with highlights and direct links to each section.",
      descriptionAr: "معرض بانورامي مع أبرز المميزات وروابط مباشرة لكل قسم.",
    },
    {
      ...shared, id: brand + "_routine", shopLayout: "routine",
      label: routine[0], labelAr: routine[1],
      description: "An illustrated guide starting with directions, followed by the benefits and ingredients.",
      descriptionAr: "دليل مصوّر يبدأ بطريقة الاستخدام ثم الفوائد والمكونات.",
    },
    {
      ...shared, id: brand + "_quick", shopLayout: "quick",
      label: quick[0], labelAr: quick[1],
      description: "Compact product gallery with expandable details and shopping controls.",
      descriptionAr: "معرض مختصر مع تفاصيل قابلة للفتح وخيارات التسوّق.",
    },
  ];
}

export const LANDING_THEMES: LandingTheme[] = [
  {
    id: "gold_landing",
    label: "Gold landing page",
    description:
      "Full-width landing page with a sticky nav, highlight band, benefits carousel, numbered steps and a closing call to action.",
    // The legacy layout stays on every brand that could already pick it.
    // Flexitol products choose between their own three styles instead.
    excludedBrands: FLEXITOL_ONLY,
    sections: LANDING_SECTIONS,
  },
  {
    id: "flexitol_aqua",
    label: "Aqua",
    labelAr: "واجهة مائية",
    description:
      "A blue, water-inspired product gallery with illustrated benefits and links to each section.",
    descriptionAr:
      "معرض صور بخلفية مائية زرقاء، وبطاقات مصوّرة للفوائد وروابط لأقسام المنتج.",
    brands: FLEXITOL_ONLY,
    sections: LANDING_SECTIONS,
  },
  {
    id: "flexitol_routine",
    ...routineCopy,
    brands: FLEXITOL_ONLY,
    sections: LANDING_SECTIONS,
  },
  {
    id: "flexitol_quick",
    ...quickCopy,
    brands: FLEXITOL_ONLY,
    sections: LANDING_SECTIONS,
  },
  {
    id: "abc_botanical",
    label: "Botanical Pure",
    labelAr: "النقاء النباتي",
    description: "Colors matched to the pack, with a zoomable gallery, benefit cards and section links.",
    descriptionAr: "واجهة بألوان العبوة ومعرض صور قابل للتكبير وبطاقات للفوائد وروابط لأقسام المنتج.",
    brands: ["abc"],
    sections: [
      { id: "hero", label: "Gallery cover", hint: "Use a square image with the product centered. The original pack stays in the gallery.", aspect: "1/1", max: 1 },
      ...LANDING_SECTIONS,
      { id: "closing", label: "Closing banner", hint: "Keep the product on the left and space for text on the right.", aspect: "16/9", max: 1 },
    ],
  },
  {
    id: "kapiva_peaks",
    kapivaLayout: "peaks",
    label: "Gold Peaks",
    labelAr: "القمم الذهبية",
    description: "Mountain cover, tiled product gallery, illustrated benefits and usage guide.",
    descriptionAr: "غلاف جبلي ومعرض صور شبكي وفوائد مصوّرة ودليل الاستخدام.",
    brands: ["kapiva"],
    sections: kapivaSections,
  },
  { id: "kapiva_routine", ...routineCopy, kapivaLayout: "routine", brands: ["kapiva"], sections: kapivaSections },
  { id: "kapiva_quick", ...quickCopy, kapivaLayout: "quick", brands: ["kapiva"], sections: kapivaSections },
  ...campaignThemes("hartington"),
  ...campaignThemes("phytophar"),
  ...campaignThemes("lafes"),
  ...campaignThemes("hualunhongli"),
];

/**
 * Looks a theme up by id alone, ignoring the brand.
 *
 * Kept for callers that have no product context. Anything resolving a
 * product's own theme must use `findProductLandingTheme` so a style stored
 * for another brand never renders.
 */
export function findLandingTheme(id: unknown): LandingTheme | null {
  if (typeof id !== "string" || !id) return null;
  return LANDING_THEMES.find((theme) => theme.id === id) ?? null;
}

/**
 * Whether a stored theme id may be used by a brand.
 *
 * The default layout (empty string) is always allowed. Any other value must
 * name a known theme that is not restricted away from the brand, so unknown
 * ids and another brand's styles are both refused.
 */
export function isLandingThemeAllowedForBrand(id: unknown, brand: string): boolean {
  if (id === NO_LANDING_THEME) return true;
  const theme = findLandingTheme(id);
  if (!theme) return false;
  if (theme.brands && !theme.brands.includes(brand)) return false;
  if (theme.excludedBrands?.includes(brand)) return false;
  return true;
}

/**
 * Resolves the landing theme a product should render, given its brand.
 *
 * Returns null for the default product page: no theme selected, an unknown
 * id, or a style that does not belong to the product's brand.
 */
export function findProductLandingTheme(id: unknown, brand: string): LandingTheme | null {
  return isLandingThemeAllowedForBrand(id, brand) ? findLandingTheme(id) : null;
}

/** Themes a brand may be given, in registry order. */
export function landingThemeOptionsForBrand(brand: string): LandingTheme[] {
  return LANDING_THEMES.filter((theme) => isLandingThemeAllowedForBrand(theme.id, brand));
}

/**
 * The id to store for a brand: the given one when the brand may use it,
 * otherwise the default layout. Used wherever a brand change or a stale value
 * must not leave a style the brand cannot render.
 */
export function normalizeLandingThemeForBrand(id: unknown, brand: string): string {
  return typeof id === "string" && isLandingThemeAllowedForBrand(id, brand) ? id : NO_LANDING_THEME;
}

/** Admin-facing theme name in the active language. */
export function landingThemeLabel(theme: LandingTheme, lang: string): string {
  return lang === "ar" && theme.labelAr ? theme.labelAr : theme.label;
}

/** Admin-facing theme description in the active language. */
export function landingThemeDescription(theme: LandingTheme, lang: string): string {
  return lang === "ar" && theme.descriptionAr ? theme.descriptionAr : theme.description;
}

export type LandingAssets = Record<string, string[]>;

/**
 * Normalises the `landing_assets` jsonb into one array per section of the
 * given theme.
 *
 * The stored value is admin-authored jsonb, so it can be absent, null, a
 * non-object, or hold keys for a theme that was since switched. Every one of
 * those resolves to empty arrays rather than throwing — a malformed setting
 * must not take a product page down.
 */
export function resolveLandingAssets(
  theme: LandingTheme | null,
  raw: unknown,
): LandingAssets {
  const out: LandingAssets = {};
  if (!theme) return out;

  const source =
    raw && typeof raw === "object" && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  for (const section of theme.sections) {
    const value = source[section.id];
    const urls = Array.isArray(value) ? value : [];
    out[section.id] = urls
      .filter((url): url is string => typeof url === "string" && url.trim().length > 0)
      .slice(0, section.max);
  }
  return out;
}
