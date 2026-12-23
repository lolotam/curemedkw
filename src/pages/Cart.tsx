import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { CouponInput } from "@/components/site/CouponInput";
import { OrderItems, OrderLayout, OrderSummary } from "@/components/site/OrderLayout";
import { ShippingOffer } from "@/components/site/ShippingOffer";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { useEcommerceGates, useSiteSetting } from "@/lib/db";
import { holdNotice } from "@/lib/ecommerceMode";
import { useI18n } from "@/lib/i18n";
import { PAGE_STYLE_KEYS, pageStyle } from "@/lib/pageStyles";
import { useCartCoupon } from "@/lib/useCartCoupon";
import { BRAND_LIST } from "@/lib/brands";
import { resolvePriceVisibility } from "@/lib/priceVisibility";
import { SHIPPING_POLICY_KEY, readShippingPolicy, type ShippingPolicy } from "@/lib/shippingPolicy";

/** The brands a cart line may carry. Any other brand has no known price. */
const KNOWN_BRANDS = new Set<string>(BRAND_LIST.map((brand) => brand.key));

export default function Cart() {
  const setting = useSiteSetting<unknown>(PAGE_STYLE_KEYS.cart, "default");
  const gates = useEcommerceGates();
  const { showCart, canCheckout, mode } = gates;
  // The gate read reports its own readiness. A pending or failed read is not
  // an open shop: nothing is offered, nothing is redirected, nothing is paid.
  const gateRead = gates as typeof gates & { isPending?: boolean; isError?: boolean };
  const gatesPending = gateRead.isPending === true || gateRead.isLoading === true;
  const gatesFailed = gateRead.isError === true || gateRead.error != null;
  const { items, subtotalFils } = useCart();
  const { t, lang } = useI18n();
  // The product net after the coupon: the only amount the delivery offer
  // counts, and the amount the cart shows as its total.
  const { applied, discountFils, totalFils: productNetFils, updateCoupon } = useCartCoupon(subtotalFils);

  // The price-visibility row, read and resolved exactly as the storefront
  // hook reads it, from the same site_settings key.
  const visibilitySetting = useSiteSetting<unknown>("price_visibility", null);
  const visibility = useMemo(() => resolvePriceVisibility(visibilitySetting.data), [visibilitySetting.data]);

  // The store's shipping policy. An absent row leaves the default policy in
  // place (free delivery, no offer); a row that cannot be read shows no offer
  // at all rather than a guess.
  const policySetting = useSiteSetting<unknown>(SHIPPING_POLICY_KEY, null);
  const policy = useMemo((): ShippingPolicy | null => {
    const raw = policySetting.data;
    if (raw === null || raw === undefined) return null;
    try {
      return readShippingPolicy(raw);
    } catch {
      return null;
    }
  }, [policySetting.data]);

  // Prices must be allowed for every line before any price-derived offer is
  // shown: an unknown brand or a hidden brand has no price to count.
  const pricesVisible = useMemo(() => {
    if (!visibility || visibility.global) return false;
    return items.every((item) => KNOWN_BRANDS.has(item.brand) && visibility.brands[item.brand] === false);
  }, [visibility, items]);

  const thresholdFils = policy?.mode === "free_above_threshold" ? Math.round(policy.freeThresholdKwd * 1000) : 0;
  const offerVisible =
    !gatesPending && !gatesFailed && !gates.isOnHold && thresholdFils > 0 && pricesVisible;

  // Shopping closed entirely: the cart icon is hidden, so this page is only
  // reachable by a stale link or a bookmark. A gate that cannot be read is
  // not proof that shopping is closed, so it never redirects.
  if (!showCart && !gatesPending && !gatesFailed) return <Navigate to="/curemed" replace />;
  if (setting.isPending) return <SiteLayout><div role="status" className="min-h-80 animate-pulse bg-muted" /></SiteLayout>;
  const design = pageStyle(setting.data);
  if (design === "default") return <Navigate to="/checkout" replace />;

  const shipping = (
    <>
      <div className="order-row"><span>{t("shipping.cart.choose")}</span></div>
      <ShippingOffer
        mode={policy?.mode}
        thresholdFils={thresholdFils}
        productNetFils={productNetFils}
        visible={offerVisible}
      />
    </>
  );

  return (
    <OrderLayout design={design} page="cart" totalFils={productNetFils}>
      <div className="order-grid">
        <OrderItems />
        <OrderSummary
          cart
          discountFils={discountFils}
          totalFils={productNetFils}
          shipping={shipping}
          coupon={
            <CouponInput
              subtotalFils={subtotalFils}
              discountFils={discountFils}
              applied={applied}
              onApply={updateCoupon}
              onRemove={() => updateCoupon(null)}
            />
          }
        >
          {canCheckout && !gatesPending && !gatesFailed ? (
            <Link to="/checkout" className="order-action">
              {t("cart.checkout")} <ArrowRight className="rtl:rotate-180" size={18} />
            </Link>
          ) : (
            <p className="mt-4 text-sm">{holdNotice(mode, lang)}</p>
          )}
        </OrderSummary>
      </div>
    </OrderLayout>
  );
}
