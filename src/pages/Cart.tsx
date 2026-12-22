import { ArrowRight } from "lucide-react";
import { Link, Navigate } from "react-router-dom";
import { CouponInput } from "@/components/site/CouponInput";
import { OrderItems, OrderLayout, OrderSummary } from "@/components/site/OrderLayout";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { useEcommerceGates, useSiteSetting } from "@/lib/db";
import { holdNotice } from "@/lib/ecommerceMode";
import { useI18n } from "@/lib/i18n";
import { PAGE_STYLE_KEYS, pageStyle } from "@/lib/pageStyles";
import { useCartCoupon } from "@/lib/useCartCoupon";

export default function Cart() {
  const setting = useSiteSetting<unknown>(PAGE_STYLE_KEYS.cart, "default");
  const { showCart, canCheckout, mode } = useEcommerceGates();
  const { subtotalFils } = useCart();
  const { t, lang } = useI18n();
  const { applied, discountFils, totalFils, updateCoupon } = useCartCoupon(subtotalFils);

  if (!showCart) return <Navigate to="/curemed" replace />;
  if (setting.isPending) return <SiteLayout><div role="status" className="min-h-80 animate-pulse bg-muted" /></SiteLayout>;
  const design = pageStyle(setting.data);
  if (design === "default") return <Navigate to="/checkout" replace />;

  return (
    <OrderLayout design={design} page="cart" totalFils={totalFils}>
      <div className="order-grid">
        <OrderItems />
        <OrderSummary
          cart
          discountFils={discountFils}
          totalFils={totalFils}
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
          {canCheckout ? (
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
