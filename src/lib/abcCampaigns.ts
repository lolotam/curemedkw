// Use the exact storefront slug. Kits, scents, sizes and packaging editions
// can differ even when the catalog category or product name is identical.
export const ABC_PACKS: ReadonlyMap<string, string> = new Map([
  ["australian-body-care-tea-tree-oil-body-wash-lem-myrtle-500ml", "citron"],
  ["australian-body-care-wash-body-lotion-set", "citron"],
  ["australian-bodycare-aloe-vera-gel-200ml-lemon-myrtle", "citron"],
  ["australian-bodycare-teatree-oil-bodylotion-200ml-lemonmyrtle", "citron"],
  ["australian-body-care-anti-lice-treatment-100ml", "clay"],
  ["australian-body-care-anti-lice-treatment-100ml-2", "clay"],
  ["australian-body-care-tea-tree-oil-hair-rinse-shampoo-200ml", "clay"],
  ["australian-bodycare-anti-lice-treatment-100ml", "clay"],
  ["australian-body-care-blemish-serum-30ml", "copper"],
  ["australian-body-care-hyaluronic-serum-30ml", "copper"],
  ["australian-body-care-panthenol-serum-30ml", "copper"],
  ["australian-body-care-peeling-serum-30ml", "copper"],
  ["australian-body-care-pre-aging-serum-30ml", "copper"],
  ["australian-body-care-squalane-serum-30ml", "copper"],
  ["australian-body-care-tea-tree-oil-on-the-spot-stick-9ml", "copper"],
  ["face-wipes-24-pcs", "copper"],
  ["australian-body-care-hair-clean-shampoo-200ml-lemon-myrtle", "honey"],
  ["australian-body-care-hair-clean-shampoo-lemon-myrtle-250ml", "honey"],
  ["australian-body-care-tea-tree-oil-hair-clean-shampoo-500ml", "honey"],
  ["australian-body-care-body-wash-body-lotion-set", "lagoon"],
  ["australian-body-care-tea-tree-oil-body-wash-mint-500ml", "lagoon"],
  ["australian-body-care-tea-tree-oil-foot-spray-150ml", "lagoon"],
  ["australian-body-care-wash-balm-set", "lagoon"],
  ["australian-body-care-castor-oil-100ml", "leaf"],
  ["australian-body-care-tea-tree-oil-body-wash-500ml", "leaf"],
  ["australian-body-care-tea-tree-oil-pure-oil-concentrate-10ml", "leaf"],
  ["tea-tree-oil-mouth-wash-for-a-good-oral-hygiene", "mint"],
  ["tea-tree-oil-tooth-paste-fresh-mint", "mint"],
  ["tea-tree-oil-toothpaste-coconut-zinc", "mint"],
  ["australian-body-care-femigel-5x7ml", "plum"],
  ["australian-body-care-intim-deo-100ml", "plum"],
  ["australian-body-care-intimate-deo-wash-set", "plum"],
  ["australian-body-care-tea-tree-oil-intim-wash-1000ml", "plum"],
  ["australian-body-care-tea-tree-oil-intim-wash-200ml", "plum"],
  ["australian-body-care-tea-tree-oil-intim-wash-500ml", "plum"],
  ["australian-body-care-tea-tree-oil-face-cream-50ml", "rose"],
  ["australian-body-care-tea-tree-oil-facial-wash-100ml", "rose"],
  ["abc-body-lotion-200-ml-black", "slate"],
  ["australian-body-care-tea-tree-oil-body-balm-200ml", "slate"],
  ["australian-body-care-tea-tree-oil-body-oil-150ml", "slate"],
  ["australian-body-care-tea-tree-oil-body-wash-1000ml", "slate"],
  ["australian-body-care-tea-tree-oil-body-wash-200ml", "slate"],
  ["australian-body-care-tea-tree-oil-hand-wash-500ml", "slate"],
]);

// The angled applicators, wide packet and paired products need extra room.
const WIDE_PACKS = new Set([
  "australian-body-care-femigel-5x7ml",
  "face-wipes-24-pcs",
  "australian-body-care-wash-balm-set",
  "australian-body-care-wash-body-lotion-set",
  "australian-body-care-body-wash-body-lotion-set",
  "australian-body-care-intimate-deo-wash-set",
]);

export function botanicalCampaign(slug: string) {
  const tone = ABC_PACKS.get(slug);
  if (!tone) return null;
  const image = slug === "australian-body-care-tea-tree-oil-body-wash-500ml"
    ? "/landing/abc-body-wash-500ml/botanical.jpg"
    : `/landing/abc-botanical/${slug}.webp`;
  return { tone, image, wide: WIDE_PACKS.has(slug) };
}
