import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { saveCoupon, useCartCoupon } from "./useCartCoupon";
import type { AppliedCoupon } from "@/components/site/CouponInput";

const PERCENT_10: AppliedCoupon = {
  coupon: {
    id: "c1",
    code: "SAVE10",
    discountType: "percent",
    discountValue: 10,
    minOrderAmount: 10,
    maxUses: 100,
    usedCount: 0,
    expiresAt: null,
    isActive: true,
    description: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  discount: 1,
};

const FIXED_5: AppliedCoupon = {
  coupon: {
    id: "c2",
    code: "FLAT5",
    discountType: "fixed",
    discountValue: 5,
    minOrderAmount: 0,
    maxUses: null,
    usedCount: 0,
    expiresAt: null,
    isActive: true,
    description: "",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
  },
  discount: 3,
};

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("useCartCoupon", () => {
  it("dynamically recomputes percent discount when subtotal increases or decreases", () => {
    const { result, rerender } = renderHook(({ subtotalFils }) => useCartCoupon(subtotalFils), {
      initialProps: { subtotalFils: 10000 },
    });

    act(() => result.current.updateCoupon(PERCENT_10));
    expect(result.current.discountFils).toBe(1000);
    expect(result.current.totalFils).toBe(9000);

    // Increase subtotal: 10.000 -> 30.000
    rerender({ subtotalFils: 30000 });
    expect(result.current.discountFils).toBe(3000);
    expect(result.current.totalFils).toBe(27000);

    // Decrease subtotal: 30.000 -> 12.345 (half-up)
    rerender({ subtotalFils: 12345 });
    expect(result.current.discountFils).toBe(1235);
    expect(result.current.totalFils).toBe(11110);
  });

  it("clamps fixed discount to subtotal and recalculates upward when subtotal grows", () => {
    saveCoupon(FIXED_5);
    const { result, rerender } = renderHook(({ subtotalFils }) => useCartCoupon(subtotalFils), {
      initialProps: { subtotalFils: 3000 },
    });

    expect(result.current.discountFils).toBe(3000);
    expect(result.current.totalFils).toBe(0);

    rerender({ subtotalFils: 8000 });
    expect(result.current.discountFils).toBe(5000);
    expect(result.current.totalFils).toBe(3000);
  });

  it("auto-drops coupon below minOrderAmount and does not resurrect it when subtotal rises back", () => {
    saveCoupon(PERCENT_10);
    const { result, rerender } = renderHook(({ subtotalFils }) => useCartCoupon(subtotalFils), {
      initialProps: { subtotalFils: 10000 },
    });
    expect(result.current.applied?.coupon.code).toBe("SAVE10");

    rerender({ subtotalFils: 9999 });
    expect(result.current.applied).toBeNull();
    expect(result.current.discountFils).toBe(0);
    expect(result.current.totalFils).toBe(9999);
    expect(window.sessionStorage.getItem("curemed.appliedCoupon")).toBeNull();

    // Rising back above minimum must NOT resurrect the dropped coupon
    rerender({ subtotalFils: 20000 });
    expect(result.current.applied).toBeNull();
    expect(result.current.discountFils).toBe(0);
    expect(result.current.totalFils).toBe(20000);
  });

  it("migrates/ignores invalid legacy sessionStorage shapes without crashing", () => {
    window.sessionStorage.setItem(
      "curemed.appliedCoupon",
      JSON.stringify({ coupon: { code: "LEGACY", minOrderAmount: 5 }, discount: 2 }),
    );
    const { result } = renderHook(() => useCartCoupon(10000));
    expect(result.current.applied).toBeNull();
    expect(result.current.discountFils).toBe(0);
    expect(result.current.totalFils).toBe(10000);
  });
});
