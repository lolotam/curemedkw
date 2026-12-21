// Storefront branding keys are public. Store only a design identifier in each.
export const PAGE_STYLE_KEYS = {
  cart: "branding_cart_page_style",
  checkout: "branding_checkout_page_style",
} as const;

export type ShopPage = keyof typeof PAGE_STYLE_KEYS;
export const PAGE_STYLES = ["default", "coast", "oasis", "express"] as const;
export type PageStyle = typeof PAGE_STYLES[number];

export function pageStyle(value: unknown): PageStyle {
  return PAGE_STYLES.find(style => style === value) ?? "default";
}
