import { useMemo } from "react";
import { ArrowRight } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { CouponInput } from "@/components/site/CouponInput";
import { OrderItems, OrderLayout, OrderSummary } from "@/components/site/OrderLayout";
import { ShippingOffer } from "@/components/site/ShippingOffer";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { useEcommerceGates, usePriceVisibility, useSiteSetting, type PriceVisibility } from "@/lib/db";
import { holdNotice } from "@/lib/ecommerceMode";
import { useI18n } from "@/lib/i18n";
import { PAGE_STYLE_KEYS, pageStyle } from "@/lib/pageStyles";
import { useCartCoupon } from "@/lib/useCartCoupon";
import { BRAND_LIST } from "@/lib/brands";
import { useShippingOffer, type ShippingOfferState } from "@/lib/useShippingOffer";

/** The brands a cart line may carry. Any other brand has no known price. */
const KNOWN_BRANDS = new Set<string>(BRAND_LIST.map((brand) => brand.key));

/**
 * The price-visibility read, when this surface can make it.
 *
 * A surface whose data layer does not expose the read (a preview, a partially
 * built bundle) gets null: prices are hidden, but the cart keeps routing and
 * deciding exactly as it did before the read existed. The read fails before
 * it registers any hook, so the hook order never changes.
 */
function usePriceVisibilitySafely(): { data?: PriceVisibility; isPending?: boolean; isError?: boolean; error?: Error | null; refetch?: () => void } | null {
  try {
    return usePriceVisibility();
  } catch {
    return null;
  }
}

/**
 * The server offer, when this surface can read it.
 *
 * The read lives in db.ts. A storefront surface that does not expose it (a
 * preview, a partially built bundle) has no server clock and no offer: the
 * cart keeps its legacy free-delivery path and claims nothing. The read fails
 * before it registers any hook, so the hook order never changes.
 */
function useShippingOfferSafely(): ShippingOfferState | null {
  try {
    return useShippingOffer();
  } catch {
    return null;
  }
}

