import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, ArrowRight, Check, Leaf, Minus, Plus, ShoppingBag, Trash2, Zap } from "lucide-react";
import { useCart, type CartItem } from "@/lib/cart";
import { formatKwd, toFils } from "@/lib/checkoutMoney";
import { useI18n } from "@/lib/i18n";
import type { PageStyle, ShopPage } from "@/lib/pageStyles";
import { SiteLayout } from "./SiteLayout";
import "./OrderLayout.css";

type Design = Exclude<PageStyle, "default">;

/** An amount in integer fils. KWD always shows its three decimals. */
function Money({ value }: { value: number }) {
  const { lang } = useI18n();
  return <bdi dir="ltr">{formatKwd(value, lang)}</bdi>;
}

const lineTotalFils = (item: CartItem) => toFils(item.price) * item.quantity;

export function OrderLayout({ design, page, totalFils, hidePrices = false, emptyExtra, children }: {
  design: Design;
  page: ShopPage;
  totalFils: number;
  /** True when prices must not be shown: the price-visibility gate said no. */
  hidePrices?: boolean;
  /** Rendered below the built-in empty-cart section instead of `children`. */
  emptyExtra?: ReactNode;
  children?: ReactNode;
}) {
  const { t, lang, dir } = useI18n();
  const { count } = useCart();
  const cart = page === "cart";
  const ar = lang === "ar";
  return (
    <SiteLayout inlineWhatsApp>
      <div className="order-view" data-design={design} data-page={page} dir={dir}>
        <div className="order-banner">
          <div className="order-width">
            {design === "coast" && <img src="/landing/kuwait-coast.svg" alt="" />}
            {design === "express" && <Zap className="order-flash" aria-hidden />}
            <div>
              {design === "oasis" && <small><Leaf size={16} />{ar ? "كيورميد الكويت" : "CureMed Kuwait"}</small>}
              <h1>{t(cart ? "cart.title" : "checkout.title")}</h1>
              <Link to="/curemed"><ArrowLeft size={17} className="rtl:rotate-180" />{t("checkout.continueShopping")}</Link>
            </div>
            {design === "express" && count > 0 && !hidePrices && (
              <div className="order-spot">{cart ? t("shipping.cart.net") : t("cart.total")}<Money value={totalFils} /></div>
            )}
          </div>
        </div>
        <div className="order-width order-body">
          {count ? children : (
            <>
              <section className="order-panel order-empty">
                <ShoppingBag size={42} />
                <h2>{t("cart.empty.title")}</h2>
                <Link className="order-action" to="/curemed">{t("cart.empty.cta")}</Link>
              </section>
              {emptyExtra}
            </>
          )}
        </div>
      </div>
    </SiteLayout>
  );
}

/** `disabled` freezes the cart controls while the order is being placed. */
export function OrderItems({ disabled = false, hidePrices = false }: { disabled?: boolean; hidePrices?: boolean }) {
  const { items, count, clear, setQuantity, remove } = useCart();
  const { t, lang } = useI18n();
  return (
    <div className="order-items">
      <ul>
        {items.map(item => {
          const name = lang === "ar" && item.nameAr ? item.nameAr : item.name;
          return (
            <li key={item.productId}>
              <img src={item.image} alt="" />
              <div className="order-name">
                <small dir="ltr">{item.brand}</small>
                <h3>{name}</h3>
              </div>
              <div className="order-quantity" dir="ltr">
                <button type="button" disabled={disabled || item.quantity <= 1} aria-label={t("cart.decrease") + " " + name}
                  onClick={() => setQuantity(item.productId, item.quantity - 1)}><Minus size={15} /></button>
                <strong>{item.quantity}</strong>
                <button type="button" disabled={disabled} aria-label={t("cart.increase") + " " + name}
                  onClick={() => setQuantity(item.productId, item.quantity + 1)}><Plus size={15} /></button>
              </div>
              {!hidePrices && <Money value={lineTotalFils(item)} />}
              <button type="button" className="order-remove" disabled={disabled} aria-label={t("cart.remove") + " " + name}
                onClick={() => remove(item.productId)}><Trash2 size={17} /></button>
            </li>
          );
        })}
      </ul>
      <div className="order-row order-foot">
        <span>{lang === "ar" ? "عدد القطع" : "Items"} · {count}</span>
        <button type="button" disabled={disabled} onClick={clear}>{t("cart.clear")}</button>
      </div>
    </div>
  );
}

