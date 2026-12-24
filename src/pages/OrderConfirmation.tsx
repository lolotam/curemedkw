import { Link, useParams } from "react-router-dom";
import { CheckCircle2, Package } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useCheckoutConfirmation } from "@/lib/db";
import { useI18n } from "@/lib/i18n";
import { formatKwd } from "@/lib/checkoutMoney";
import { getGuestToken } from "@/lib/payment";

// Payment statuses for which going back to the checkout and paying again makes sense.
const RETRYABLE = new Set(["pending_payment", "payment_failed", "payment_cancelled", "payment_expired"]);

export default function OrderConfirmation() {
  const { id } = useParams<{ id: string }>();
  // A guest order is read with its payment session token. The registered owner
  // and an admin do not need one.
  const token = id ? getGuestToken(id) : null;
  const { data: order, isLoading } = useCheckoutConfirmation(id, token);
  const { t, lang } = useI18n();

  if (isLoading) return null;

  // Null when the order does not exist or this visitor may not see it.
  if (!order) {
    return (
      <SiteLayout>
        <section className="container py-16 md:py-24">
          <div className="max-w-xl mx-auto text-center">
            <p className="text-muted-foreground">{t("order.notFound")}</p>
            <Button asChild className="mt-8 bg-brand hover:bg-brand/90 text-white">
              <Link to="/curemed">{t("order.continueShopping")}</Link>
            </Button>
          </div>
        </section>
      </SiteLayout>
    );
  }

  // The frozen delivery of a v2 order. A legacy order carries no speed,
  // no fee and no far flag, so it shows no delivery block at all — no
  // invented speed, no invented fee and no invented zero.
  const hasDelivery = !!order.deliverySpeed;
  const deliverySpeedLabel = !hasDelivery
    ? ""
    : order.shippingFar
      ? t("shipping.choices.standard")
      : order.deliverySpeed === "same_day"
        ? t("shipping.choices.sameDay")
        : t("shipping.choices.nextDay");
  const deliveryFeeText = !hasDelivery
    ? ""
    // A frozen v2 fee shows its exact amount, including KD 0.000: the fee was
    // confirmed, and "free" would hide what the order actually recorded.
    : formatKwd(order.deliveryFeeFils, lang);

  const paid = order.paymentStatus === "paid";
  const refunded = order.paymentStatus === "refunded" || order.paymentStatus === "partially_refunded";
  const pending = order.paymentStatus === "pending_payment" || order.paymentStatus === "pending_status_update";
  const status = paid
    ? { text: t("order.payment.paid"), tone: "text-green-600" }
    : refunded
      ? { text: t("order.payment.refunded"), tone: "text-amber-600" }
      : pending
        ? { text: t("order.payment.pending"), tone: "text-amber-600" }
        : { text: t("order.payment.notCompleted"), tone: "text-rose-600" };

  return (
    <SiteLayout>
      <section className="container py-16 md:py-24">
        <div className="max-w-xl mx-auto text-center">
          <div className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-green-500/10 text-green-600 mb-4">
            <CheckCircle2 className="h-8 w-8" />
          </div>
          <h1 className="text-3xl font-bold">{t("order.thanks")}</h1>
          <p className="text-muted-foreground mt-2">{t("order.received")}</p>

          <div className="mt-8 rounded-2xl border border-border bg-card p-6 text-left">
            <div className="flex items-center justify-between mb-4">
              <div>
                <p className="text-xs uppercase font-semibold text-muted-foreground">
                  {t("order.number")}
                </p>
                <p className="font-bold text-lg">{order.orderNumber}</p>
                <p className={`mt-1 text-sm font-semibold ${status.tone}`}>{status.text}</p>
              </div>
              <Package className="h-6 w-6 text-brand" />
            </div>
            <ul className="divide-y divide-border">
              {order.items.map((i, index) => (
                <li key={`${i.productId ?? "item"}-${index}`} className="flex gap-3 py-3 text-sm">
                  {i.image && (
                    <img src={i.image} alt="" width={96} height={96} className="h-12 w-12 rounded-lg object-cover bg-brand-soft" loading="lazy" />
                  )}
                  <div className="flex-1 min-w-0">
                    <p className="font-medium line-clamp-1">{i.name}</p>
                    <p className="text-xs text-muted-foreground">×{i.quantity}</p>
                  </div>
                  <p className="font-semibold whitespace-nowrap">{formatKwd(i.lineTotalFils, lang)}</p>
                </li>
              ))}
            </ul>
            <div className="border-t border-border pt-3 mt-3 space-y-1.5 text-sm">
              <div className="flex justify-between">
                <span>{t("order.subtotal")}</span>
                <span>{formatKwd(order.subtotalFils, lang)}</span>
              </div>
              {order.discountFils > 0 && (
                <div className="flex justify-between">
                  <span>{t("coupon.discount")}{order.couponCode ? ` (${order.couponCode})` : ""}</span>
                  <span>{formatKwd(-order.discountFils, lang)}</span>
                </div>
              )}
              {hasDelivery && (
                <div className="flex justify-between">
                  <span>{t("shipping.checkout.speed")}</span>
                  <span>{deliverySpeedLabel}</span>
                </div>
              )}
              <div className="flex justify-between font-bold text-base">
                <span>{t("cart.total")}</span>
                <span>
                  {formatKwd(order.totalFils, lang)}
                  {hasDelivery ? ` (${t("shipping.checkout.fee")}: ${deliveryFeeText})` : ""}
                </span>
              </div>
            </div>
            {order.shippingFar && (
              <p className="text-xs text-muted-foreground mt-3">{t("shipping.choices.far")}</p>
            )}
            <p className="text-xs text-muted-foreground mt-4">
              {order.paymentMethod === "cod" ? t("checkout.cod") : t("checkout.payByLink")}
            </p>
          </div>

          {RETRYABLE.has(order.paymentStatus) && (
            <Button asChild variant="outline" className="mt-8">
              <Link to="/checkout">{t("payment.retry")}</Link>
            </Button>
          )}
          <Button asChild className="mt-8 bg-brand hover:bg-brand/90 text-white">
            <Link to="/curemed">{t("order.continueShopping")}</Link>
          </Button>
        </div>
      </section>
    </SiteLayout>
  );
}
