import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { findProductLandingTheme } from "./landingThemes";
import { productLandingAssets } from "./productLandingAssets";
import { ABC_PACKS, botanicalCampaign } from "./abcCampaigns";
import { lafesCampaigns } from "./lafesCampaigns";
import { campaignDetails, campaignIngredients } from "./productCampaigns";

it("groups wrapped ingredient bullets and translates only exact catalogue terms", () => {
  expect(campaignIngredients(["• Walnut Extract"], true)).toEqual(["مستخلص الجوز"]);
  expect(campaignIngredients(["Key Ingredients", "• Walnut Extract", "— detail"], false))
    .toEqual(["Walnut Extract — detail"]);
  expect(campaignIngredients(["المكونات الرئيسية", "• Walnut Extract — نص", "إضافي", "• B"], true))
    .toEqual(["مستخلص الجوز — نص إضافي", "B"]);
  expect(campaignIngredients(["Walnut Extract", "C"], false)).toEqual(["Walnut Extract", "C"]);
  expect(campaignIngredients(["Walnut Extract", "Unlisted"], true)).toEqual(["مستخلص الجوز", "Unlisted"]);
});

it.each([
  ...lafesCampaigns.map(item => [item.brand, item.slug]),
  ["hualunhongli", "hualun-self-heating-fir-theraplast-last-12-hours-4pcs"],
  ["hartington", "lazonail-nail-care-gel"],
  ["hartington", "nasodren-nasal-spray-50mg"],
  ["hartington", "lazo-be-feet"],
  ["hartington", "lazolex"],
  ["phytophar", "lyso-syrup-100ml"],
  ["phytophar", "lyso-30mg-30-capsules"],
])("uses only the matching %s artwork for %s in all three layouts", (brand, slug) => {
  const other = brand === "hartington" ? "phytophar" : "hartington";
  for (const variant of ["showcase", "routine", "quick"]) {
    const id = brand + "_" + variant;
    const theme = findProductLandingTheme(id, brand);
    expect(findProductLandingTheme(id, other)).toBeNull();
    const assets = productLandingAssets(theme, brand, slug, {});
    expect(Object.values(assets).flat()).toHaveLength(6);
    for (const key of ["hero", "highlights", "benefits", "ingredients", "howToUse", "closing"]) {
      const url = `/landing/${brand}/${slug}/${key}.webp`;
      expect(assets[key]).toEqual([url]);
      expect(existsSync("public" + url)).toBe(true);
    }
    expect(productLandingAssets(theme, other, slug, {}).hero).toEqual([]);
    expect(productLandingAssets(theme, brand, slug + "-new", {}).hero).toEqual([]);
    expect(productLandingAssets(theme, brand, slug, { closing: [], hero: ["/own.jpg"] }))
      .toMatchObject({ closing: [], hero: ["/own.jpg"], benefits: assets.benefits });
  }
});

it("respects removed and replaced Hualun images in Gold", () => {
  const brand = "hualunhongli", slug = "hualun-self-heating-fir-theraplast-last-12-hours-4pcs";
  const art = productLandingAssets(findProductLandingTheme("gold_landing", brand), brand, slug,
    { ingredients: [], highlights: ["/custom.webp"] });
  expect(art).toMatchObject({
    ingredients: [], highlights: ["/custom.webp"], howToUse: [`/landing/${brand}/${slug}/howToUse.webp`],
  });
});

it("limits bilingual fallback text to the exact matching product", () => {
  for (const ar of [true, false]) {
    const nasal = campaignDetails("hartington", "nasodren-nasal-spray-50mg", ar);
    expect(nasal.usage).toContain(ar ? "لا تستنشق" : "Do not inhale");
    expect(nasal.ingredients).toHaveLength(2);
    expect(nasal.benefits).toHaveLength(1);
    expect(campaignDetails("phytophar", "lyso-syrup-100ml", ar).usage).toContain(ar ? "الصيدلي" : "pharmacist");
    expect(campaignDetails("hartington", "lyso-syrup-100ml", ar)).toBeUndefined();
  }
});

it.each(["flexitol_aqua", "flexitol_routine", "flexitol_quick"])(
  "scopes the supplied Heel Balm artwork to its product in %s",
  id => {
    const theme = findProductLandingTheme(id, "flexitol");
    const assets = productLandingAssets(theme, "flexitol", "heel-balm", {});
    const urls = Object.values(assets).flat();
    expect(new Set(urls).size).toBe(6);
    for (const url of urls) expect(existsSync(`public${url}`)).toBe(true);
    expect(productLandingAssets(theme, "flexitol", "heel-balm-2", {}).benefits).toEqual([]);
    expect(productLandingAssets(theme, "kapiva", "heel-balm", {}).highlights).toEqual([]);
    expect(productLandingAssets(null, "flexitol", "heel-balm", {})).toEqual({});
  },
);

