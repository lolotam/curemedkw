/**
 * Content rules for the Flexitol product landings.
 *
 * Pure functions only, so the storefront and its tests share them without
 * pulling in React. Nothing here writes copy: each helper either picks the
 * localised field, guards the brand, or splits text the product already has.
 */

/** The only brand allowed to render the Flexitol styles. */
export const FLEXITOL_BRAND = "flexitol";

export type FlexitolVariant = "aqua" | "routine" | "quick";

const arabicUnits: Record<string, string> = { ml: "مل", g: "جم", gm: "جم" };

function arabicCount(amount: string, singular: string, dual: string, plural: string) {
  const n = Number(amount);
  if (n === 2) return dual;
  const few = Number.isInteger(n) && n % 100 >= 3 && n % 100 <= 10;
  return amount + " " + (few ? plural : singular);
}

/** Translate known pack formats without changing the stored variant or guessing sizes. */
export function landingSize(value: string, lang: string): string {
  if (lang !== "ar" || !value) return value;
  const size = value.trim();
  const dimensions = /^(\d+)\s*[x×]\s*(\d+)\s*cm$/i.exec(size);
  if (dimensions) return dimensions[1] + " × " + dimensions[2] + " سم";
  const capsules = /^(\d+)\s*(?:caps?|capsules?)$/i.exec(size);
  if (capsules) return arabicCount(capsules[1], "كبسولة", "كبسولتان", "كبسولات");
  const kit = /^(\d+)-piece kit$/i.exec(size);
  if (kit) return "مجموعة من " + arabicCount(kit[1], "قطعة", "قطعتين", "قطع");
  const pack = /^(\d+)\s*pcs\.?(?:\s*\((\d+)\s*ml each\))?$/i.exec(size);
  if (pack) return pack[2] ? pack[1] + " × " + pack[2] + " مل" : arabicCount(pack[1], "قطعة", "قطعتان", "قطع");
  const sizes = size.split(/\s*,\s*/);
  const parts = sizes.map(item => /^(?:(\d+)\s*[x×]\s*)?(\d+(?:\.\d+)?)\s*(ml|gm?|oz)$/i.exec(item));
  if (parts.some(part => !part)) return value;
  return parts.map(part => {
    const [, count, amount, unit] = part!;
    const quantity = unit.toLowerCase() === "oz"
      ? arabicCount(amount, "أونصة", "أونصتان", "أونصات")
      : amount + " " + arabicUnits[unit.toLowerCase()];
    return (count ? count + " × " : "") + quantity;
  }).join("، ");
}

/** Plain copy for metadata, without the description editor's formatting. */
export function descriptionSnippet(text: string) {
  return text
    .replace(/^\s*(?:-{3,}|\*{3,}|_{3,})\s*$/gm, " ")
    .replace(/^\s*(?:#{1,6}|[-*+•]|\d+[.)])\s+/gm, "")
    .replace(/(\*{1,2})([^*]+?)\1/g, "$2")
    .replace(/&nbsp;|\s+/g, " ")
    .trim();
}

/** Landing-theme ids stored on a product, mapped to the layout they select. */
export const FLEXITOL_THEME_VARIANTS: Readonly<Record<string, FlexitolVariant>> = {
  flexitol_aqua: "aqua",
  flexitol_routine: "routine",
  flexitol_quick: "quick",
};

const isOwn = (id: string) =>
  Object.prototype.hasOwnProperty.call(FLEXITOL_THEME_VARIANTS, id);

/** Whether an id names one of the three Flexitol styles. */
export function isFlexitolThemeId(id: unknown): boolean {
  return typeof id === "string" && isOwn(id);
}

/**
 * Brand guard: the layout a Flexitol theme selects, or null.
 *
 * A Flexitol style never resolves for another brand, whatever the stored
 * theme id says, so a product that changed brand or was imported with the
 * wrong style falls back to the classic page.
 */
export function resolveFlexitolVariant(
  id: unknown,
  brand: unknown,
): FlexitolVariant | null {
  if (brand !== FLEXITOL_BRAND || typeof id !== "string" || !isOwn(id)) return null;
  return FLEXITOL_THEME_VARIANTS[id];
}

/** Main image first, then the gallery, without blanks or repeats. */
export function galleryImages(mainImage: unknown, gallery: unknown): string[] {
  const rest = Array.isArray(gallery) ? gallery : [];
  const all = [mainImage, ...rest].filter(
    (src): src is string => typeof src === "string" && src.trim() !== "",
  );
  return all.filter((src, index) => all.indexOf(src) === index);
}

export interface Lead {
  lead: string;
  body: string;
}

const SENTENCE = /^(.{3,120}?[.!?؟。])\s+(.+)$/s;
const LABELLED = /^(.{3,60}?)\s*[:–—]\s+(.+)$/s;

/**
 * Splits a benefit into a heading and a supporting line.
 *
 * "Intense hydration. Keeps heels soft all day." becomes a heading plus a
 * sentence; a single phrase stays whole. The words are never changed.
 */
export function splitLead(text: string): Lead {
  const value = text.trim();
  if (!value) return { lead: "", body: "" };
  const sentence = SENTENCE.exec(value);
  if (sentence) return { lead: trimStop(sentence[1]), body: sentence[2].trim() };
  const labelled = LABELLED.exec(value);
  if (labelled) return { lead: labelled[1].trim(), body: labelled[2].trim() };
  return { lead: value, body: "" };
}

const trimStop = (text: string) => text.trim().replace(/\.$/, "");

// The importer writes list markers into free-text fields; the storefront must
// not show them back to the shopper.
const LIST_MARKER = /^(?:[-*+•]\s+|\d+[.)]\s+)/;

/** How-to-use text as steps: one per line, without list markers or blanks. */
export function usageSteps(usage: string): string[] {
  if (typeof usage !== "string") return [];
  return usage
    .split(/\r?\n/)
    .map((line) => line.trim().replace(LIST_MARKER, "").trim())
    .filter(Boolean);
}
