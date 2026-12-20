import { resolveLandingAssets, type LandingAssets, type LandingTheme } from "./landingThemes";

const heelBalm = "/landing/flexitol-heel-balm";
const heelBalmAssets: LandingAssets = {
  highlights: [`${heelBalm}/highlights.jpg`],
  benefits: [1, 2, 3].map(n => `${heelBalm}/benefits-0${n}.jpg`),
  ingredients: [`${heelBalm}/ingredients.jpg`],
  howToUse: [`${heelBalm}/howToUse.jpg`],
};

const bodyWash = "/landing/abc-body-wash-500ml";
const bodyWashAssets: LandingAssets = {
  hero: [`${bodyWash}/botanical.jpg`],
  benefits: ["tea-tree", "lather", "routine"].map(name => `${bodyWash}/${name}.jpg`),
  howToUse: [`${bodyWash}/routine.jpg`],
  closing: [`${bodyWash}/closing.jpg`],
};

// The editor and storefront must agree on the initial artwork. Never persist
// the defaults on read. A saved empty array means the editor removed the images.
export function productLandingAssets(
  theme: LandingTheme | null,
  brand: string,
  slug: string,
  saved: LandingAssets,
) {
  if (theme?.id === "abc_botanical" && brand === "abc" &&
    slug === "australian-body-care-tea-tree-oil-body-wash-500ml") {
    return resolveLandingAssets(theme, { ...bodyWashAssets, ...saved });
  }
  const usePack = brand === "flexitol" && slug === "heel-balm" && theme?.id.startsWith("flexitol_");
  return resolveLandingAssets(theme, usePack ? { ...heelBalmAssets, ...saved } : saved);
}
