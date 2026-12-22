// Money for the checkout flow, in integer fils (1 KWD = 1000 fils).
//
// The storefront and the database must agree to the fils. Every amount sent to
// `create_checkout_order` is an integer, and every sum here is integer
// arithmetic, so a total is never off by a floating-point step.

export const FILS_PER_KWD = 1000;

/** A KWD amount with at most three decimals, as integer fils. */
export function toFils(kwd: number): number {
  return Number.isFinite(kwd) ? Math.round(kwd * FILS_PER_KWD) : 0;
}

/** Integer fils as a KWD number (exact: a multiple of 0.001 is representable). */
export function fromFils(fils: number): number {
  return fils / FILS_PER_KWD;
}

/**
 * Rounds `numerator / denominator` half up (away from zero), for non-negative
 * integers. Matches PostgreSQL `round(numeric, n)` on a .5 tie.
 */
export function roundHalfUp(numerator: number, denominator: number): number {
  return Math.floor((2 * numerator + denominator) / (2 * denominator));
}

/** The coupon terms a discount is computed from. */
export interface CouponTerms {
  discountType: "percent" | "fixed";
  discountValue: number;
}

/**
 * Discount for a subtotal, mirroring `private.checkout_coupon_quote`:
 * percent = half-up(subtotal x value / 100), fixed = min(subtotal, value).
 * A value that is not finite or is negative, and a percent above 100, are not
 * terms the server accepts (`Invalid coupon code`): they give no discount
 * here too, so a discount can never be negative or exceed the subtotal.
 * The database quotes again at order time and returns `quote_changed` if the
 * two ever disagree.
 */
export function couponDiscountFils(subtotalFils: number, coupon: CouponTerms): number {
  if (!Number.isFinite(subtotalFils) || subtotalFils < 0) return 0;
  const value = coupon.discountValue;
  if (!Number.isFinite(value) || value < 0) return 0;
  if (coupon.discountType === "percent") {
    if (value > 100) return 0;
    // (subtotal fils x value x 1000) / 100 000, all integers.
    const valueFils = toFils(value);
    return Math.min(subtotalFils, Math.max(0, roundHalfUp(subtotalFils * valueFils, 100 * FILS_PER_KWD)));
  }
  return Math.min(subtotalFils, toFils(value));
}

/** "KD 12.000" or "د.ك 12.000": KWD always shows its three decimals. */
export function formatKwd(fils: number, lang: "ar" | "en"): string {
  const sign = fils < 0 ? "-" : "";
  const digits = (Math.abs(Math.round(fils)) / FILS_PER_KWD).toFixed(3);
  return `${lang === "ar" ? "د.ك" : "KD"} ${sign}${digits}`;
}
