export const GALLERY_AUTOPLAY_KEY = "product_gallery_autoplay";
export const GALLERY_INTERVAL_MS = 4000;

// A missing settings row resolves to true via useSiteSetting. Undefined means
// that the read hasn't succeeded yet. Don't start an inherited gallery early.
export function galleryAutoplay(global: unknown, override?: boolean | null) {
  if (typeof override === "boolean") return override;
  return global !== undefined && global !== false;
}
