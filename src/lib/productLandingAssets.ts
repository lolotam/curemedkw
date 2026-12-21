import { resolveLandingAssets, type LandingAssets, type LandingTheme } from "./landingThemes";
import { botanicalCampaign } from "./abcCampaigns";
import { campaignArtwork } from "./productCampaigns";

export function hasClassicCampaign(brand: string) {
  return brand === "lafes" || brand === "hualunhongli";
}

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
  if ((theme?.shopLayout && theme.brands?.includes(brand)) || (theme?.id === "gold_landing" && hasClassicCampaign(brand))) {
    return resolveLandingAssets(theme, { ...campaignArtwork(brand, slug), ...saved });
  }
  if (theme?.id === "abc_botanical" && brand === "abc") {
    const campaign = botanicalCampaign(slug);
    if (campaign) {
      // One download supplies both the square gallery crop and wider closing
      // composition. The original wash has a separate, left-aligned banner.
      const defaults = campaign.image === bodyWashAssets.hero[0]
        ? bodyWashAssets
        : { hero: [campaign.image], closing: [campaign.image] };
      return resolveLandingAssets(theme, { ...defaults, ...saved });
    }
  }
  const usePack = brand === "flexitol" && slug === "heel-balm" && theme?.id.startsWith("flexitol_");
  return resolveLandingAssets(theme, usePack ? { ...heelBalmAssets, ...saved } : saved);
}
