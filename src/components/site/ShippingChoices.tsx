// The delivery speed choice.
//
// One keyboard-operable radio group: Next Day is always offered, and Same Day
// is offered only where it can actually run. Where it cannot, the option is
// either hidden (the store does not offer it at all) or shown disabled with
// the reason spelled out, so a shopper is never left guessing.
//
// The reason follows one fixed order - mode, switch, country, distant area,
// weekday, closing time - so the shopper always reads the first reason that
// applies, and the distant-area notice is never lost behind another one.

import { useI18n } from "@/lib/i18n";
import { formatKwd } from "@/lib/checkoutMoney";
import { formatCutoffTime } from "@/lib/shippingPolicy";
import type { DeliverySpeed, ShippingEligibilityReason } from "@/lib/shippingQuote";
import type { ShippingPolicyMode } from "@/lib/shippingPolicy";
import { cn } from "@/lib/utils";

export interface ShippingChoicesProps {
  /** The store's shipping mode. "free_all" has nothing to choose. */
  mode: ShippingPolicyMode | null | undefined;
  /** The chosen speed. */
  value: DeliverySpeed;
  /** Called with the speed the shopper picked. */
  onChange: (speed: DeliverySpeed) => void;
  /** The Next Day fee, in fils. */
  nextDayFeeFils: number;
  /** The Same Day fee, in fils. */
  sameDayFeeFils: number;
  /** Whether Same Day can be chosen right now. */
  sameDayEligible: boolean;
  /** Why Same Day is not on offer, when it is not. */
  sameDayReason?: ShippingEligibilityReason | null;
  /** The store's closing time, "HH:MM" in Kuwait time. */
  cutoffTime: string;
  /** True for the fifteen distant Kuwait areas. */
  far: boolean;
  /** Freezes the group while the order is being placed. */
  disabled?: boolean;
}

/** Reasons that mean the store does not offer Same Day at all. */
const HIDDEN_REASONS: ShippingEligibilityReason[] = ["mode", "disabled", "non_kuwait", "far"];

export function ShippingChoices({
  mode,
  value,
  onChange,
  nextDayFeeFils,
  sameDayFeeFils,
  sameDayEligible,
  sameDayReason,
  cutoffTime,
  far,
  disabled = false,
}: ShippingChoicesProps) {
  const { t, lang } = useI18n();

  // No readable policy: nothing to choose and nothing to promise.
  if (!mode) return null;

  // Free delivery for everyone has one speed: there is nothing to choose. The
  // distant-area notice still stands: the rate is free, the extra time is not.
  if (mode === "free_all") {
    return far ? <p className="shipping-choices-note">{t("shipping.choices.far")}</p> : null;
  }

  const time = formatCutoffTime(cutoffTime, lang);
  const reason = sameDayEligible ? null : (sameDayReason ?? null);
  const showSameDay = !reason || !HIDDEN_REASONS.includes(reason);
  const farNotice = far ? t("shipping.choices.far") : null;
  const reasonNotice = !farNotice && reason === "cutoff"
    ? t("shipping.choices.closed").replace("{time}", time)
    : !farNotice && reason === "weekday"
      ? t("shipping.choices.dayExcluded")
      : null;

  return (
    <div role="radiogroup" aria-label={t("shipping.choices.group")} className="shipping-choices">
      <label className={cn("shipping-choice", value === "next_day" && "shipping-choice-selected")}>
        <input
          type="radio"
          name="checkout-delivery-speed"
          value="next_day"
          checked={value === "next_day"}
          disabled={disabled}
          onChange={() => onChange("next_day")}
        />
        <span className="shipping-choice-body">
          <strong>{far ? t("shipping.choices.standard") : t("shipping.choices.nextDay")}</strong>
          <bdi dir="ltr">{formatKwd(nextDayFeeFils, lang)}</bdi>
        </span>
      </label>
      {showSameDay && (
        <label className={cn("shipping-choice", value === "same_day" && "shipping-choice-selected")}>
          <input
            type="radio"
            name="checkout-delivery-speed"
            value="same_day"
            checked={value === "same_day"}
            disabled={disabled || !sameDayEligible}
            onChange={() => onChange("same_day")}
          />
          <span className="shipping-choice-body">
            <strong>{t("shipping.choices.sameDay")}</strong>
            <small>{t("shipping.choices.sameDayBefore").replace("{time}", time)}</small>
            <bdi dir="ltr">{formatKwd(sameDayFeeFils, lang)}</bdi>
          </span>
        </label>
      )}
      {farNotice && <p className="shipping-choices-note">{farNotice}</p>}
      {reasonNotice && <p className="shipping-choices-note">{reasonNotice}</p>}
    </div>
  );
}
