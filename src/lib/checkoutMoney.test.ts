import { describe, expect, it } from "vitest";
import {
  couponDiscountFils,
  FILS_PER_KWD,
  formatKwd,
  fromFils,
  roundHalfUp,
  toFils,
} from "./checkoutMoney";

describe("checkoutMoney", () => {
  it("converts KWD amounts to integer fils and back", () => {
    expect(FILS_PER_KWD).toBe(1000);
    expect(toFils(0)).toBe(0);
    expect(toFils(10)).toBe(10000);
    expect(toFils(12.345)).toBe(12345);
    expect(toFils(0.1 + 0.2)).toBe(300);
    expect(toFils(Number.NaN)).toBe(0);
    expect(toFils(Number.POSITIVE_INFINITY)).toBe(0);
    expect(fromFils(12345)).toBe(12.345);
    expect(fromFils(0)).toBe(0);
  });

  it("rounds half up to match PostgreSQL numeric round(x, 3)", () => {
    expect(roundHalfUp(2469, 2)).toBe(1235);
    expect(roundHalfUp(5, 2)).toBe(3);
    expect(roundHalfUp(4, 2)).toBe(2);
    expect(roundHalfUp(0, 100)).toBe(0);
    expect(roundHalfUp(1, 3)).toBe(0);
    expect(roundHalfUp(2, 3)).toBe(1);
  });

  // All 7 numeric acceptance rows from Spec 1.3
  it.each([
    { label: "10.000 with 10%", subtotalFils: 10000, type: "percent" as const, value: 10, expectedDiscount: 1000, expectedTotal: 9000 },
    { label: "30.000 with 10%", subtotalFils: 30000, type: "percent" as const, value: 10, expectedDiscount: 3000, expectedTotal: 27000 },
    { label: "12.345 with 10% (half-up)", subtotalFils: 12345, type: "percent" as const, value: 10, expectedDiscount: 1235, expectedTotal: 11110 },
    { label: "3.000 with fixed 5.000 (clamped)", subtotalFils: 3000, type: "fixed" as const, value: 5, expectedDiscount: 3000, expectedTotal: 0 },
    { label: "8.000 with fixed 5.000", subtotalFils: 8000, type: "fixed" as const, value: 5, expectedDiscount: 5000, expectedTotal: 3000 },
    { label: "9.999 below minOrderAmount 10.000 (no coupon applied)", subtotalFils: 9999, type: "fixed" as const, value: 0, expectedDiscount: 0, expectedTotal: 9999 },
    { label: "10.000 with 100%", subtotalFils: 10000, type: "percent" as const, value: 100, expectedDiscount: 10000, expectedTotal: 0 },
  ])("computes Spec 1.3 row: $label", ({ subtotalFils, type, value, expectedDiscount, expectedTotal }) => {
    const discount = couponDiscountFils(subtotalFils, { discountType: type, discountValue: value });
    expect(discount).toBe(expectedDiscount);
    expect(Math.max(0, subtotalFils - discount)).toBe(expectedTotal);
  });

  it("handles negative or non-finite subtotals and negative fixed values safely", () => {
    expect(couponDiscountFils(-1000, { discountType: "percent", discountValue: 10 })).toBe(0);
    expect(couponDiscountFils(Number.NaN, { discountType: "fixed", discountValue: 5 })).toBe(0);
    expect(couponDiscountFils(10000, { discountType: "fixed", discountValue: -5 })).toBe(0);
  });

  it("rejects negative or >100% percent discounts (BUG CHECK if not clamped/zeroed)", () => {
    // Spec 1.3: منع الخصم السالب والنسب الأكبر من 100% والمبالغ غير الصالحة.
    // If couponDiscountFils does not guard percent < 0 or > 100, these expose the gap.
    expect(couponDiscountFils(10000, { discountType: "percent", discountValue: -10 })).toBe(0);
    expect(couponDiscountFils(10000, { discountType: "percent", discountValue: 150 })).toBe(0);
    expect(couponDiscountFils(10000, { discountType: "percent", discountValue: Number.NaN })).toBe(0);
  });

  it("formats KWD with exactly 3 decimals in English and Arabic", () => {
    expect(formatKwd(0, "en")).toBe("KD 0.000");
    expect(formatKwd(12000, "en")).toBe("KD 12.000");
    expect(formatKwd(1235, "en")).toBe("KD 1.235");
    expect(formatKwd(-2000, "en")).toBe("KD -2.000");
    expect(formatKwd(12000, "ar")).toBe("د.ك 12.000");
    expect(formatKwd(1235, "ar")).toBe("د.ك 1.235");
    expect(formatKwd(-2000, "ar")).toBe("د.ك -2.000");
  });
});