/** Amounts in integer fils. `disabled` freezes the summary while the order is being placed. */
export function OrderSummary({ totalFils, discountFils, coupon, shipping, delivery, children, cart = false, disabled = false, hidePrices = false }: {
  totalFils: number;
  discountFils: number;
  coupon: ReactNode;
  /** The delivery block: the free-shipping offer and the speed choice. */
  shipping?: ReactNode;
  /** The chosen speed and its fee, once the store's policy is known. */
  delivery?: { speedLabel: string; feeFils: number };
  children: ReactNode;
  cart?: boolean;
  disabled?: boolean;
  /** True when prices must not be shown: only messages and actions remain. */
  hidePrices?: boolean;
}) {
  const { t } = useI18n();
  const { subtotalFils } = useCart();
  return (
    <aside className="order-panel order-summary">
      <h2>{t("cart.summary")}</h2>
      {!cart && <OrderItems disabled={disabled} hidePrices={hidePrices} />}
      {!hidePrices && <div className="order-coupon">{coupon}</div>}
      {shipping}
      {!hidePrices && <div className="order-row"><span>{t("cart.subtotal")}</span><Money value={subtotalFils} /></div>}
      {!hidePrices && discountFils > 0 && <div className="order-row"><span>{t("coupon.discount")}</span><Money value={-discountFils} /></div>}
      {!hidePrices && delivery && (
        <>
          <div className="order-row"><span>{t("shipping.checkout.speed")}</span><span>{delivery.speedLabel}</span></div>
          <div className="order-row"><span>{t("shipping.checkout.fee")}</span><Money value={delivery.feeFils} /></div>
        </>
      )}
      {!hidePrices && (
        <div className="order-row order-total" aria-live="polite">
          <span>{cart ? t("shipping.cart.net") : t("cart.total")}</span>
          <Money value={totalFils} />
        </div>
      )}
      {children}
    </aside>
  );
}

// Only the active step is mounted on guided layouts. Values live in Checkout,
// and the same native controls and final order handler serve every design.
export function CheckoutSteps({ design, contact, address, payment, summary, onSubmit, disabled = false }: {
  design: Design;
  contact: ReactNode;
  address: ReactNode;
  payment: ReactNode;
  summary: (ready: boolean) => ReactNode;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
  /** Set while the order is being placed: the steps cannot be changed under it. */
  disabled?: boolean;
}) {
  const { t, lang } = useI18n();
  const [step, setStep] = useState(0);
  const current = useRef<HTMLHeadingElement>(null);
  const guided = design !== "coast";
  const express = design === "express";
  const titles = [t("checkout.contact"), t("checkout.address"), t("checkout.payment")];
  const ready = !guided || step === titles.length - 1;
  const moved = useRef(false);
  useEffect(() => {
    if (moved.current) current.current?.focus();
  }, [step]);

  function goTo(next: number) {
    moved.current = true;
    setStep(next);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    if (disabled) return event.preventDefault();
    if (ready) return onSubmit(event);
    event.preventDefault();
    const fields = event.currentTarget.querySelectorAll<HTMLInputElement | HTMLSelectElement>("[required]");
    for (const field of fields) {
      if (!field.reportValidity()) return;
      if (!field.value.trim()) {
        field.focus();
        return;
      }
    }
    goTo(step + 1);
  }

  const label = (index: number) => (
    <>
      <span>{guided && index < step ? <Check size={16} /> : index + 1}</span>
      {titles[index]}
    </>
  );
  return (
    <form className="order-grid" onSubmit={handleSubmit}>
      <div className="order-sections">
        {express && (
          <div className="order-track">
            {titles.map((_, i) => (
              <button type="button" key={i} disabled={disabled || i >= step} aria-current={i === step ? "step" : undefined}
                onClick={() => goTo(i)}>{label(i)}</button>
            ))}
          </div>
        )}
        {[contact, address, payment].map((content, i) => {
          const open = !guided || step === i;
          if (express && !open) return null;
          return (
            <section className="order-panel" key={i}>
              {open ? (
                <>
                  <h2 tabIndex={-1} ref={guided ? current : undefined}>{label(i)}</h2>
                  {content}
                  {!ready && (
                    <button className="order-action" type="submit" key="next" disabled={disabled}>
                      {lang === "ar" ? "التالي" : "Next"} · {titles[step + 1]} <ArrowRight className="rtl:rotate-180" size={18} />
                    </button>
                  )}
                </>
              ) : (
                <button type="button" className="order-closed" disabled={disabled || i > step} onClick={() => goTo(i)}>
                  {label(i)}{i < step && <u>{lang === "ar" ? "تعديل" : "Edit"}</u>}
                </button>
              )}
            </section>
          );
        })}
      </div>
      {summary(ready)}
    </form>
  );
}
