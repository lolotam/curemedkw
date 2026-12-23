// The free-delivery offer, as one shared callout.
//
// It shows exactly two things: how much more is needed for free delivery, or
// that delivery is now free. The amount is the difference between the basket
// and the minimum, never the minimum itself.
//
// The callout never carries the meaning by colour alone: the text says it and
// a decorative icon repeats it. Below the minimum the box glows softly
// (2.4 s, far below the 3 Hz flash limit, shadow only); the free confirmation
// is calm and static. A shopper who asked for reduced motion gets the same
// words with no animation at all.

import { Check, Truck } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import type { ShippingPolicyMode } from "@/lib/shippingPolicy";
import { cn } from "@/lib/utils";

export interface ShippingOfferProps {
  /** The store's shipping mode. Only the threshold mode has an offer. */
  mode: ShippingPolicyMode | null | undefined;
  /** The free-delivery minimum, in fils. */
  thresholdFils: number;
  /** The product net after the coupon, in fils. */
  productNetFils: number;
  /** False while a gate (hold, visibility, policy read) blocks the offer. */
  visible: boolean;
}

/** "0.001" with three decimals; the currency label is added by the caller. */
function amountDigits(fils: number): string {
  return (Math.abs(Math.round(fils)) / 1000).toFixed(3);
}

export function ShippingOffer({ mode, thresholdFils, productNetFils, visible }: ShippingOfferProps) {
  const { t, lang } = useI18n();

  // Only the threshold mode has an offer, and only with a positive minimum.
  if (!visible || mode !== "free_above_threshold" || !(thresholdFils > 0)) return null;

  const remaining = Math.max(0, Math.round(thresholdFils) - Math.round(productNetFils));
  const free = remaining === 0;
  const digits = amountDigits(remaining);
  const currency = lang === "ar" ? "د.ك" : "KD";

  return (
    <div
      role="status"
      aria-live="polite"
      aria-atomic="true"
      className={cn("shipping-offer", free ? "shipping-offer-free" : "shipping-offer-below")}
    >
      {free ? (
        <Check aria-hidden="true" focusable="false" className="shipping-offer-icon" size={18} />
      ) : (
        <Truck aria-hidden="true" focusable="false" className="shipping-offer-icon" size={18} />
      )}
      <p className="shipping-offer-text">
        {free ? (
          t("shipping.offer.free")
        ) : lang === "ar" ? (
          <>
            {t("shipping.offer.remainingBefore")} <bdi dir="ltr">{digits}</bdi> {currency}{" "}
            {t("shipping.offer.remainingAfter")}
          </>
        ) : (
          <>
            {t("shipping.offer.remainingBefore")} <bdi dir="ltr">{currency} {digits}</bdi>{" "}
            {t("shipping.offer.remainingAfter")}
          </>
        )}
      </p>
    </div>
  );
}
