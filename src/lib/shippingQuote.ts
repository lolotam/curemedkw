// What a delivery costs, whether Same Day can be chosen right now, and
// whether a destination is one of the fifteen distant Kuwait areas.
//
// This module never decides what a shopper pays. It is the storefront's
// estimate: it uses the same integer fils and the same Kuwait clock as the
// server, so the number the shopper confirms is the number the server
// charges. The server re-derives everything from its own policy when the
// order is created.

import { COUNTRIES, type Area, type Country, type Governorate } from "./regionsData";
import type { ShippingPolicy } from "./shippingPolicy";

/** Next Day delivery, in fils (KD 1.250). */
export const NEXT_DAY_FEE_FILS = 1250;
/** Same Day delivery, in fils (KD 1.500). */
export const SAME_DAY_FEE_FILS = 1500;

export type DeliverySpeed = "next_day" | "same_day";

/** Kuwait is UTC+3 all year: no daylight saving, ever. */
const KUWAIT_OFFSET_MINUTES = 180;

/**
 * The fifteen distant Kuwait areas. They are priced like every other Kuwait
 * destination (no surcharge) but they have no Same Day service and they take
 * longer, so they are classified once and used everywhere.
 */
export const FAR_AREA_NAMES = [
  "Sabah Al Ahmed",
  "Wafra",
  "Ali Al-Salem",
  "Khairan",
  "Shuaiba",
  "Zoor",
  "Mina Abdullah",
  "Abdullah Port",
  "Abdali",
  "Mutla",
  "Kabd",
  "Julaia",
  "Nuwaiseeb",
  "Wafra Farms",
  "Salmi",
] as const;

/**
 * Accepted spellings that denote a place already in the region data. Only
 * these exact spellings are accepted: there is no fuzzy and no substring
 * matching, so a typo is a rejected address rather than a wrong one.
 */
const PLACE_ALIASES: Record<string, string> = {
  // The Hawally spelling used by the packing panel and by customers.
  hawally: "hawalli",
  // Sabah Al Ahmed
  "sabah al ahmad": "sabah al ahmed",
  "sabah al ahmad city": "sabah al ahmed",
  // Wafra
  "al wafra": "wafra",
  "al wafra farms": "wafra farms",
  // Ali Al-Salem
  "ali sabah al salem": "ali al salem",
  // Khairan
  "al khairan": "khairan",
  // Shuaiba
  shuaibah: "shuaiba",
  shuaybah: "shuaiba",
  // Zoor
  zour: "zoor",
  "al zour": "zoor",
  "al zoor": "zoor",
  // Mina Abdullah
  "mina abdulla": "mina abdullah",
  // Abdullah Port
  "abdulla port": "abdullah port",
  // Abdali
  abdaly: "abdali",
  "al abdali": "abdali",
  // Mutla
  "al mutla": "mutla",
  mutlaa: "mutla",
  "al mutlaa": "mutla",
  // Kabd
  kabad: "kabd",
  // Julaia
  julia: "julaia",
  "julia (julaia)": "julaia",
  "julai'a": "julaia",
  julaiya: "julaia",
  // Nuwaiseeb
  nuwaseeb: "nuwaiseeb",
  // Salmi
  "al salmi": "salmi",
  // Arabic spellings of the two port areas.
  "ميناء عبد الله": "ميناء عبدالله",
  "ميناء عبد الله (الميناء)": "ميناء عبدالله (الميناء)",
};

/** Country names, codes and the spellings customers use. */
const COUNTRY_ALIASES: Record<string, string[]> = {
  KW: ["Kuwait", "KW", "KWT", "الكويت"],
  AE: ["United Arab Emirates", "UAE", "AE", "U.A.E.", "الإمارات", "الإمارات العربية المتحدة"],
  SA: ["Saudi Arabia", "SA", "KSA", "السعودية", "المملكة العربية السعودية"],
  QA: ["Qatar", "QA", "قطر"],
  BH: ["Bahrain", "BH", "البحرين"],
  OM: ["Oman", "OM", "عُمان", "سلطنة عمان"],
  LB: ["Lebanon", "LB", "لبنان"],
  JO: ["Jordan", "JO", "الأردن"],
};

