import { describe, expect, it } from "vitest";
import {
  DEFAULT_LANDING_THEME_OPTION,
  LANDING_THEMES,
  NO_LANDING_THEME,
  findLandingTheme,
  findProductLandingTheme,
  isLandingThemeAllowedForBrand,
  landingThemeLabel,
  landingThemeOptionsForBrand,
  normalizeLandingThemeForBrand,
  resolveLandingAssets,
} from "@/lib/landingThemes";

const GOLD = LANDING_THEMES[0];
const FLEXITOL_STYLES = ["flexitol_aqua", "flexitol_routine", "flexitol_quick"] as const;
const BOTANICAL_ID = "abc_botanical";
const PEAKS_ID = "kapiva_peaks";
const KAPIVA_STYLES = [PEAKS_ID, "kapiva_routine", "kapiva_quick"];
const campaignIds = (brand: string) => ["showcase", "routine", "quick"].map(style => brand + "_" + style);
const BOTANICAL = LANDING_THEMES.find((theme) => theme.id === BOTANICAL_ID)!;
const OTHER_BRANDS = [
  "kapiva",
  "nada",
  "abc",
  "lafes",
  "hartington",
  "phytophar",
  "hualunhongli",
] as const;
const NON_ABC_BRANDS = OTHER_BRANDS.filter((brand) => brand !== "abc");
const SECTION_KEYS = ["highlights", "benefits", "ingredients", "howToUse", "reviews"];

describe("findLandingTheme", () => {
  it.each([
    ["empty string", ""],
    ["unknown id", "not_a_theme"],
    ["null", null],
    ["undefined", undefined],
    ["a number", 7],
    ["an object", { id: "gold_landing" }],
  ])("returns null for %s", (_label, id) => {
    expect(findLandingTheme(id)).toBeNull();
  });

  it("returns the theme for a known id", () => {
    expect(findLandingTheme(GOLD.id)).toBe(GOLD);
  });
});

describe("theme registry", () => {
  it("keeps existing style order and appends each brand's layouts", () => {
    expect(LANDING_THEMES.map((theme) => theme.id)).toEqual([
      "gold_landing",
      ...FLEXITOL_STYLES,
      BOTANICAL_ID,
      ...KAPIVA_STYLES,
      ...campaignIds("hartington"),
      ...campaignIds("phytophar"),
      ...campaignIds("lafes"),
      ...campaignIds("hualunhongli"),
    ]);
  });

  it("names the Flexitol styles in English and Arabic", () => {
    expect(LANDING_THEMES.slice(1, 4).map((theme) => [theme.label, theme.labelAr])).toEqual([
      ["Aqua", "واجهة مائية"],
      ["Care routine", "روتين العناية"],
      ["Quick shop", "تسوّق سريع"],
    ]);
  });

  it("names the ABC botanical style Botanical Pure in English and Arabic", () => {
    expect([BOTANICAL.label, BOTANICAL.labelAr]).toEqual(["Botanical Pure", "النقاء النباتي"]);
  });

  // The storefront layouts read images by section key, and switching styles
  // must not orphan uploads, so the shared styles keep Gold's keys. The ABC
  // botanical style adds hero and closing bookends on top of the same keys.
  it("keeps Gold's sections in every style, including the two with covers", () => {
    for (const theme of LANDING_THEMES) {
      expect(theme.sections.map(section => section.id).filter(id => !["hero", "closing"].includes(id))).toEqual(SECTION_KEYS);
    }
  });

  it("offers editable bookends for campaigns and retains existing cover settings", () => {
    const ids = BOTANICAL.sections.map((section) => section.id);
    expect([...ids].sort()).toEqual([...SECTION_KEYS, "hero", "closing"].sort());
    expect(ids.filter((id) => (SECTION_KEYS as string[]).includes(id))).toEqual(SECTION_KEYS);
    expect(ids.indexOf("hero")).toBeLessThan(ids.indexOf("closing"));
    for (const theme of LANDING_THEMES) {
      if (theme.id === BOTANICAL_ID) continue;
      expect(theme.sections.some((section) => section.id === "hero")).toBe(KAPIVA_STYLES.includes(theme.id) || !!theme.shopLayout);
      expect(theme.sections.some((section) => section.id === "closing")).toBe(!!theme.shopLayout);
    }
  });

  it("does not give a style a sentinel id that collides with the default option", () => {
    for (const theme of LANDING_THEMES) {
      expect(theme.id).not.toBe(DEFAULT_LANDING_THEME_OPTION);
      expect(theme.id).not.toBe(NO_LANDING_THEME);
    }
  });
});

