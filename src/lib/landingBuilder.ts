import type { Product } from "@/lib/db";
import type { HeroSlide } from "@/lib/heroSlides";
import type { Lang } from "@/lib/i18n";
import { BRANDS } from "@/lib/brands";
import { productCanonicalPath } from "@/lib/siteSeo";

export type LandingText = Record<Lang, string>;
export const copy = (en: string, ar: string): LandingText => ({ en, ar });
export const localized = (value: LandingText | undefined, lang: Lang) =>
  value?.[lang]?.trim() || value?.en?.trim() || value?.ar?.trim() || "";
export const HOME_EDITOR_PATH = "/admin/landing/homepage";
export const PUBLISHED_LANDING_QUERY = ["landing-builder", "published", "curemed"] as const;

export const sectionTitles = {
  hero: copy("Everyday care, thoughtfully selected", "عناية يومية باختيارات مدروسة"),
  categories: copy("Explore by category", "تصفّح حسب الفئة"),
  picks: copy("CureMed picks", "اختيارات كيورميد"),
  banners: copy("Explore collections", "تصفّح المجموعات"),
  needs: copy("Shop by need", "تصفّح حسب احتياجك"),
  arrivals: copy("New arrivals", "وصل حديثًا"),
  brands: copy("Meet our brands", "تعرّف على علاماتنا"),
  spotlight: copy("In the spotlight", "تحت الضوء"),
  deals: copy("Current offers", "العروض الحالية"),
  routine: copy("Build your routine", "رتّب روتين عنايتك"),
  finder: copy("Find your product", "اعثر على منتجك"),
  films: copy("Watch the routine", "شاهد الروتين"),
  reels: copy("CureMed on Instagram", "كيورميد على إنستغرام"),
  sets: copy("Curated collections", "مجموعات مختارة"),
  reviews: copy("Customer reviews", "آراء العملاء"),
  recent: copy("Recently viewed", "شاهدت مؤخرًا"),
  journal: copy("CureMed journal", "مجلة كيورميد"),
  faq: copy("Frequently asked questions", "الأسئلة الشائعة"),
  benefits: copy("How we can help", "كيف نساعدك"),
  cta: copy("We’re here to help", "إحنا هنا لمساعدتك"),
} satisfies Record<string, LandingText>;

export type LandingSectionType = keyof typeof sectionTitles;
export const SECTION_TYPES = Object.keys(sectionTitles) as LandingSectionType[];
export const PRODUCT_SECTIONS: readonly LandingSectionType[] = [
  "hero", "picks", "banners", "arrivals", "spotlight", "deals", "routine", "films", "sets", "reviews", "recent",
];
export const AUTOMATIC_SECTIONS: readonly LandingSectionType[] = [
  "categories", "picks", "needs", "arrivals", "brands", "deals", "finder",
];
export const PRODUCT_SHELVES: readonly LandingSectionType[] = ["picks", "arrivals", "deals"];

export interface LandingItem {
  id: string;
  enabled?: boolean;
  visible?: boolean;
  productId?: string;
  image?: string;
  mobile?: { image: string };
  video?: string;
  href?: string;
  title?: LandingText;
  description?: LandingText;
  label?: LandingText;
}

export interface LandingSection {
  id: string;
  type: LandingSectionType;
  enabled: boolean;
  settings: {
    title?: LandingText;
    description?: LandingText;
    automatic?: boolean;
    limit?: number;
    interval?: number;
  };
  items: LandingItem[];
}

export const landingUsesAutomatic = (section: LandingSection) =>
  AUTOMATIC_SECTIONS.includes(section.type) && section.settings.automatic === true;
export const defaultLandingLimit = (type: LandingSectionType) => type === "brands" ? 12 : 8;
export const isLandingLimit = (value: number) => Number.isInteger(value) && value >= 1 && value <= 24;
export const isLandingInterval = (value: number) => value === 0 || (Number.isInteger(value) && value >= 3 && value <= 30);

export interface LandingLink {
  id: string;
  title: LandingText;
  href: string;
  enabled: boolean;
}

