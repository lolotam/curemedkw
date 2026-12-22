import { useEffect, useState } from "react";
import type { AppliedCoupon } from "@/components/site/CouponInput";
import { couponDiscountFils, toFils } from "@/lib/checkoutMoney";

const COUPON_KEY = "curemed.appliedCoupon";

function isAppliedCoupon(value: unknown): value is AppliedCoupon {
  if (typeof value !== "object" || value === null) return false;
  const { coupon, discount } = value as { coupon?: Partial<AppliedCoupon["coupon"]>; discount?: unknown };
  return typeof coupon?.code === "string" && coupon.code.length > 0
    && (coupon.discountType === "percent" || coupon.discountType === "fixed")
    && typeof coupon.discountValue === "number" && Number.isFinite(coupon.discountValue)
    && typeof coupon.minOrderAmount === "number" && Number.isFinite(coupon.minOrderAmount)
    && typeof discount === "number" && Number.isFinite(discount);
}

/** Reads the coupon of this tab. Stored shape is unchanged from earlier releases. */
function loadCoupon(): AppliedCoupon | null {
  try {
    if (typeof window === "undefined") return null;
    const raw = sessionStorage.getItem(COUPON_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    return isAppliedCoupon(parsed) ? parsed : null;
  } catch { return null; }
}
export function saveCoupon(c: AppliedCoupon | null) {
  try {
    if (c) sessionStorage.setItem(COUPON_KEY, JSON.stringify(c));
    else sessionStorage.removeItem(COUPON_KEY);
  } catch { /* Storage can be blocked: the coupon still applies for this visit. */ }
}

/**
 * The applied coupon and the totals with it, in integer fils.
 *
 * The discount is recomputed from the coupon terms on every subtotal change,
 * with the same arithmetic as `private.checkout_coupon_quote`, instead of
 * being frozen at the subtotal the coupon was entered for.
 */
export function useCartCoupon(subtotalFils: number) {
  const [applied, setApplied] = useState<AppliedCoupon | null>(() => loadCoupon());

  const minOrderFils = applied ? toFils(applied.coupon.minOrderAmount) : 0;
  const belowMinimum = applied !== null && subtotalFils < minOrderFils;
  useEffect(() => {
    if (belowMinimum) {
      setApplied(null);
      saveCoupon(null);
    }
  }, [belowMinimum]);

  const discountFils = applied && !belowMinimum ? couponDiscountFils(subtotalFils, applied.coupon) : 0;
  const totalFils = Math.max(0, subtotalFils - discountFils);

  function updateCoupon(next: AppliedCoupon | null) {
    setApplied(next);
    saveCoupon(next);
  }

  return { applied: applied && !belowMinimum ? applied : null, discountFils, totalFils, updateCoupon };
}
