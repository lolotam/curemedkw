// The store's one shipping policy: how delivery is priced and when Same Day
// can be chosen.
//
// The value lives in `public.site_settings.key = 'shipping_policy'` and is
// validated on both sides of the wire: the database refuses a malformed save
// with `invalid_shipping_policy`, and this module refuses the same shapes
// before a request is ever sent. The two parsers are deliberately identical:
// a policy the storefront accepts but the server rejects would strand a
// shopper at the last step.
//
// Every amount is a plain KWD number with at most three decimals. The wire
// format is integer fils; the conversion happens once, at the boundary.

/** The one site_settings key that holds the shipping policy. */
export const SHIPPING_POLICY_KEY = "shipping_policy";

export type ShippingPolicyMode = "free_all" | "paid" | "free_above_threshold";

export interface ShippingPolicy {
  /** free_all: Next Day is free for everyone. paid: every delivery is charged. */
  mode: ShippingPolicyMode;
  /** The minimum basket (KWD) that makes delivery free. Only read in threshold mode. */
  freeThresholdKwd: number;
  /** Whether Same Day can be chosen at all. */
  sameDayEnabled: boolean;
  /** Kuwait wall-clock closing time, "HH:MM" (24-hour, 00:00-23:59). */
  sameDayCutoffTime: string;
  /** Weekdays Same Day runs on, Sunday (0) to Saturday (6). Empty means never. */
  sameDayDays: number[];
}

/**
 * The canonical default. A store with no policy row, or a policy with no
 * mode, behaves exactly as it did before this feature existed: free Next Day
 * delivery and no Same Day.
 */
export const DEFAULT_SHIPPING_POLICY: ShippingPolicy = Object.freeze({
  mode: "free_all",
  freeThresholdKwd: 0,
  sameDayEnabled: false,
  sameDayCutoffTime: "13:00",
  sameDayDays: Object.freeze([0, 1, 2, 3, 4, 5, 6]) as number[],
}) as ShippingPolicy;

const MODES: readonly ShippingPolicyMode[] = ["free_all", "paid", "free_above_threshold"];
const POLICY_KEYS = [
  "mode",
  "freeThresholdKwd",
  "sameDayEnabled",
  "sameDayCutoffTime",
  "sameDayDays",
] as const;

const CUTOFF_PATTERN = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const THRESHOLD_MAX_KWD = 9999999.999;