it("preserves uploaded artwork and explicit removals without modifying the saved object", () => {
  const theme = findProductLandingTheme("flexitol_aqua", "flexitol");
  const saved = { highlights: ["/own.jpg"], benefits: [] };
  const assets = productLandingAssets(theme, "flexitol", "heel-balm", saved);
  expect(assets.highlights).toEqual(["/own.jpg"]);
  expect(assets.benefits).toEqual([]);
  expect(assets.ingredients).toHaveLength(1);
  expect(Object.keys(saved)).toEqual(["highlights", "benefits"]);
});

const TEA_TREE_SLUG = "australian-body-care-tea-tree-oil-body-wash-500ml";
const BOTANICAL_EMPTY_SECTIONS = {
  hero: [],
  highlights: [],
  benefits: [],
  ingredients: [],
  howToUse: [],
  reviews: [],
  closing: [],
};

it("assigns unique artwork to every reviewed ABC pack, including similar sizes and scents", () => {
  const theme = findProductLandingTheme("abc_botanical", "abc");
  const covers = new Set<string>();
  for (const slug of ABC_PACKS.keys()) {
    const assets = productLandingAssets(theme, "abc", slug, {});
    expect(assets.hero).toHaveLength(1);
    expect(assets.closing).toHaveLength(1);
    for (const url of Object.values(assets).flat()) expect(existsSync(`public${url}`)).toBe(true);
    covers.add(assets.hero[0]);
    if (slug !== TEA_TREE_SLUG) {
      expect(assets.hero).toEqual([`/landing/abc-botanical/${slug}.webp`]);
      expect(assets.closing).toEqual(assets.hero);
      expect(assets.benefits).toEqual([]);
    }
    expect(productLandingAssets(theme, "abc", slug, { hero: [], closing: [] }).hero).toEqual([]);
    expect(productLandingAssets(theme, "abc", slug, { closing: ["/custom.jpg"] }).closing).toEqual(["/custom.jpg"]);
  }
  expect(covers.size).toBe(43);
  expect(botanicalCampaign(TEA_TREE_SLUG)?.tone).toBe("leaf");
  expect(botanicalCampaign(TEA_TREE_SLUG.replace("500ml", "mint-500ml"))?.tone).toBe("lagoon");
  expect(botanicalCampaign(TEA_TREE_SLUG.replace("500ml", "lem-myrtle-500ml"))?.tone).toBe("citron");
  expect(botanicalCampaign(TEA_TREE_SLUG + "-copy")).toBeNull();
  expect(botanicalCampaign("constructor")).toBeNull();
});

it("supplies the Tea Tree Body Wash pack only for its ABC botanical product", () => {
  const theme = findProductLandingTheme("abc_botanical", "abc");
  const assets = productLandingAssets(theme, "abc", TEA_TREE_SLUG, {});
  expect(assets.hero).toHaveLength(1);
  expect(assets.benefits).toHaveLength(3);
  expect(assets.howToUse).toHaveLength(1);
  expect(assets.closing).toHaveLength(1);
  const urls = Object.values(assets).flat();
  expect(urls).toHaveLength(6);
  for (const url of urls) {
    expect(typeof url).toBe("string");
    expect(url.length).toBeGreaterThan(0);
  }
});

it("lets saved values, including empty arrays, override each Tea Tree pack section", () => {
  const theme = findProductLandingTheme("abc_botanical", "abc");
  const saved = { hero: [], benefits: ["/own.png"] };
  const assets = productLandingAssets(theme, "abc", TEA_TREE_SLUG, saved);
  expect(assets.hero).toEqual([]);
  expect(assets.benefits).toEqual(["/own.png"]);
  expect(assets.howToUse).toHaveLength(1);
  expect(assets.closing).toHaveLength(1);
  expect(Object.keys(saved)).toEqual(["hero", "benefits"]);
});

it("honours the explicit removal of every Tea Tree pack section", () => {
  const theme = findProductLandingTheme("abc_botanical", "abc");
  const emptied = { hero: [], benefits: [], howToUse: [], closing: [] };
  const assets = productLandingAssets(theme, "abc", TEA_TREE_SLUG, emptied);
  expect(assets).toEqual(BOTANICAL_EMPTY_SECTIONS);
});

it("gives the Tea Tree pack to no other slug, brand or theme", () => {
  const botanical = findProductLandingTheme("abc_botanical", "abc");
  const gold = findProductLandingTheme("gold_landing", "kapiva");
  expect(productLandingAssets(botanical, "abc", "another-product", {})).toEqual(
    BOTANICAL_EMPTY_SECTIONS,
  );
  expect(productLandingAssets(botanical, "kapiva", TEA_TREE_SLUG, {})).toEqual(
    BOTANICAL_EMPTY_SECTIONS,
  );
  expect(productLandingAssets(gold, "abc", TEA_TREE_SLUG, {})).toEqual({
    highlights: [],
    benefits: [],
    ingredients: [],
    howToUse: [],
    reviews: [],
  });
  expect(productLandingAssets(null, "abc", TEA_TREE_SLUG, {})).toEqual({});
});