export default function Cart() {
  const setting = useSiteSetting<unknown>(PAGE_STYLE_KEYS.cart, "default");
  const gates = useEcommerceGates();
  const { showCart, canCheckout, mode } = gates;
  // The gate read reports its own readiness. A pending or failed read is not
  // an open shop: nothing is offered, nothing is redirected, nothing is paid.
  const gateRead = gates as typeof gates & {
    isPending?: boolean;
    isError?: boolean;
    error?: Error | null;
    refetch?: () => void;
  };
  const gatesPending = gateRead.isPending === true || gateRead.isLoading === true;
  const gatesFailed = gateRead.isError === true || gateRead.error != null;
  const { items, subtotalFils } = useCart();
  const { t, lang } = useI18n();
  // The product net after the coupon: the only amount the delivery offer
  // counts, and the amount the cart shows as its total.
  const { applied, discountFils, totalFils: productNetFils, updateCoupon } = useCartCoupon(subtotalFils);

  // The price-visibility row, read through the same hook the checkout uses,
  // from the same site_settings key. A `true` flag — `global` or a brand's —
  // hides that price. On a surface that cannot make the read at all, prices
  // are hidden but the cart keeps routing as it did before the read existed.
  const visibilityQuery = usePriceVisibilitySafely();
  const visibilityPending = visibilityQuery?.isPending === true;
  const visibilityFailed = visibilityQuery === null
    ? false
    : visibilityQuery.isError === true || visibilityQuery.error != null;

  // The store's shipping policy, on the server clock. An unreadable offer
  // shows no offer at all rather than a guess.
  const offer = useShippingOfferSafely();
  const policy = !offer || offer.isError || offer.isPending ? null : offer.policy;

  // Prices must be allowed for every line before any price-derived offer is
  // shown: an unknown brand or a hidden brand has no price to count. A read
  // that has not settled, that failed, or that cannot be made, hides prices.
  // Polarity matches AdminFlags.tsx and ProductCard.tsx (see
  // storefrontCatalog.test.tsx): `global: true` and `brands[brand]: true`
  // each mean that price is hidden, so prices are shown only when `global`
  // is `false` and every line's brand flag is `false` too.
  const pricesVisible = useMemo(() => {
    if (visibilityPending || visibilityFailed || !visibilityQuery) return false;
    const visibility = visibilityQuery.data;
    if (!visibility || visibility.global !== false) return false;
    return items.every((item) => KNOWN_BRANDS.has(item.brand) && visibility.brands[item.brand] === false);
  }, [visibilityPending, visibilityFailed, visibilityQuery, items]);

  const thresholdFils = policy?.mode === "free_above_threshold" ? Math.round(policy.freeThresholdKwd * 1000) : 0;
  const offerVisible =
    !gatesPending && !gatesFailed && !gates.isOnHold
    && !offer?.isPending && !offer?.isError
    && thresholdFils > 0 && pricesVisible;

  // A gate read that has not settled — the gates or the price-visibility row —
  // is not an open shop: nothing is offered, nothing is redirected.
  if (gatesPending || visibilityPending) {
    return <SiteLayout><div role="status" className="min-h-80 animate-pulse bg-muted" /></SiteLayout>;
  }
  // A read that failed stays closed — no prices, no free-shipping offer, no
  // way into the checkout — but it never redirects: a failed read is not proof
  // that shopping is closed. A retry is offered instead.
  if (gatesFailed || visibilityFailed) {
    const retry = () => {
      gateRead.refetch?.();
      visibilityQuery?.refetch?.();
      offer?.refetch();
    };
    return (
      <SiteLayout>
        <div className="mx-auto max-w-md px-4 py-24 text-center" role="alert">
          <p className="text-sm text-muted-foreground">{t("checkout.error.generic")}</p>
          <button
            type="button"
            onClick={retry}
            className="mt-4 rounded-full bg-brand px-6 py-2.5 text-sm font-semibold text-white hover:bg-brand/90"
          >
            {lang === "ar" ? "حاول مرة أخرى" : "Try again"}
          </button>
        </div>
      </SiteLayout>
    );
  }

  // Shopping closed entirely: the cart icon is hidden, so this page is only
  // reachable by a stale link or a bookmark.
  if (!showCart) return <Navigate to="/curemed" replace />;
  if (setting.isPending) return <SiteLayout><div role="status" className="min-h-80 animate-pulse bg-muted" /></SiteLayout>;
  const design = pageStyle(setting.data);
  if (design === "default") return <Navigate to="/checkout" replace />;

  const shipping = pricesVisible ? (
    <>
      <div className="order-row"><span>{t("shipping.cart.choose")}</span></div>
      <ShippingOffer
        mode={policy?.mode}
        thresholdFils={thresholdFils}
        productNetFils={productNetFils}
        visible={offerVisible}
      />
    </>
  ) : null;

  return (
    <OrderLayout design={design} page="cart" totalFils={productNetFils} hidePrices={!pricesVisible}>
      <div className="order-grid">
        <OrderItems hidePrices={!pricesVisible} />
        <OrderSummary
          cart
          hidePrices={!pricesVisible}
          discountFils={discountFils}
          totalFils={productNetFils}
          shipping={shipping}
          coupon={
            pricesVisible ? (
              <CouponInput
                subtotalFils={subtotalFils}
                discountFils={discountFils}
                applied={applied}
                onApply={updateCoupon}
                onRemove={() => updateCoupon(null)}
              />
            ) : null
          }
        >
          {canCheckout && pricesVisible ? (
            <Link to="/checkout" className="order-action">
              {t("cart.checkout")} <ArrowRight className="rtl:rotate-180" size={18} />
            </Link>
          ) : !canCheckout ? (
            <p className="mt-4 text-sm">{holdNotice(mode, lang)}</p>
          ) : null}
        </OrderSummary>
      </div>
    </OrderLayout>
  );
}