/** Governorate spellings that are not the stored name. */
const GOVERNORATE_ALIASES: Record<string, string[]> = {
  Hawalli: ["Hawally"],
};

/** Area spellings that are not the stored name. */
const AREA_ALIASES: Record<string, string[]> = {
  "Sabah Al Ahmed": ["Sabah Al Ahmad", "Sabah Al Ahmad City"],
  Wafra: ["Al Wafra"],
  "Wafra Farms": ["Al Wafra Farms"],
  "Ali Al-Salem": ["Ali Sabah Al Salem"],
  Khairan: ["Al Khairan"],
  Shuaiba: ["Shuaibah", "Shuaybah"],
  Zoor: ["Zour", "Al Zour", "Al Zoor"],
  "Mina Abdullah": ["Mina Abdulla", "ميناء عبد الله"],
  "Abdullah Port": ["Abdulla Port", "ميناء عبد الله (الميناء)"],
  Abdali: ["Abdaly", "Al Abdali"],
  Mutla: ["Al Mutla", "Mutlaa", "Al Mutlaa"],
  Kabd: ["Kabad"],
  Julaia: ["Julia", "Julia (Julaia)", "Julai'a", "Julaiya"],
  Nuwaiseeb: ["Nuwaseeb"],
  Salmi: ["Al Salmi"],
  Hawalli: ["Hawally"],
};

const FAR_AREA_KEYS = new Set(
  FAR_AREA_NAMES.map((name) => normalizeGeoName(name)),
);

/**
 * The comparison form of a place name: NFC, trimmed, one space between
 * words, no hyphen, no Arabic tatweel or vowel marks, the Arabic hamza
 * forms folded onto the plain alef, and lower case. An accepted alias is
 * replaced by the canonical name it stands for, so "Hawally" and "Hawalli"
 * are the same place.
 */
