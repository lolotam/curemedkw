import { resolveLandingAssets, type LandingAssets, type LandingTheme } from "./landingThemes";

const heelBalm = "/landing/flexitol-heel-balm";
const heelBalmAssets: LandingAssets = {
  highlights: [`${heelBalm}/highlights.jpg`],
  benefits: [1, 2, 3].map(n => `${heelBalm}/benefits-0${n}.jpg`),
  ingredients: [`${heelBalm}/ingredients.jpg`],
  howToUse: [`${heelBalm}/howToUse.jpg`],
};

// The editor and storefront must agree on the initial artwork. Never persist
// the defaults on read. A saved empty array means the editor removed the images.
export function productLandingAssets(
  theme: LandingTheme | null,
  brand: string,
  slug: string,
  saved: LandingAssets,
) {
  const usePack = brand === "flexitol" && slug === "heel-balm" && theme?.id.startsWith("flexitol_");
  return resolveLandingAssets(theme, usePack ? { ...heelBalmAssets, ...saved } : saved);
}
