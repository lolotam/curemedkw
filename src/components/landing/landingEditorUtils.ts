import { useI18n } from "@/lib/i18n";
import type { Product } from "@/lib/db";
import {
  instagramReelLink, isLandingInterval, isLandingLimit, isLandingPlainText, landingUsesAutomatic, PRODUCT_SHELVES,
  resolveLandingItemProduct, safeLandingLink, safeLandingMedia, type LandingDocument, type LandingText,
} from "@/lib/landingBuilder";

export function useBuilderText() {
  const { lang } = useI18n();
  return (en: string, ar: string) => lang === "ar" ? ar : en;
}

export function reorder<T>(list: T[], index: number, delta: number): T[] {
  const next = index + delta;
  if (index < 0 || next < 0 || next >= list.length) return list;
  const items = [...list];
  [items[index], items[next]] = [items[next], items[index]];
  return items;
}
const invalidUrl = (value: string | undefined, validate: (value: string) => string | undefined) =>
  !!value && !validate(value);

const invalidText = (...values: (LandingText | undefined)[]) =>
  values.some((value) => value && (!isLandingPlainText(value.en) || !isLandingPlainText(value.ar)));

export function validateLandingDraft(document: LandingDocument, products: readonly Product[]) {
  if (invalidText(document.footer.description)) return "text";
  if ([document.header.logo, document.footer.logo].some((logo) => invalidUrl(logo, safeLandingMedia))) return "link";
  for (const link of [...document.header.links, ...document.footer.links]) {
    if (invalidText(link.title)) return "text";
    if (invalidUrl(link.href, safeLandingLink)) return "link";
  }
  for (const section of document.sections) {
    const { interval, limit, title, description } = section.settings;
    if (invalidText(title, description)) return "text";
    if (interval !== undefined && !isLandingInterval(interval)) return "interval";
    if (limit !== undefined && !isLandingLimit(limit)) return "limit";
    const automatic = landingUsesAutomatic(section);
    const requiresProduct = PRODUCT_SHELVES.includes(section.type) && !automatic;
    for (const item of section.items) {
      if (invalidText(item.title, item.description, item.label)) return automatic ? "manualText" : "text";
      if (invalidUrl(item.image, safeLandingMedia) || invalidUrl(item.video, safeLandingMedia) ||
          (section.type === "hero" && invalidUrl(item.mobile?.image, safeLandingMedia)) ||
          invalidUrl(item.href, section.type === "reels" ? instagramReelLink : safeLandingLink)) {
        return automatic ? "manualLink" : "link";
      }
      if (requiresProduct && !resolveLandingItemProduct(item, products)) return "product";
    }
  }
}
