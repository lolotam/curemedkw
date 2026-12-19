import { existsSync } from "node:fs";
import { expect, it } from "vitest";
import { findProductLandingTheme } from "./landingThemes";
import { productLandingAssets } from "./productLandingAssets";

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
