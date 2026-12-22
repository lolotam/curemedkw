import { useEffect, useRef, useState } from "react";
import { Loader2, Tag, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { validateCoupon, type Coupon } from "@/lib/db";
import { useI18n } from "@/lib/i18n";
import { formatKwd, fromFils } from "@/lib/checkoutMoney";

export interface AppliedCoupon {
  coupon: Coupon;
  /** Discount in KWD at the subtotal the coupon was entered for. The live discount is always recomputed. */
  discount: number;
}

/**
 * Promo code entry. The subtotal and the applied coupon can change while a
 * code is being checked; an answer that no longer matches what is on screen is
 * dropped instead of applying a coupon quoted for another cart.
 */
export function CouponInput({
  subtotalFils,
  discountFils,
  applied,
  onApply,
  onRemove,
  disabled = false,
}: {
  subtotalFils: number;
  /** The live discount of `applied` at the current subtotal, in fils. */
  discountFils: number;
  applied: AppliedCoupon | null;
  onApply: (a: AppliedCoupon) => void;
  onRemove: () => void;
  /** Set while the order is being placed: the totals must not move under it. */
  disabled?: boolean;
}) {
  const { t, lang } = useI18n();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  // The latest props, readable after an await without a stale closure.
  const latest = useRef({ subtotalFils, applied });
  latest.current = { subtotalFils, applied };
  const pending = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pending.current += 1;
    };
  }, []);
  // A coupon applied or removed while a code is being checked ends that check.
  useEffect(() => {
    pending.current += 1;
    setBusy(false);
  }, [applied]);

  const apply = async () => {
    const entered = code.trim();
    if (!entered || disabled) return;
    const request = ++pending.current;
    const quotedFor = latest.current.subtotalFils;
    setBusy(true);
    try {
      const r = await validateCoupon(entered, fromFils(quotedFor));
      if (request !== pending.current) return; // a newer request or a removal superseded this one
      if (!mounted.current) return;
      if (quotedFor !== latest.current.subtotalFils || latest.current.applied !== null) return;
      if (r.ok === false) {
        toast.error(r.reason);
        return;
      }
      onApply({ coupon: r.coupon, discount: r.discount });
      toast.success(t("coupon.applied"));
      setCode("");
    } finally {
      if (request === pending.current) setBusy(false);
    }
  };

  if (applied) {
    return (
      <div className="flex items-center justify-between rounded-lg border border-brand/30 bg-brand/5 px-3 py-2 text-sm">
        <div className="flex items-center gap-2 min-w-0">
          <Tag className="h-4 w-4 text-brand shrink-0" />
          <span className="font-mono font-bold text-brand truncate">{applied.coupon.code}</span>
          <span className="text-xs text-muted-foreground shrink-0">
            −{formatKwd(discountFils, lang)}
          </span>
        </div>
        <Button type="button" variant="ghost" size="icon" className="h-7 w-7" onClick={onRemove} disabled={disabled}
          aria-label={t("coupon.remove") + " " + applied.coupon.code}>
          <X className="h-4 w-4" />
        </Button>
      </div>
    );
  }

  return (
    <div className="flex gap-2">
      <Input
        value={code}
        onChange={(e) => setCode(e.target.value.toUpperCase())}
        aria-label={t("coupon.label")}
        placeholder={t("coupon.label")}
        className="flex-1"
        disabled={disabled}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            void apply();
          }
        }}
      />
      <Button type="button" variant="outline" onClick={apply} disabled={disabled || busy || !code.trim()}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : t("coupon.apply")}
      </Button>
    </div>
  );
}