interface LandingChrome {
  logo?: string;
  showLogo: boolean;
  links: LandingLink[];
}

export interface LandingHeader extends LandingChrome {
  variant: "classic" | "compact" | "stacked";
  showMenu: boolean;
}

export interface LandingFooter extends LandingChrome {
  variant: "columns" | "compact";
  showBrands: boolean;
  showContact: boolean;
  showSocial: boolean;
  description?: LandingText;
}

export interface LandingTheme {
  palette: "teal" | "rose" | "slate";
  typography: "editorial" | "sans";
  spacing: "compact" | "comfortable" | "airy";
}

export interface LandingDocument {
  schemaVersion: 1;
  pageKey: "curemed";
  header: LandingHeader;
  footer: LandingFooter;
  theme: LandingTheme;
  sections: LandingSection[];
}

const assetRef = /^asset:[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/;
const unsafeUrlCharacter = /@import|(?:url|expression)\s*\(|[\s\\<>"\p{Cc}]|%(?![0-9a-f]{2})|%(?:0[0-9a-f]|1[0-9a-f]|7f|c2%[89][0-9a-f])/iu;
const httpsAuthority = /^https:\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)(?::([0-9]{1,5}))?(?=[/?#]|$)/i;
const signedQueryName = /^(?:token|signature|sig|policy|key-pair-id|expires|access_token|jwt|key|api_key|apikey|x-amz-.+|x-goog-.+)$/i;

// Decode ASCII for inspection only. Keep the original URL for the request.
function decodeUrlAscii(value: string): string {
  while (true) {
    const decoded = value.replace(/%([2-6][0-9a-f]|7[0-9a-e])/gi, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)));
    if (decoded === value) return value;
    value = decoded;
  }
}

function safeUrlTarget(target: string): boolean {
  const [resource] = target.split("#", 1);
  const queryStart = resource.indexOf("?");
  const path = decodeUrlAscii(queryStart < 0 ? resource : resource.slice(0, queryStart));
  if (/^\/\/|\\|\/\.{1,2}(?:\/|$)|\/+(?:object|render\/+image)\/+sign(?:\/|$)/i.test(path)) return false;
  return queryStart < 0 || resource.slice(queryStart + 1).split("&").every((part) =>
    !signedQueryName.test(decodeUrlAscii(part.split("=", 1)[0])));
}

function validUrlInput(value: unknown): value is string {
  return typeof value === "string" && [...value].length <= 2048 && !unsafeUrlCharacter.test(value);
}

function httpsUrl(value: string): URL | undefined {
  if (!validUrlInput(value)) return;
  const authority = httpsAuthority.exec(value);
  if (!authority || !safeUrlTarget(value.slice(authority[0].length))) return;
  try {
    const url = new URL(value);
    if (url.hostname === authority[1].toLowerCase()) return url;
  } catch {
    return;
  }
}

export function safeLandingMedia(value: unknown): string | undefined {
  if (validUrlInput(value) && (assetRef.test(value) || httpsUrl(value))) return value;
}

export function safeLandingLink(value: unknown): string | undefined {
  if (!validUrlInput(value)) return;
  if (/^#[-\w]+$/.test(value) || (value.startsWith("/") && safeUrlTarget(value)) || httpsUrl(value)) return value;
}

export function instagramReelLink(value: unknown): string | undefined {
  if (typeof value !== "string") return;
  const url = httpsUrl(value);
  if (url && !url.port && ["instagram.com", "www.instagram.com"].includes(url.hostname) &&
      /^\/reel\/[\w-]+\/?$/.test(url.pathname)) return `https://www.instagram.com${url.pathname}`;
}

export const landingProductPath = (product: Product) => productCanonicalPath(BRANDS[product.brand].slug, product);

export function findLandingProduct(value: string, products: readonly Product[]): Product | undefined {
  const link = safeLandingLink(value);
  if (!link || link.startsWith("#")) return;
  const url = new URL(link, "https://curemedkw.com");
  if (!["curemedkw.com", "www.curemedkw.com"].includes(url.hostname) || url.port) return;
  try {
    const path = decodeURI(url.pathname.replace(/\/$/, ""));
    return products.find((product) => decodeURI(landingProductPath(product)) === path ||
      path === `/${BRANDS[product.brand].slug}/product/${product.id}`);
  } catch {
    return;
  }
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : undefined;

export function resolveLandingItemProduct(item: LandingItem, products: readonly Product[]): Product | undefined {
  return item.productId
    ? products.find(({ id }) => id === item.productId)
    : findLandingProduct(item.href ?? "", products);
}

export function isLandingPlainText(value: string) {
  const trimmed = value.trim();
  if (trimmed.includes("\0") || /\p{Surrogate}/u.test(trimmed) ||
      (trimmed.length > 8192 && [...trimmed].length > 8192) ||
      /<\s*(?:\/?[a-z]|!|\?)|^(?:asset|data|javascript|vbscript|blob):|url\s*\(|@import|expression\s*\(/i.test(trimmed)) return false;
  if (!/^https?:\/\//i.test(trimmed)) return true;
  // SQL checks URL-like strings even when they appear in a localized text field.
  return !!httpsUrl(value);
}

function text(value: unknown) {
  if (typeof value !== "string" || !isLandingPlainText(value)) return "";
  const trimmed = value.trim();
  return trimmed.length > 4000 ? [...trimmed].slice(0, 4000).join("") : trimmed;
}
const id = (value: unknown) => typeof value === "string" && /^[\w-]{1,128}$/.test(value) ? value : "";
const readText = (value: unknown): LandingText | undefined => {
  const object = record(value);
  return object ? copy(text(object.en), text(object.ar)) : undefined;
};
const oneOf = <T extends string>(value: unknown, fallback: T, options: readonly T[]): T =>
  options.includes(value as T) ? value as T : fallback;
const numberInRange = (value: unknown, min: number, max: number) =>
  typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : undefined;

function unique<T extends { id: string }>(values: unknown, parse: (value: unknown) => T | undefined): T[] {
  if (!Array.isArray(values)) return [];
  const result = new Map<string, T>();
  for (const value of values.slice(0, 100)) {
    const item = parse(value);
    if (item && !result.has(item.id)) result.set(item.id, item);
  }
  return [...result.values()];
}

function readLink(value: unknown): LandingLink | undefined {
  const object = record(value);
  if (!object || !id(object.id)) return;
  return {
    id: id(object.id),
    title: readText(object.title) ?? copy("", ""),
    href: safeLandingLink(object.href) ?? "",
    enabled: object.enabled === true,
  };
}

function readItem(value: unknown, type: LandingSectionType): LandingItem | undefined {
  const object = record(value);
  if (!object || !id(object.id)) return;
  // Uploaded assets must use an `image` leaf for the landing document validator.
  const mobileImage = type === "hero" ? safeLandingMedia(record(object.mobile)?.image) : undefined;
  return {
    ...(mobileImage && { mobile: { image: mobileImage } }),
    id: id(object.id),
    ...(typeof object.enabled === "boolean" ? { enabled: object.enabled } : {}),
    ...(typeof object.visible === "boolean" ? { visible: object.visible } : {}),
    productId: id(object.productId) || undefined,
    title: readText(object.title),
    description: readText(object.description),
    label: readText(object.label),
    image: safeLandingMedia(object.image),
    video: safeLandingMedia(object.video),
    href: type === "reels" ? instagramReelLink(object.href) : safeLandingLink(object.href),
  };
}

function readSection(value: unknown): LandingSection | undefined {
  const object = record(value);
  if (!object || !id(object.id) || !SECTION_TYPES.includes(object.type as LandingSectionType) ||
      typeof object.enabled !== "boolean" || !Array.isArray(object.items)) return;
  const type = object.type as LandingSectionType;
  const settings = record(object.settings);
  if (!settings) return;
  return {
    id: id(object.id),
    type,
    enabled: object.enabled,
    settings: {
      title: readText(settings.title),
      description: readText(settings.description),
      automatic: settings.automatic === true,
      limit: numberInRange(settings.limit, 1, 24),
      interval: numberInRange(settings.interval, 0, 30),
    },
    items: unique(object.items, (item) => readItem(item, type)),
  };
}

export function readLandingDocument(value: unknown): LandingDocument | null {
  const object = record(value);
  if (object?.schemaVersion !== 1 || object.pageKey !== "curemed" ||
      !Array.isArray(object.sections)) return null;
  const header = record(object.header);
  const footer = record(object.footer);
  const theme = record(object.theme);
  if (!header || !footer || !theme) return null;
  const sections = unique(object.sections, readSection);
  if (sections.length !== object.sections.length || new Set(sections.map(({ type }) => type)).size !== sections.length) return null;
  return {
    schemaVersion: 1,
    pageKey: "curemed",
    header: {
      variant: oneOf(header.variant, "classic", ["classic", "compact", "stacked"]),
      logo: safeLandingMedia(header.logo),
      showLogo: header.showLogo !== false,
      showMenu: header.showMenu !== false,
      links: unique(header.links, readLink),
    },
    footer: {
      variant: oneOf(footer.variant, "columns", ["columns", "compact"]),
      logo: safeLandingMedia(footer.logo),
      showLogo: footer.showLogo !== false,
      showBrands: footer.showBrands !== false,
      showContact: footer.showContact !== false,
      showSocial: footer.showSocial !== false,
      description: readText(footer.description),
      links: unique(footer.links, readLink),
    },
    theme: {
      palette: oneOf(theme.palette, "teal", ["teal", "rose", "slate"]),
      typography: oneOf(theme.typography, "editorial", ["editorial", "sans"]),
      spacing: oneOf(theme.spacing, "comfortable", ["compact", "comfortable", "airy"]),
    },
    sections,
  };
}

export function landingLink(id: string, en: string, ar: string, href: string): LandingLink {
  return { id, title: copy(en, ar), href, enabled: true };
}

const LOCAL_SITE_HOSTS = new Set(["curemedkw.com", "www.curemedkw.com"]);
export type LocalDestinationKind = "about" | "contact" | "releases-sales";

/**
 * Unified local-destination matcher for saved landing links (002-releases-and-sales).
 *
 * Matches root-relative paths and https://curemedkw.com / https://www.curemedkw.com
 * URLs case-insensitively, rejecting non-default ports and foreign hosts, and
 * stripping trailing slashes. Query and hash are ignored ONLY for /about and
 * /contact; a plain /releases-sales link collapses into the single official
 * header entry only when it carries no query or hash, so distinct collection
 * deep links survive. Never mutates parsed or persisted documents — callers
 * filter at display time.
 */
export function matchLocalDestination(href: unknown): LocalDestinationKind | null {
  if (typeof href !== "string" || !href) return null;
  let clean: string;
  let hasQueryOrHash: boolean;
  try {
    if (href.startsWith("/")) {
      const bare = href.split(/[?#]/, 1)[0];
      clean = bare.replace(/\/+$/, "").toLowerCase();
      hasQueryOrHash = /[?#]/.test(href);
    } else {
      const url = new URL(href);
      if (url.protocol !== "https:" && url.protocol !== "http:") return null;
      if (!LOCAL_SITE_HOSTS.has(url.hostname.toLowerCase())) return null;
      if (url.port && url.port !== (url.protocol === "https:" ? "443" : "80")) return null;
      clean = url.pathname.replace(/\/+$/, "").toLowerCase();
      hasQueryOrHash = !!(url.search || url.hash);
    }
  } catch {
    return null;
  }
  if (clean === "/about") return "about";
  if (clean === "/contact") return "contact";
  if (clean === "/releases-sales") return hasQueryOrHash ? null : "releases-sales";
  return null;
}

export function createLandingDocument(slides: HeroSlide[] = []): LandingDocument {
  const items: Partial<Record<LandingSectionType, LandingItem[]>> = {
    hero: slides.filter((slide) => slide.is_active && safeLandingMedia(slide.media_url)).map((slide) => ({
      id: slide.id,
      [slide.media_type === "video" ? "video" : "image"]: slide.media_url,
      title: copy(text(slide.title_en), text(slide.title_ar)),
      description: copy(text(slide.subtitle_en), text(slide.subtitle_ar)),
      label: copy(text(slide.cta_label_en), text(slide.cta_label_ar)),
      href: safeLandingLink(slide.cta_href),
    })),
    banners: [
      { id: "skin", title: copy("Explore Flexitol", "تصفّح فليكسيتول"), href: "/flexitol" },
      { id: "body", title: copy("Explore Australian Bodycare", "تصفّح أستراليان بودي كير"), href: "/australian-bodycare" },
    ],
    spotlight: [{ id: "flexitol", title: copy("Explore Flexitol", "اكتشف فليكسيتول"), href: "/flexitol" }],
    routine: [
      { id: "browse", title: copy("Choose a category", "اختر فئة"), href: "#categories" },
      { id: "compare", title: copy("Compare products", "قارن المنتجات"), href: "#finder" },
      { id: "directions", title: copy("Read the directions on the label", "اقرأ تعليمات الاستخدام على العبوة") },
    ],
    sets: [
      { id: "care", title: copy("Personal care", "العناية الشخصية"), href: "/australian-bodycare" },
      { id: "skin", title: copy("Skin care", "العناية بالبشرة"), href: "/flexitol" },
      { id: "wellness", title: copy("Wellness", "الصحة والعافية"), href: "/kapiva" },
    ],
    journal: [{
      id: "labels",
      title: copy("How to compare product labels", "كيف تقارن بين ملصقات المنتجات؟"),
      description: copy("Check the product name, pack size and directions. Similar names can appear on different products in the same range.",
        "راجع اسم المنتج وحجم العبوة وتعليمات الاستخدام. ممكن تلاقي أسماء متشابهة لمنتجات مختلفة في نفس المجموعة."),
    }],
    faq: [{ id: "questions", title: copy("How do I contact CureMed?", "كيف أتواصل مع كيورميد؟"),
      description: copy("Use our contact page for product or partnership enquiries.", "تواصل معنا عبر صفحة الاتصال للاستفسار عن المنتجات أو الشراكات."), href: "/contact" }],
    benefits: [
      { id: "catalog", title: copy("Explore our brands", "تصفّح علاماتنا"), href: "#brands" },
      { id: "contact", title: copy("Talk to our team", "تواصل مع فريقنا"), href: "/contact" },
    ],
    cta: [{ id: "contact", title: copy("Ask us about products or partnerships", "اسألنا عن المنتجات أو الشراكات"),
      label: copy("Contact CureMed", "تواصل مع كيورميد"), href: "/contact" }],
  };
  return {
    schemaVersion: 1,
    pageKey: "curemed",
    header: {
      variant: "classic", showLogo: true, showMenu: true,
      // /about and /contact are footer destinations; the header carries the
      // single official Releases & Sales link rendered by SiteHeader instead.
      links: [
        landingLink("home", "Home", "الرئيسية", "/curemed"),
        landingLink("browse", "Shop by category", "تصفّح حسب الفئة", "#categories"),
        landingLink("brands", "Brands", "العلامات التجارية", "#brands"),
      ],
    },
    footer: {
      variant: "columns", showLogo: true, showBrands: true, showContact: true, showSocial: true,
      links: [landingLink("home", "Home", "الرئيسية", "/curemed"), landingLink("about", "About us", "من نحن", "/about")],
    },
    theme: { palette: "teal", typography: "editorial", spacing: "comfortable" },
    sections: SECTION_TYPES.map((type) => ({
      id: type, type, enabled: true,
      settings: { automatic: AUTOMATIC_SECTIONS.includes(type), interval: type === "hero" ? 0 : undefined },
      items: items[type] ?? [],
    })),
  };
}