/** Raised for every policy shape the server would refuse. */
export class ShippingPolicyError extends Error {
  readonly code = "invalid_shipping_policy";
  constructor(message: string) {
    super(message);
    this.name = "ShippingPolicyError";
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A KWD amount with at most three decimals, as a multiple of 0.001. */
function isExactKwd(value: unknown): value is number {
  if (typeof value !== "number" || !Number.isFinite(value)) return false;
  if (value < 0 || value > THRESHOLD_MAX_KWD) return false;
  // A multiple of 0.001 stays within a rounding step of whole fils.
  const fils = value * 1000;
  return Math.abs(fils - Math.round(fils)) < 1e-6;
}

function validateMode(value: unknown): ShippingPolicyMode {
  if (typeof value !== "string" || !MODES.includes(value as ShippingPolicyMode)) {
    throw new ShippingPolicyError("mode must be free_all, paid or free_above_threshold");
  }
  return value as ShippingPolicyMode;
}

function validateThreshold(value: unknown): number {
  if (!isExactKwd(value)) {
    throw new ShippingPolicyError("freeThresholdKwd must be a KWD amount with at most three decimals");
  }
  return value;
}

function validateCutoff(value: unknown): string {
  if (typeof value !== "string" || !CUTOFF_PATTERN.test(value)) {
    throw new ShippingPolicyError("sameDayCutoffTime must be HH:MM between 00:00 and 23:59");
  }
  return value;
}

function validateDays(value: unknown): number[] {
  if (!Array.isArray(value)) {
    throw new ShippingPolicyError("sameDayDays must be an array of weekday numbers");
  }
  const seen = new Set<number>();
  for (const day of value) {
    if (typeof day !== "number" || !Number.isInteger(day) || day < 0 || day > 6) {
      throw new ShippingPolicyError("sameDayDays must hold weekday numbers from 0 (Sunday) to 6 (Saturday)");
    }
    if (seen.has(day)) {
      throw new ShippingPolicyError("sameDayDays must not repeat a weekday");
    }
    seen.add(day);
  }
  return [...seen].sort((a, b) => a - b);
}

function rejectUnknownKeys(value: Record<string, unknown>): void {
  for (const key of Object.keys(value)) {
    if (!(POLICY_KEYS as readonly string[]).includes(key)) {
      throw new ShippingPolicyError(`unknown shipping policy field: ${key}`);
    }
  }
}

/**
 * The strict parser: every field must be present and valid. This is what a
 * save goes through, and what a quote the shopper confirmed is read with.
 */
export function parseShippingPolicy(value: unknown): ShippingPolicy {
  if (!isPlainObject(value)) {
    throw new ShippingPolicyError("a shipping policy must be an object");
  }
  rejectUnknownKeys(value);
  for (const key of POLICY_KEYS) {
    if (!(key in value)) {
      throw new ShippingPolicyError(`a shipping policy needs ${key}`);
    }
  }
  const mode = validateMode(value.mode);
  const freeThresholdKwd = validateThreshold(value.freeThresholdKwd);
  if (mode === "free_above_threshold" && freeThresholdKwd <= 0) {
    throw new ShippingPolicyError("free_above_threshold needs a positive minimum");
  }
  if (typeof value.sameDayEnabled !== "boolean") {
    throw new ShippingPolicyError("sameDayEnabled must be a boolean");
  }
  return {
    mode,
    freeThresholdKwd,
    sameDayEnabled: value.sameDayEnabled,
    sameDayCutoffTime: validateCutoff(value.sameDayCutoffTime),
    sameDayDays: validateDays(value.sameDayDays),
  };
}

/**
 * The stored-value reader: absent fields fall back to their defaults one by
 * one, but anything present must still be valid. This is how a policy row
 * written before a field existed is read.
 */
export function readShippingPolicy(value: unknown): ShippingPolicy {
  if (!isPlainObject(value)) {
    throw new ShippingPolicyError("a shipping policy must be an object");
  }
  rejectUnknownKeys(value);
  const mode = "mode" in value ? validateMode(value.mode) : DEFAULT_SHIPPING_POLICY.mode;
  const freeThresholdKwd =
    "freeThresholdKwd" in value
      ? validateThreshold(value.freeThresholdKwd)
      : DEFAULT_SHIPPING_POLICY.freeThresholdKwd;
  if (mode === "free_above_threshold" && freeThresholdKwd <= 0) {
    throw new ShippingPolicyError("free_above_threshold needs a positive minimum");
  }
  if ("sameDayEnabled" in value && typeof value.sameDayEnabled !== "boolean") {
    throw new ShippingPolicyError("sameDayEnabled must be a boolean");
  }
  if ("sameDayCutoffTime" in value) validateCutoff(value.sameDayCutoffTime);
  if ("sameDayDays" in value) validateDays(value.sameDayDays);
  return canonicalizeShippingPolicy({
    mode,
    freeThresholdKwd,
    sameDayEnabled:
      "sameDayEnabled" in value
        ? (value.sameDayEnabled as boolean)
        : DEFAULT_SHIPPING_POLICY.sameDayEnabled,
    sameDayCutoffTime:
      "sameDayCutoffTime" in value
        ? (value.sameDayCutoffTime as string)
        : DEFAULT_SHIPPING_POLICY.sameDayCutoffTime,
    sameDayDays:
      "sameDayDays" in value
        ? validateDays(value.sameDayDays)
        : [...DEFAULT_SHIPPING_POLICY.sameDayDays],
  });
}

/**
 * The canonical form of a policy: validated, with the weekdays sorted
 * ascending. The database stores exactly this shape.
 */
export function canonicalizeShippingPolicy(input: ShippingPolicy): ShippingPolicy {
  const mode = validateMode(input?.mode);
  const freeThresholdKwd = validateThreshold(input?.freeThresholdKwd);
  if (mode === "free_above_threshold" && freeThresholdKwd <= 0) {
    throw new ShippingPolicyError("free_above_threshold needs a positive minimum");
  }
  if (typeof input?.sameDayEnabled !== "boolean") {
    throw new ShippingPolicyError("sameDayEnabled must be a boolean");
  }
  return {
    mode,
    freeThresholdKwd,
    sameDayEnabled: input.sameDayEnabled,
    sameDayCutoffTime: validateCutoff(input?.sameDayCutoffTime),
    sameDayDays: validateDays(input?.sameDayDays),
  };
}

/**
 * The closing time in the reader's 12-hour form, e.g. "1:00 PM" / "1:00 ظهرًا".
 *
 * It lives here, not in a component file, because a policy value is read by
 * the storefront, the admin card and the receipt alike.
 */
export function formatCutoffTime(cutoff: string, lang: "ar" | "en"): string {
  const [rawHours, rawMinutes] = (cutoff ?? "").split(":");
  const hours = Number(rawHours);
  const minutes = Number(rawMinutes);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return cutoff ?? "";
  const hour12 = hours % 12 === 0 ? 12 : hours % 12;
  const mm = String(minutes).padStart(2, "0");
  if (lang === "ar") return hour12 + ":" + mm + " " + (hours < 12 ? "صباحًا" : "ظهرًا");
  return hour12 + ":" + mm + " " + (hours < 12 ? "AM" : "PM");
}

/**
 * The threshold an admin typed, as a KWD number, or null when the draft is
 * not a usable amount. Plain decimal digits only: no sign, no exponent, no
 * thousands separator, at most three decimals, and strictly positive.
 */
export function parseThresholdKwdDraft(raw: string): number | null {
  const text = (raw ?? "").trim();
  if (!/^[0-9]+(\.[0-9]{1,3})?$/.test(text)) return null;
  const value = Number(text);
  if (!Number.isFinite(value) || value <= 0 || value > THRESHOLD_MAX_KWD) return null;
  const fils = value * 1000;
  if (Math.abs(fils - Math.round(fils)) >= 1e-6) return null;
  return value;
}

export type ShippingPolicyResolution =
  | { ok: true; absent: boolean; policy: ShippingPolicy }
  | { ok: false; absent: boolean; policy: null; reason: string };

/**
 * The outcome of reading the policy row.
 *
 * An absent row is not an error: the store falls back to the default. A row
 * whose value is null, is not an object, or holds an invalid policy is an
 * error: the offer is suppressed and the shopper is offered a reload, because
 * silently falling back would hide a broken setting behind a normal-looking
 * offer.
 */
export function resolveShippingPolicyRow(
  row: { value?: unknown } | null | undefined,
): ShippingPolicyResolution {
  if (row === null || row === undefined) {
    return { ok: true, absent: true, policy: { ...DEFAULT_SHIPPING_POLICY, sameDayDays: [...DEFAULT_SHIPPING_POLICY.sameDayDays] } };
  }
  if (!("value" in row)) {
    return { ok: false, absent: false, policy: null, reason: "missing_value" };
  }
  try {
    return {
      ok: true,
      absent: false,
      policy: readShippingPolicy(row.value),
    };
  } catch (error) {
    return {
      ok: false,
      absent: false,
      policy: null,
      reason: error instanceof ShippingPolicyError ? error.message : "invalid_value",
    };
  }
}