export function normalizeGeoName(value: string): string {
  const folded = (value ?? "")
    .normalize("NFC")
    // Arabic tatweel and the vowel marks carry no identity here.
    .replace(/[\u0640]/g, "")
    .replace(/[\u064B-\u065F]/g, "")
    // آ أ إ → ا
    .replace(/[\u0622\u0623\u0625]/g, "\u0627")
    // A non-breaking space is a space; a hyphen separates words.
    .replace(/[\u00A0]/g, " ")
    .replace(/[-‐‑‒–—]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  return PLACE_ALIASES[folded] ?? folded;
}

/** True when the area is one of the fifteen distant Kuwait areas. */
export function isFarArea(area: string): boolean {
  return FAR_AREA_KEYS.has(normalizeGeoName(area));
}

const countryIndex = new Map<string, Country>();
for (const country of COUNTRIES) {
  const names = [country.en, country.ar, country.code, ...(COUNTRY_ALIASES[country.code] ?? [])];
  for (const name of names) {
    const key = normalizeGeoName(name);
    if (key && !countryIndex.has(key)) countryIndex.set(key, country);
  }
}

const governorateIndexes = new Map<string, Map<string, Governorate>>();
const areaIndexes = new Map<string, Map<string, Area>>();

function governorateIndex(country: Country): Map<string, Governorate> {
  const cached = governorateIndexes.get(country.code);
  if (cached) return cached;
  const index = new Map<string, Governorate>();
  for (const governorate of country.governorates) {
    const names = [
      governorate.en,
      governorate.ar,
      ...(GOVERNORATE_ALIASES[governorate.en] ?? []),
    ];
    for (const name of names) {
      const key = normalizeGeoName(name);
      if (key && !index.has(key)) index.set(key, governorate);
    }
  }
  governorateIndexes.set(country.code, index);
  return index;
}

/**
 * The area index of one governorate. The cache key carries the country code:
 * two countries can spell a governorate the same way ("Capital" in Kuwait and
 * in Bahrain), and one country's areas must never answer for the other's.
 */
function areaIndex(country: Country, governorate: Governorate): Map<string, Area> {
  const cacheKey = `${country.code}:${governorate.en}`;
  const cached = areaIndexes.get(cacheKey);
  if (cached) return cached;
  const index = new Map<string, Area>();
  for (const area of governorate.areas) {
    const names = [area.en, area.ar, ...(AREA_ALIASES[area.en] ?? [])];
    for (const name of names) {
      const key = normalizeGeoName(name);
      if (key && !index.has(key)) index.set(key, area);
    }
  }
  areaIndexes.set(cacheKey, index);
  return index;
}

/** The country a shopper means, or null when the name is not a known country. */
export function resolveCountry(country: string): Country | null {
  return countryIndex.get(normalizeGeoName(country)) ?? null;
}

/** True when the name is Kuwait, in any of its spellings. */
export function isKuwait(country: string): boolean {
  return resolveCountry(country)?.code === "KW";
}

export interface ShippingDestination {
  ok: true;
  /** The canonical English country name. */
  country: string;
  countryCode: string;
  /** The canonical English governorate name. */
  governorate: string;
  /** The canonical English city: the area in Kuwait, the governorate elsewhere. */
  city: string;
  /** The canonical English area name. */
  area: string;
  /** True for the fifteen distant Kuwait areas. */
  far: boolean;
}

export interface ShippingDestinationFailure {
  ok: false;
  /** Why the address was refused. */
  reason:
    | "unknown_country"
    | "unknown_governorate"
    | "unknown_area"
    | "invalid_city"
    | "city_area_mismatch"
    | "city_governorate_mismatch";
}

export type ShippingDestinationResult = ShippingDestination | ShippingDestinationFailure;

/**
 * Resolves the address a shopper typed into the canonical destination.
 *
 * Kuwait sends the area as the city; the other seven countries send the
 * governorate as the city and keep the area beside it. A city that names
 * another place is refused rather than quietly corrected.
 */
export function resolveShippingDestination(
  country: string,
  governorate: string,
  city: string,
  area: string,
): ShippingDestinationResult {
  const resolvedCountry = resolveCountry(country);
  if (!resolvedCountry) return { ok: false, reason: "unknown_country" };

  const govIndex = governorateIndex(resolvedCountry);
  const governorateName = governorate ?? "";
  const resolvedGovernorate =
    govIndex.get(normalizeGeoName(governorateName)) ??
    govIndex.get(normalizeGeoName(governorateName.replace(/\s*\(.*\)\s*$/, "")));
  if (!resolvedGovernorate) return { ok: false, reason: "unknown_governorate" };

  const areaMap = areaIndex(resolvedCountry, resolvedGovernorate);
  const resolvedArea = areaMap.get(normalizeGeoName(area ?? ""));
  if (!resolvedArea) return { ok: false, reason: "unknown_area" };

  if (resolvedCountry.code === "KW") {
    const cityArea = areaMap.get(normalizeGeoName(city ?? ""));
    if (!cityArea) return { ok: false, reason: "invalid_city" };
    if (cityArea.en !== resolvedArea.en) return { ok: false, reason: "city_area_mismatch" };
    return {
      ok: true,
      country: resolvedCountry.en,
      countryCode: resolvedCountry.code,
      governorate: resolvedGovernorate.en,
      city: resolvedArea.en,
      area: resolvedArea.en,
      far: isFarArea(resolvedArea.en),
    };
  }

  const cityGovernorate = govIndex.get(normalizeGeoName(city ?? ""));
  if (!cityGovernorate) return { ok: false, reason: "invalid_city" };
  if (cityGovernorate.en !== resolvedGovernorate.en) {
    return { ok: false, reason: "city_governorate_mismatch" };
  }
  return {
    ok: true,
    country: resolvedCountry.en,
    countryCode: resolvedCountry.code,
    governorate: resolvedGovernorate.en,
    city: resolvedGovernorate.en,
    area: resolvedArea.en,
    far: false,
  };
}

/** Why Same Day is not available, in the order the exclusions apply. */
export type ShippingEligibilityReason =
  | "mode"
  | "disabled"
  | "non_kuwait"
  | "far"
  | "weekday"
  | "cutoff";

export interface ShippingEligibility {
  eligible: boolean;
  reason?: ShippingEligibilityReason;
}

export interface KuwaitClock {
  /** 0 is Sunday, 6 is Saturday. */
  dayOfWeek: number;
  hour: number;
  minute: number;
  second: number;
  secondsOfDay: number;
}

/**
 * The Kuwait wall clock for an instant. Kuwait is a fixed UTC+3 with no
 * daylight saving, so the shifted UTC getters are the local ones. The device
 * clock never decides anything.
 */
export function kuwaitClock(at: Date = new Date()): KuwaitClock {
  const shifted = new Date(at.getTime() + KUWAIT_OFFSET_MINUTES * 60 * 1000);
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  return {
    dayOfWeek: shifted.getUTCDay(),
    hour,
    minute,
    second,
    secondsOfDay: hour * 3600 + minute * 60 + second,
  };
}

function cutoffSeconds(cutoff: string): number {
  const [hours, minutes] = cutoff.split(":");
  return Number(hours) * 3600 + Number(minutes) * 60;
}

/**
 * Whether Same Day can be chosen at this instant.
 *
 * The exclusions are checked in one order, so the reason a shopper is given
 * is always the first one that applies: the mode, the switch, a country that
 * has no Same Day, a distant area, a closed weekday, and finally the clock.
 */
export function shippingEligibility(
  policy: ShippingPolicy,
  country: string,
  far: boolean,
  at: Date = new Date(),
): ShippingEligibility {
  if (policy.mode === "free_all") return { eligible: false, reason: "mode" };
  if (!policy.sameDayEnabled) return { eligible: false, reason: "disabled" };
  if (!isKuwait(country)) return { eligible: false, reason: "non_kuwait" };
  if (far) return { eligible: false, reason: "far" };
  const clock = kuwaitClock(at);
  if (!policy.sameDayDays.includes(clock.dayOfWeek)) {
    return { eligible: false, reason: "weekday" };
  }
  if (clock.secondsOfDay >= cutoffSeconds(policy.sameDayCutoffTime)) {
    return { eligible: false, reason: "cutoff" };
  }
  return { eligible: true };
}

export interface ShippingQuote {
  /** The product net the fee is added to, in fils. */
  productNetFils: number;
  /** The free-delivery minimum in fils, or 0 when the mode has none. */
  thresholdFils: number;
  /** True when this basket qualifies for free delivery. */
  free: boolean;
  /** The delivery fee in fils. */
  feeFils: number;
  /** What the shopper pays in total, in fils. */
  payableTotalFils: number;
  /** How much more is needed for free delivery, in threshold mode only. */
  remainingFils?: number;
  /** The speed the fee belongs to. */
  speed: DeliverySpeed;
  /** Whether Same Day could be chosen at this instant. */
  sameDayAvailable: boolean;
}

/**
 * The delivery offer for a basket: the fee, what is payable in total and how
 * much more is needed for free delivery. Same Day is only priced when it is
 * actually on offer; otherwise the quote falls back to Next Day.
 */
export function computeShippingQuote(
  policy: ShippingPolicy,
  productNetFils: number,
  country: string,
  far: boolean,
  speed: DeliverySpeed,
  at: Date = new Date(),
): ShippingQuote {
  const net = Number.isFinite(productNetFils) ? Math.max(0, Math.round(productNetFils)) : 0;
  const thresholdFils =
    policy.mode === "free_above_threshold" ? Math.round(policy.freeThresholdKwd * 1000) : 0;
  const free = policy.mode === "free_all" || (thresholdFils > 0 && net >= thresholdFils);
  const eligibility = shippingEligibility(policy, country, far, at);
  const effectiveSpeed: DeliverySpeed =
    speed === "same_day" && eligibility.eligible ? "same_day" : "next_day";
  const feeFils = free
    ? 0
    : effectiveSpeed === "same_day"
      ? SAME_DAY_FEE_FILS
      : NEXT_DAY_FEE_FILS;
  const quote: ShippingQuote = {
    productNetFils: net,
    thresholdFils,
    free,
    feeFils,
    payableTotalFils: net + feeFils,
    speed: effectiveSpeed,
    sameDayAvailable: eligibility.eligible,
  };
  if (policy.mode === "free_above_threshold") {
    quote.remainingFils = Math.max(0, thresholdFils - net);
  }
  return quote;
}
