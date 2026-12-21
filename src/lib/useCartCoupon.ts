import { useEffect, useState } from "react";
import type { AppliedCoupon } from "@/components/site/CouponInput";

const COUPON_KEY = "curemed.appliedCoupon";

function loadCoupon(): AppliedCoupon | null {
  try {
    const raw = sessionStorage.getItem(COUPON_KEY);
    return raw ? (JSON.parse(raw) as AppliedCoupon) : null;
  } catch { return null; }
}
export function saveCoupon(c: AppliedCoupon | null) {
  if (c) sessionStorage.setItem(COUPON_KEY, JSON.stringify(c));
  else sessionStorage.removeItem(COUPON_KEY);
}

export function useCartCoupon(subtotal: number) {
  const [applied, setApplied] = useState<AppliedCoupon | null>(null);
  useEffect(() => { setApplied(loadCoupon()); }, []);
  useEffect(() => {
    if (applied && subtotal < applied.coupon.minOrderAmount) {
      setApplied(null);
      saveCoupon(null);
    }
  }, [subtotal, applied]);

  const discount = applied ? Math.min(applied.discount, subtotal) : 0;
  const total = Math.max(0, subtotal - discount);

  function updateCoupon(next: AppliedCoupon | null) {
    setApplied(next);
    saveCoupon(next);
  }

  return { applied, discount, total, updateCoupon };
}