describe("isLandingThemeAllowedForBrand", () => {
  it("always allows the default layout", () => {
    for (const brand of ["flexitol", ...OTHER_BRANDS]) {
      expect(isLandingThemeAllowedForBrand(NO_LANDING_THEME, brand)).toBe(true);
    }
  });

  it.each(FLEXITOL_STYLES)("allows %s on Flexitol only", (id) => {
    expect(isLandingThemeAllowedForBrand(id, "flexitol")).toBe(true);
    for (const brand of OTHER_BRANDS) {
      expect(isLandingThemeAllowedForBrand(id, brand)).toBe(false);
    }
  });

  it("allows the ABC botanical style on ABC only", () => {
    expect(isLandingThemeAllowedForBrand(BOTANICAL_ID, "abc")).toBe(true);
    expect(isLandingThemeAllowedForBrand(BOTANICAL_ID, "flexitol")).toBe(false);
    for (const brand of NON_ABC_BRANDS) {
      expect(isLandingThemeAllowedForBrand(BOTANICAL_ID, brand)).toBe(false);
    }
  });

  it("keeps Gold on every non-Flexitol brand and off Flexitol", () => {
    for (const brand of OTHER_BRANDS) {
      expect(isLandingThemeAllowedForBrand(GOLD.id, brand)).toBe(true);
    }
    expect(isLandingThemeAllowedForBrand(GOLD.id, "flexitol")).toBe(false);
  });

  it.each([
    ["unknown id", "not_a_theme"],
    ["null", null],
    ["undefined", undefined],
    ["a number", 7],
    ["whitespace", " "],
  ])("refuses %s on every brand", (_label, id) => {
    for (const brand of ["flexitol", ...OTHER_BRANDS]) {
      expect(isLandingThemeAllowedForBrand(id, brand)).toBe(false);
    }
  });
});

describe("findProductLandingTheme", () => {
  it.each(FLEXITOL_STYLES)("resolves %s for a Flexitol product", (id) => {
    expect(findProductLandingTheme(id, "flexitol")).toBe(findLandingTheme(id));
  });

  // A style stored on the wrong brand must fall back to the default page
  // rather than render another brand's layout.
  it.each(FLEXITOL_STYLES)("does not resolve %s for another brand", (id) => {
    for (const brand of OTHER_BRANDS) {
      expect(findProductLandingTheme(id, brand)).toBeNull();
    }
  });

  it("keeps resolving Gold for non-Flexitol products", () => {
    for (const brand of OTHER_BRANDS) {
      expect(findProductLandingTheme(GOLD.id, brand)).toBe(GOLD);
    }
  });

  it("does not resolve Gold for a Flexitol product", () => {
    expect(findProductLandingTheme(GOLD.id, "flexitol")).toBeNull();
  });

  it("resolves the ABC botanical style for an ABC product and no other brand", () => {
    expect(findProductLandingTheme(BOTANICAL_ID, "abc")).toBe(BOTANICAL);
    for (const brand of ["flexitol", ...NON_ABC_BRANDS]) {
      expect(findProductLandingTheme(BOTANICAL_ID, brand)).toBeNull();
    }
  });

  it.each([
    ["empty string", ""],
    ["unknown id", "not_a_theme"],
    ["null", null],
    ["undefined", undefined],
    ["a number", 7],
    ["an object", { id: "flexitol_aqua" }],
  ])("returns null for %s on either brand", (_label, id) => {
    expect(findProductLandingTheme(id, "flexitol")).toBeNull();
    expect(findProductLandingTheme(id, "kapiva")).toBeNull();
  });
});

describe("landingThemeOptionsForBrand", () => {
  it("offers Flexitol its three styles", () => {
    expect(landingThemeOptionsForBrand("flexitol").map((theme) => theme.id)).toEqual([
      ...FLEXITOL_STYLES,
    ]);
  });

  it.each(KAPIVA_STYLES)("restricts %s to Kapiva and retains all square uploads", id => {
    const theme = findProductLandingTheme(id, "kapiva")!;
    expect(theme.sections).toEqual(findLandingTheme(PEAKS_ID)!.sections);
    expect(theme.sections.every(section => section.aspect === "1/1")).toBe(true);
    for (const brand of ["flexitol", ...OTHER_BRANDS.filter(b => b !== "kapiva")]) {
      expect(findProductLandingTheme(id, brand)).toBeNull();
      expect(normalizeLandingThemeForBrand(id, brand)).toBe(NO_LANDING_THEME);
    }
  });

  it("limits Kapiva layouts to their brand and preserves legacy choices", () => {
    for (const brand of NON_ABC_BRANDS) {
      expect(landingThemeOptionsForBrand(brand).map(theme => theme.id))
        .toEqual(brand === "kapiva" ? [GOLD.id, ...KAPIVA_STYLES] :
          ["hartington", "phytophar", "lafes", "hualunhongli"].includes(brand) ? [GOLD.id, ...campaignIds(brand)] : [GOLD.id]);
    }
  });

  it("offers ABC Gold plus its own botanical style", () => {
    expect(landingThemeOptionsForBrand("abc").map((theme) => theme.id)).toEqual([
      GOLD.id,
      BOTANICAL_ID,
    ]);
  });
});

describe("normalizeLandingThemeForBrand", () => {
  it("keeps a style the brand may use", () => {
    expect(normalizeLandingThemeForBrand("flexitol_aqua", "flexitol")).toBe("flexitol_aqua");
    expect(normalizeLandingThemeForBrand(GOLD.id, "kapiva")).toBe(GOLD.id);
    expect(normalizeLandingThemeForBrand(NO_LANDING_THEME, "flexitol")).toBe(NO_LANDING_THEME);
    expect(normalizeLandingThemeForBrand(BOTANICAL_ID, "abc")).toBe(BOTANICAL_ID);
  });

  it("falls back to the default layout for anything the brand may not use", () => {
    expect(normalizeLandingThemeForBrand("flexitol_aqua", "kapiva")).toBe(NO_LANDING_THEME);
    expect(normalizeLandingThemeForBrand(GOLD.id, "flexitol")).toBe(NO_LANDING_THEME);
    expect(normalizeLandingThemeForBrand("not_a_theme", "flexitol")).toBe(NO_LANDING_THEME);
    expect(normalizeLandingThemeForBrand(undefined, "flexitol")).toBe(NO_LANDING_THEME);
    expect(normalizeLandingThemeForBrand(null, "kapiva")).toBe(NO_LANDING_THEME);
    expect(normalizeLandingThemeForBrand(BOTANICAL_ID, "kapiva")).toBe(NO_LANDING_THEME);
  });
});

describe("landingThemeLabel", () => {
  it("uses the Arabic name in Arabic and the English name otherwise", () => {
    const aqua = findLandingTheme("flexitol_aqua")!;
    expect(landingThemeLabel(aqua, "ar")).toBe("واجهة مائية");
    expect(landingThemeLabel(aqua, "en")).toBe("Aqua");
    expect(landingThemeLabel(BOTANICAL, "ar")).toBe("النقاء النباتي");
    expect(landingThemeLabel(BOTANICAL, "en")).toBe("Botanical Pure");
  });

  it("falls back to the English name when a theme has no Arabic one", () => {
    expect(landingThemeLabel(GOLD, "ar")).toBe(GOLD.label);
  });
});

describe("resolveLandingAssets", () => {
  // A malformed or absent jsonb value must never throw: it is admin-authored
  // and a bad save would otherwise take the whole product page down.
  it.each([
    ["absent value", undefined],
    ["null", null],
    ["a string", "garbage"],
    ["a number", 42],
    ["an array", ["/a.png"]],
    ["an empty object", {}],
    ["a partial object", { benefits: ["/b.png"] }],
  ])("returns an array for every section given %s", (_label, raw) => {
    const assets = resolveLandingAssets(GOLD, raw);
    for (const section of GOLD.sections) {
      expect(Array.isArray(assets[section.id])).toBe(true);
    }
  });

  it("returns no sections when no theme is selected", () => {
    expect(resolveLandingAssets(null, { benefits: ["/b.png"] })).toEqual({});
  });

  it("drops entries that are not usable image URLs", () => {
    const assets = resolveLandingAssets(GOLD, {
      benefits: ["/keep.png", "", "   ", null, 3, { url: "/nope.png" }],
    });
    expect(assets.benefits).toEqual(["/keep.png"]);
  });

  it("caps each section at its documented maximum", () => {
    const tooMany = Array.from({ length: 20 }, (_, i) => `/img-${i}.png`);
    const assets = resolveLandingAssets(
      GOLD,
      Object.fromEntries(GOLD.sections.map((s) => [s.id, tooMany])),
    );
    for (const section of GOLD.sections) {
      expect(assets[section.id]).toHaveLength(section.max);
    }
  });

  it("ignores keys that do not belong to the theme", () => {
    const assets = resolveLandingAssets(GOLD, {
      benefits: ["/b.png"],
      retiredSection: ["/orphan.png"],
    });
    expect(Object.keys(assets).sort()).toEqual(
      GOLD.sections.map((s) => s.id).sort(),
    );
  });

  it("resolves the same uploads for every non-ABC style", () => {
    const raw = { highlights: ["/h.png"], benefits: ["/b.png"] };
    for (const theme of LANDING_THEMES) {
      if (theme.id === BOTANICAL_ID) continue;
      expect(resolveLandingAssets(theme, raw)).toEqual({
        ...(KAPIVA_STYLES.includes(theme.id) || theme.shopLayout ? { hero: [] } : {}),
        ...(theme.shopLayout ? { closing: [] } : {}),
        highlights: ["/h.png"],
        benefits: ["/b.png"],
        ingredients: [],
        howToUse: [],
        reviews: [],
      });
    }
  });

  it("resolves the ABC botanical style's uploads across its hero and closing sections too", () => {
    const raw = { highlights: ["/h.png"], benefits: ["/b.png"] };
    expect(resolveLandingAssets(BOTANICAL, raw)).toEqual({
      hero: [],
      highlights: ["/h.png"],
      benefits: ["/b.png"],
      ingredients: [],
      howToUse: [],
      reviews: [],
      closing: [],
    });
  });
});
