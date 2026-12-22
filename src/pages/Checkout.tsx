import { useEffect, useRef, useState, useMemo } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import {
  ArrowLeft,
  Loader2,
  User,
  MapPin,
  Wallet,
  ReceiptText,
  Sparkles,
  Tag,
  ShoppingBag,
  Plus,
  Minus,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SiteLayout } from "@/components/site/SiteLayout";
import { useCart } from "@/lib/cart";
import { useI18n } from "@/lib/i18n";
import {
  CheckoutOrderError,
  useCreateOrder,
  useProfile,
  useEcommerceGates,
  useSiteSetting,
  type CreateOrderResult,
} from "@/lib/db";
import { holdNotice } from "@/lib/ecommerceMode";
import { useAuth } from "@/lib/auth";
import { useCartCoupon, saveCoupon } from "@/lib/useCartCoupon";
import { PAGE_STYLE_KEYS, pageStyle } from "@/lib/pageStyles";
import { CheckoutSteps, OrderLayout, OrderSummary } from "@/components/site/OrderLayout";
import { CouponInput } from "@/components/site/CouponInput";
import { COUNTRIES, findCountry, findGovernorate } from "@/lib/regionsData";
import { cn } from "@/lib/utils";
import { toast } from "sonner";
import { logOperation } from "@/lib/logs";
import {
  ColorfulHeroBg,
  GlowCard,
  Icon3D,
  Reveal,
  type GradientKey,
} from "@/components/site/ColorfulFx";
import type { LucideIcon } from "lucide-react";
import {
  createMyFatoorahPayment,
  saveGuestToken,
  type CreatePaymentResult,
} from "@/lib/payment";
import { couponDiscountFils, formatKwd, toFils } from "@/lib/checkoutMoney";
import {
  checkoutFingerprint,
  clearCheckoutSession,
  pendingOrderFor,
  rememberCheckoutOrder,
  renewCheckoutSession,
  resolveCheckoutSession,
  savePendingCart,
  type CheckoutCustomer,
  type CheckoutSession,
} from "@/lib/checkoutSession";
import { canUseApplePay, canUseGooglePay } from "@/lib/deviceWallets";
import knetLogo from "@/assets/payment/knet.png";
import cardLogo from "@/assets/payment/visa-mastercard.png";
import applePayLogo from "@/assets/payment/apple-pay.png";
import googlePayLogo from "@/assets/payment/google-pay.png";


const KUWAIT_DIAL_CODE = "+965";

function getKuwaitLocalPhone(value: string | null | undefined) {
  const digits = String(value ?? "").replace(/\D/g, "");
  return digits.startsWith("965") ? digits.slice(3, 11) : digits.slice(0, 8);
}

function formatKuwaitPhone(localPhone: string) {
  return `${KUWAIT_DIAL_CODE}${getKuwaitLocalPhone(localPhone)}`;
}

interface CheckoutForm {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  country: string;
  governorate: string;
  area: string;
  block: string;
  street: string;
  building: string;
  addressLine: string;
  notes: string;
}

const DEFAULT_FORM: CheckoutForm = {
  customerName: "",
  customerEmail: "",
  customerPhone: "",
  country: "Kuwait",
  governorate: "",
  area: "",
  block: "",
  street: "",
  building: "",
  addressLine: "",
  notes: "",
};

// Persist the checkout form locally so a returning shopper (guest or signed-in)
// sees their previously entered details. Survives reloads and sessions.
const FORM_KEY = "curemed.checkout.form.v1";
function loadForm(): CheckoutForm {
  try {
    const raw = localStorage.getItem(FORM_KEY);
    if (!raw) return { ...DEFAULT_FORM };
    const parsed = JSON.parse(raw) as Partial<CheckoutForm>;
    return { ...DEFAULT_FORM, ...parsed };
  } catch {
    return { ...DEFAULT_FORM };
  }
}
function saveForm(form: CheckoutForm) {
  try {
    localStorage.setItem(FORM_KEY, JSON.stringify(form));
  } catch { /* ignore quota/SSR */ }
}

interface PaymentMethodItem {
  key: string;
  labelKey: string;
  logo: string;
}

// The methods MyFatoorah's hosted page offers. None is chosen here: the
// shopper picks one on that page, so one invoice serves every method.
// KNET + Visa/Mastercard are always shown; device wallets are appended at runtime.
const BASE_METHODS: PaymentMethodItem[] = [
  { key: "knet", labelKey: "checkout.method.knet", logo: knetLogo },
  { key: "card", labelKey: "checkout.method.card", logo: cardLogo },
];

/** The key is no longer usable, and the refused call ordered nothing. */
const STALE_KEY_CODES = new Set(["checkout_key_conflict", "checkout_superseded", "checkout_key_expired"]);
/** Waits for another request's lease on the same order to end. */
const PAYMENT_RETRY_DELAY_MS = 2_000;
const PAYMENT_RETRY_LIMIT = 2;
/** What the shopper must confirm after the server quoted different totals. */
type QuoteNotice = "price_changed" | "coupon_changed" | "price_and_coupon_changed";
const QUOTE_NOTICE_KEY: Record<QuoteNotice, string> = {
  price_changed: "checkout.quote.priceChanged",
  coupon_changed: "checkout.quote.couponChanged",
  price_and_coupon_changed: "checkout.quote.priceAndCouponChanged",
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function Checkout() {
  const { items, subtotalFils, clear, setQuantity, remove, syncUnitPrices } = useCart();
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const { showCart, canCheckout, mode } = useEcommerceGates();
  const setting = useSiteSetting<unknown>(PAGE_STYLE_KEYS.checkout, "default");
  const design = pageStyle(setting.data);
  const { applied, discountFils, totalFils, updateCoupon } = useCartCoupon(subtotalFils);
  const createOrder = useCreateOrder();
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);

  const [form, setForm] = useState<CheckoutForm>(() => loadForm());
  const [redirecting, setRedirecting] = useState(false);
  // `submitting` covers the order call, `redirecting` the payment link.
  const [submitting, setSubmitting] = useState(false);
  // The lock is taken before the first await, so two clicks can never start
  // two orders. `submitting` alone lags a render behind.
  const submitLock = useRef(false);
  // Set when the server quoted different totals and the shopper must confirm them.
  const [quoteNotice, setQuoteNotice] = useState<QuoteNotice | null>(null);
  // The unpaid order this exact checkout already has, when the shopper comes back to it.
  const [pendingOrderId, setPendingOrderId] = useState<string | null>(null);
  const busy = submitting || redirecting;
  // `redirecting` as the pageshow listener below sees it, between renders.
  const redirectingRef = useRef(redirecting);
  useEffect(() => { redirectingRef.current = redirecting; }, [redirecting]);
  // A page restored from the back/forward cache comes back with the state it
  // left with. One that left while following the payment link is still
  // `redirecting`, and one that left mid-submit still holds the lock; without
  // this, "Pay" would stay disabled until a reload.
  useEffect(() => {
    const onPageShow = (event: PageTransitionEvent) => {
      if (!event.persisted && !redirectingRef.current) return;
      submitLock.current = false;
      setSubmitting(false);
      setRedirecting(false);
    };
    window.addEventListener("pageshow", onPageShow);
    return () => window.removeEventListener("pageshow", onPageShow);
  }, []);
  // Persist the form as the shopper edits it.
  useEffect(() => { saveForm(form); }, [form]);

  // Methods shown: KNET + Visa/MasterCard always; wallets only on supported
  // devices. Built once on mount to avoid SSR/hydration mismatches.
  const [methods, setMethods] = useState<PaymentMethodItem[]>(BASE_METHODS);
  useEffect(() => {
    const list = [...BASE_METHODS];
    if (canUseApplePay()) {
      list.push({ key: "applePay", labelKey: "checkout.method.applePay", logo: applePayLogo });
    }
    if (canUseGooglePay()) {
      list.push({ key: "googlePay", labelKey: "checkout.method.googlePay", logo: googlePayLogo });
    }
    setMethods(list);
  }, []);

  useEffect(() => {
    if (!profile) return;
    // Saved/typed values always win; profile only fills fields left empty.
    setForm((f) => ({
      ...f,
      customerName: f.customerName || profile.fullName,
      customerEmail: f.customerEmail || user?.email || "",
      customerPhone: f.customerPhone || getKuwaitLocalPhone(profile.phone),
      country: f.country || profile.country,
      governorate: f.governorate || profile.governorate,
      area: f.area || profile.area,
      block: f.block || profile.block,
      street: f.street || profile.street,
      building: f.building || profile.building,
      addressLine: f.addressLine || profile.addressLine,
    }));
  }, [profile, user]);


  const set = <K extends keyof typeof form>(k: K, v: string) =>
    setForm((f) => ({ ...f, [k]: v }));

  const selectedCountry = useMemo(() => findCountry(form.country), [form.country]);
  const selectedGov = useMemo(
    () => findGovernorate(form.country, form.governorate),
    [form.country, form.governorate],
  );
  const govOptions = selectedCountry?.governorates ?? [];
  const areaOptions = selectedGov?.areas ?? [];
  const isKuwait = selectedCountry?.code === "KW";

  const onCountryChange = (val: string) =>
    setForm((f) => ({ ...f, country: val, governorate: "", area: "" }));
  const onGovChange = (val: string) =>
    setForm((f) => ({ ...f, governorate: val, area: "" }));

  // What is being ordered, trimmed the way the server trims it.
  const lineItems = useMemo(() => items.map((i) => ({ productId: i.productId, quantity: i.quantity })), [items]);
  const couponCode = applied?.coupon.code ?? null;
  const buildCustomer = useMemo(
    () =>
      (): CheckoutCustomer => ({
        name: form.customerName.trim(),
        email: form.customerEmail.trim(),
        phone: formatKuwaitPhone(form.customerPhone),
        country: form.country,
        governorate: form.governorate,
        // Keep `city` populated for backwards-compatible admin views.
        city: isKuwait ? form.area : form.governorate,
        area: form.area,
        block: form.block.trim(),
        street: form.street.trim(),
        building: form.building.trim(),
        addressLine: form.addressLine.trim(),
        notes: form.notes.trim(),
      }),
    [form, isKuwait],
  );

  // Session recovery: back on an unchanged checkout whose order is still
  // unpaid, say so. "Pay now" then continues that order instead of adding one.
  useEffect(() => {
    if (busy) return;
    const timer = setTimeout(() => {
      checkoutFingerprint({
        customerId: user?.id ?? null,
        items: lineItems,
        couponCode,
        customer: buildCustomer(),
        language: lang,
        subtotalFils,
        discountFils,
        totalFils,
      })
        .then((fingerprint) => setPendingOrderId(pendingOrderFor(fingerprint, user?.id ?? null)))
        .catch(() => setPendingOrderId(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [busy, lineItems, couponCode, lang, subtotalFils, discountFils, totalFils, user?.id, buildCustomer]);

  // Shopping closed entirely: the cart icon is hidden, so this page is only
  // reachable by a stale link or a bookmark. Send the visitor to the catalogue.
  if (!showCart) return <Navigate to="/curemed" replace />;

  if (setting.isPending) return <SiteLayout><div role="status" className="min-h-80 animate-pulse bg-muted" /></SiteLayout>;

  if (items.length === 0) {
    if (design !== "default") return <OrderLayout page="checkout" design={design} totalFils={totalFils} />;
    return (
      <SiteLayout>
        <section className="relative overflow-hidden py-24 md:py-32">
          <ColorfulHeroBg />
          <div className="container max-w-xl text-center">
            <Reveal>
              <div className="flex justify-center">
                <Icon3D icon={ShoppingBag} variant="violet" size="lg" />
              </div>
              <h1 className="mt-6 text-4xl md:text-5xl font-bold tracking-tight">
                <span className="bg-gradient-to-r from-sky-500 via-violet-500 to-pink-500 bg-clip-text text-transparent">
                  {t("cart.empty.title")}
                </span>
              </h1>
              <Button
                asChild
                size="lg"
                className="mt-8 rounded-full bg-gradient-to-r from-sky-500 via-violet-500 to-pink-500 text-white shadow-lg shadow-violet-500/30 hover:scale-105 transition-all"
              >
                <Link to="/curemed">
                  <Sparkles className="h-4 w-4 mr-2" />
                  {t("cart.empty.cta")}
                </Link>
              </Button>
            </Reveal>
          </div>
        </section>
      </SiteLayout>
    );
  }

  // Nothing is collected for a zero total: online payment is switched off and said so.
  const zeroTotal = totalFils <= 0;

  const reportOrderError = (code: string) => {
    switch (code) {
      case "ordering_disabled":
        toast.error(t("shop.hold.checkoutClosed"));
        break;
      case "product_unavailable":
        toast.error(t("checkout.error.productUnavailable"));
        break;
      case "checkout_total_not_positive":
        toast.error(t("checkout.error.zeroTotal"));
        break;
      case "checkout_key_conflict":
      case "checkout_superseded":
      case "checkout_key_expired":
        clearCheckoutSession();
        toast.error(t("checkout.error.sessionChanged"));
        break;
      default:
        toast.error(t("checkout.error.generic"));
    }
  };

  // The server quoted different totals and ordered nothing. Bring the cart to
  // the server's prices, drop a coupon the server no longer prices as this
  // copy of it, and wait for the shopper to confirm the new total before
  // ordering again.
  const applyQuoteChange = (result: CreateOrderResult) => {
    const reason = result.reason ?? "price_changed";
    const changed = syncUnitPrices(
      (result.items ?? []).map((i) => ({ productId: i.productId, priceFils: i.unitPriceFils })),
    );
    // The server no longer gives this coupon the discount it gives here:
    // it stopped being valid, or its terms were edited while applied. Kept,
    // every submit would quote the same disagreement again.
    const couponDropped = reason === "coupon_changed"
      || (applied !== null && couponDiscountFils(result.subtotalFils, applied.coupon) !== result.discountFils);
    if (couponDropped) updateCoupon(null);
    // Prices moved and the coupon went with them: say both, not just one.
    const notice: QuoteNotice = couponDropped && reason === "price_changed" ? "price_and_coupon_changed" : reason;
    setQuoteNotice(notice);
    setPendingOrderId(null);
    logOperation({
      category: "order", operation: "checkout_quote_changed", status: "info",
      metadata: {
        reason, notice, coupon_dropped: couponDropped, prices_synced: changed, total: result.totalFils / 1000,
      },
    });
    toast.error(t(QUOTE_NOTICE_KEY[notice]));
  };

  const reportPaymentError = (orderId: string, res: CreatePaymentResult) => {
    switch (res.error_code) {
      case "payment_gateway_unreachable":
        // Nothing was lost: the attempt is kept and the next click replays it.
        toast.error(t("checkout.payment.gatewayUnreachable"), {
          description: t("checkout.payment.gatewayUnreachableDesc"),
        });
        break;
      case "payment_creation_in_progress":
        toast.error(t("checkout.payment.inProgress"));
        break;
      case "payment_creation_unresolved":
        toast.error(t("checkout.payment.unresolved"));
        break;
      // The order's verification is under way; the confirmation page follows it.
      case "order_already_paid":
      case "verification_pending":
        navigate(`/order-confirmation/${orderId}`, { replace: true });
        break;
      case "order_cancelled":
        // A cancelled order can never be paid. Forget this checkout context so
        // the next submit places a fresh order with a new payment link.
        clearCheckoutSession();
        setPendingOrderId(null);
        toast.error(t("checkout.payment.orderCancelled"));
        break;
      case "checkout_superseded":
        toast.error(t("checkout.payment.superseded"));
        break;
      case "coupon_no_longer_valid":
        // The old order keeps its price. A fresh one needs a fresh confirmation.
        updateCoupon(null);
        clearCheckoutSession();
        setQuoteNotice("coupon_changed");
        setPendingOrderId(null);
        toast.error(t("checkout.payment.couponNoLongerValid"));
        break;
      case "ordering_disabled":
        toast.error(t("shop.hold.checkoutClosed"));
        break;
      default:
        toast.error(res.error || t("checkout.paymentFailed"));
    }
  };

  // Asks for the hosted payment page and follows its link.
  const startPayment = async (orderId: string, session: CheckoutSession) => {
    setRedirecting(true);
    saveGuestToken(orderId, session.guestToken);
    // Lets the callback page tell this cart from one changed after the redirect.
    savePendingCart({ orderId, items: lineItems });
    try {
      let res = await createMyFatoorahPayment(orderId, null, session.guestToken);
      // Another request holds this order's attempt. Its lease ends within a
      // minute, so a short bounded wait is enough; then the shopper retries.
      for (let retry = 0; !res.success && res.error_code === "payment_creation_in_progress"
        && retry < PAYMENT_RETRY_LIMIT; retry++) {
        await sleep(PAYMENT_RETRY_DELAY_MS);
        res = await createMyFatoorahPayment(orderId, null, session.guestToken);
      }
      if (res.success && res.payment_url) {
        window.location.href = res.payment_url;
        return;
      }
      reportPaymentError(orderId, res);
    } catch {
      toast.error(t("checkout.payment.gatewayUnreachable"), {
        description: t("checkout.payment.gatewayUnreachableDesc"),
      });
    }
    // Not reached while the browser follows the payment link.
    setRedirecting(false);
  };

  const placeOrder = async () => {
    const customer = buildCustomer();
    const customerId = user?.id ?? null;
    const fingerprint = await checkoutFingerprint({
      customerId,
      items: lineItems,
      couponCode,
      customer,
      language: lang,
      subtotalFils,
      discountFils,
      totalFils,
    });
    // Same request as before keeps its key, so its unpaid order is reused. The
    // session belongs to this shopper: another sign-in in this tab gets a new one.
    let session = resolveCheckoutSession(fingerprint, customerId);
    for (let attempt = 0; ; attempt += 1) {
      let result: CreateOrderResult;
      try {
        result = await createOrder.mutateAsync({
          checkoutKey: session.checkoutKey,
          customer,
          items: lineItems,
          couponCode,
          expectedQuote: { subtotalFils, discountFils, totalFils },
          // The server digests the token and stores only the digest.
          paymentSessionToken: session.guestToken,
          language: lang,
        });
      } catch (error) {
        const code = error instanceof CheckoutOrderError ? error.code : "checkout_unavailable";
        // The key was closed, expired, or issued to another request. That call
        // ordered nothing, so one retry with a fresh key is safe.
        if (STALE_KEY_CODES.has(code) && attempt === 0) {
          session = renewCheckoutSession(fingerprint, customerId);
          continue;
        }
        reportOrderError(code);
        return;
      }
      if (result.status === "quote_changed") {
        applyQuoteChange(result);
        return;
      }
      if (result.status === "previous_order_open") {
        if (!result.orderId) {
          reportOrderError("checkout_unavailable");
          return;
        }
        // This cart was already ordered. When it is paid the checkout context
        // is finished; a new cart later starts a fresh one.
        const paid = result.paymentStatus === "paid" || result.paymentStatus === "refunded"
          || result.paymentStatus === "partially_refunded";
        if (paid) {
          clearCheckoutSession();
          saveCoupon(null);
        }
        toast.info(t(paid ? "checkout.previousOrder.paid" : "checkout.previousOrder.pending"));
        navigate(`/order-confirmation/${result.orderId}`, { replace: true });
        return;
      }
      if (!result.orderId) {
        reportOrderError("checkout_unavailable");
        return;
      }
      session = rememberCheckoutOrder(session, result.orderId);
      await startPayment(result.orderId, session);
      return;
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // The lock is taken before the first await: a double click, or Enter while
    // a request is running, never starts a second order.
    if (submitLock.current) return;
    // The hold is enforced by the server on every call; this keeps the shopper
    // from filling in a form that will be refused.
    if (!canCheckout) {
      toast.error(t("shop.hold.checkoutClosed"));
      return;
    }
    if (!form.customerName.trim() || !form.customerEmail.trim() || !form.customerPhone.trim()) {
      toast.error(t("checkout.error.required"));
      return;
    }
    if (getKuwaitLocalPhone(form.customerPhone).length !== 8) {
      toast.error(t("checkout.error.required"));
      return;
    }
    if (!form.country || !form.governorate) {
      toast.error(t("checkout.error.country"));
      return;
    }
    if (isKuwait && !areaOptions.some((area) => area.en === form.area)) {
      toast.error(t("checkout.error.kuwaitArea"));
      return;
    }
    if (isKuwait && !form.building.trim()) {
      toast.error(t("checkout.error.kuwaitBuilding"));
      return;
    }
    if (!form.area || !form.block.trim() || !form.street.trim()) {
      toast.error(t("checkout.error.address"));
      return;
    }
    if (zeroTotal) {
      toast.error(t("checkout.error.zeroTotal"));
      return;
    }
    submitLock.current = true;
    setSubmitting(true);
    setQuoteNotice(null);
    logOperation({
      category: "order", operation: "checkout_started", status: "info",
      metadata: { items_count: items.length, subtotal: subtotalFils / 1000, method: "hosted" },
    });
    try {
      await placeOrder();
    } catch {
      toast.error(t("checkout.error.generic"));
    } finally {
      submitLock.current = false;
      setSubmitting(false);
    }
  };

  const contact = (
    <div className="grid sm:grid-cols-2 gap-4">
      <div className="sm:col-span-2">
        <Label htmlFor="checkout-fullName">{t("checkout.fullName")} *</Label>
        <Input
          id="checkout-fullName"
          value={form.customerName}
          disabled={busy}
          onChange={(e) => set("customerName", e.target.value)}
          required
          className="mt-1.5 h-11 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-sky-500"
        />
      </div>
      <div>
        <Label htmlFor="checkout-email">{t("checkout.email")} *</Label>
        <Input
          id="checkout-email"
          type="email"
          value={form.customerEmail}
          disabled={busy}
          onChange={(e) => set("customerEmail", e.target.value)}
          required
          className="mt-1.5 h-11 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-sky-500"
        />
      </div>
      <div>
        <Label htmlFor="checkout-phone">{t("checkout.phone")} *</Label>
        <div dir="ltr" className="mt-1.5 flex h-11 overflow-hidden rounded-xl border border-input bg-background/70 backdrop-blur focus-within:ring-2 focus-within:ring-sky-500 focus-within:ring-offset-2">
          <span className="flex items-center border-r border-border bg-muted/60 px-3 text-sm font-semibold text-muted-foreground">
            {KUWAIT_DIAL_CODE}
          </span>
          <Input
            id="checkout-phone"
            type="tel"
            inputMode="numeric"
            maxLength={8}
            pattern="[0-9]{8}"
            value={form.customerPhone}
            disabled={busy}
            onChange={(e) => set("customerPhone", getKuwaitLocalPhone(e.target.value))}
            required
            className="h-full rounded-none border-0 bg-transparent focus-visible:ring-0 focus-visible:ring-offset-0"
          />
        </div>
      </div>
    </div>
  );

  const address = (
    <div className="grid sm:grid-cols-2 gap-4">
      <div>
        <Label htmlFor="checkout-country">{t("checkout.country")} *</Label>
        <select
          id="checkout-country"
          value={form.country}
          disabled={busy}
          onChange={(e) => onCountryChange(e.target.value)}
          required
          className="mt-1.5 flex h-11 w-full rounded-xl border border-input bg-background/70 backdrop-blur px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
        >
          <option value="">{t("checkout.countrySelect")}</option>
          {COUNTRIES.map((c) => (
            <option key={c.code} value={c.en}>
              {lang === "ar" ? c.ar : c.en}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="checkout-governorate">{t("checkout.governorate")} *</Label>
        <select
          id="checkout-governorate"
          value={form.governorate}
          disabled={busy || !selectedCountry}
          onChange={(e) => onGovChange(e.target.value)}
          required
          className="mt-1.5 flex h-11 w-full rounded-xl border border-input bg-background/70 backdrop-blur px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-60"
        >
          <option value="">{t("checkout.governorateSelect")}</option>
          {govOptions.map((g) => (
            <option key={g.en} value={g.en}>
              {lang === "ar" ? g.ar : g.en}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="checkout-area">{t("checkout.area")} *</Label>
        <select
          id="checkout-area"
          value={form.area}
          disabled={busy || !selectedGov}
          onChange={(e) => set("area", e.target.value)}
          required
          className="mt-1.5 flex h-11 w-full rounded-xl border border-input bg-background/70 backdrop-blur px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:opacity-60"
        >
          <option value="">{t("checkout.areaSelect")}</option>
          {areaOptions.map((a) => (
            <option key={a.en} value={a.en}>
              {lang === "ar" ? a.ar : a.en}
            </option>
          ))}
        </select>
      </div>
      <div>
        <Label htmlFor="checkout-block">{t("checkout.block")} *</Label>
        <Input
          id="checkout-block"
          value={form.block}
          disabled={busy}
          onChange={(e) => set("block", e.target.value)}
          required
          className="mt-1.5 h-11 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-emerald-500"
        />
      </div>
      <div>
        <Label htmlFor="checkout-street">{t("checkout.street")} *</Label>
        <Input
          id="checkout-street"
          value={form.street}
          disabled={busy}
          onChange={(e) => set("street", e.target.value)}
          required
          className="mt-1.5 h-11 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-emerald-500"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="checkout-building">{t("checkout.building")}{isKuwait && " *"}</Label>
        <Input
          id="checkout-building"
          value={form.building}
          disabled={busy}
          onChange={(e) => set("building", e.target.value)}
          required={isKuwait}
          className="mt-1.5 h-11 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-emerald-500"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="checkout-addressLine">{t("checkout.addressLine")}</Label>
        <Input
          id="checkout-addressLine"
          value={form.addressLine}
          disabled={busy}
          onChange={(e) => set("addressLine", e.target.value)}
          placeholder={t("checkout.addressLinePh")}
          className="mt-1.5 h-11 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-emerald-500"
        />
      </div>
      <div className="sm:col-span-2">
        <Label htmlFor="checkout-notes">{t("checkout.notes")}</Label>
        <Textarea
          id="checkout-notes"
          rows={3}
          value={form.notes}
          disabled={busy}
          onChange={(e) => set("notes", e.target.value)}
          className="mt-1.5 rounded-xl bg-background/70 backdrop-blur focus-visible:ring-emerald-500"
        />
      </div>
    </div>
  );

  const payment = (
    <>
      <p className="text-xs text-muted-foreground mb-4 leading-relaxed">
        {t(methods.length > BASE_METHODS.length ? "checkout.payment.walletDesc" : "checkout.paymentDesc")}
      </p>
      <ul className="space-y-3" aria-label={t("checkout.payment")}>
        {methods.map((m) => (
          <MethodOption key={m.key} logo={m.logo} title={t(m.labelKey)} />
        ))}
      </ul>
    </>
  );

  const coupon = (
    <CouponInput
      subtotalFils={subtotalFils}
      discountFils={discountFils}
      applied={applied}
      onApply={updateCoupon}
      onRemove={() => updateCoupon(null)}
      disabled={busy}
    />
  );
  const noticeClass =
    "mt-4 rounded-lg border px-3 py-2.5 text-xs dark:bg-slate-950/40";
  const hold = !canCheckout && (
    <p className={cn(noticeClass, "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:text-amber-100")}>
      {holdNotice(mode, lang)}
    </p>
  );
  // A discount that covers the whole order leaves nothing to pay online.
  const zeroTotalNotice = zeroTotal && (
    <p role="alert" className={cn(noticeClass, "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:text-amber-100")}>
      {t("checkout.zeroTotal")}
    </p>
  );
  // Stays until the next submit: the totals on screen are not the ones confirmed before.
  const quoteNoticePanel = quoteNotice && !busy && (
    <p role="status" className={cn(noticeClass, "border-sky-300/70 bg-sky-50 text-sky-900 dark:border-sky-500/30 dark:text-sky-100")}>
      {t(QUOTE_NOTICE_KEY[quoteNotice])}
    </p>
  );
  const pendingOrderNotice = pendingOrderId && !busy && !quoteNotice && (
    <p className="mt-4 text-xs text-muted-foreground">{t("checkout.pendingOrder")}</p>
  );
  const payButton = (
    <Button
      type="submit"
      size="lg"
      disabled={!canCheckout || busy || zeroTotal}
      className={cn(
        "mt-6 w-full rounded-full font-semibold text-white",
        "bg-gradient-to-r from-sky-500 via-violet-500 to-pink-500",
        "shadow-lg shadow-violet-500/30 hover:shadow-violet-500/60",
        "transition-all duration-300 hover:scale-[1.02]",
      )}
    >
      {busy && (
        <Loader2 className="h-4 w-4 mr-2 animate-spin" />
      )}
      {!busy && <Sparkles className="h-4 w-4 mr-2" />}
      {redirecting
        ? t("checkout.redirecting")
        : busy
          ? t("checkout.creatingPayment")
          : quoteNotice
            ? t("checkout.confirmNewTotal")
            : t("checkout.payNow")}
    </Button>
  );

  if (design !== "default") {
    return (
      <OrderLayout page="checkout" design={design} totalFils={totalFils}>
        <CheckoutSteps
          key={design}
          design={design}
          contact={contact}
          address={address}
          payment={payment}
          onSubmit={submit}
          disabled={busy}
          summary={(ready) => (
            <OrderSummary totalFils={totalFils} discountFils={discountFils} coupon={coupon} disabled={busy}>
              {hold}
              {zeroTotalNotice}
              {quoteNoticePanel}
              {pendingOrderNotice}
              {ready && payButton}
            </OrderSummary>
          )}
        />
      </OrderLayout>
    );
  }

  return (
    <SiteLayout>
      {/* ===================== HERO ===================== */}
      <section className="relative overflow-hidden py-8 md:py-16">
        <ColorfulHeroBg />
        <div className="container">
          <Link
            to="/curemed"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-brand transition-colors animate-fade-in"
          >
            <ArrowLeft className="h-4 w-4 rtl:rotate-180" /> {t("checkout.continueShopping")}
          </Link>
          <h1 className="mt-3 text-3xl sm:text-4xl md:text-6xl font-bold tracking-tight animate-fade-in [animation-delay:120ms]">
            <span className="bg-gradient-to-r from-sky-500 via-violet-500 to-pink-500 bg-clip-text text-transparent">
              {t("checkout.title")}
            </span>
          </h1>
        </div>
      </section>

      {/* ===================== FORM + SUMMARY ===================== */}
      <section className="container pb-20 md:pb-24">
        <form onSubmit={submit} className="grid lg:grid-cols-3 gap-8">
          <div className="lg:col-span-2 space-y-7">
            {/* Contact */}
            <Reveal>
              <SectionCard
                icon={User}
                variant="sky"
                title={t("checkout.contact")}
              >
                {contact}
              </SectionCard>
            </Reveal>

            {/* Address */}
            <Reveal delay={100}>
              <SectionCard
                icon={MapPin}
                variant="emerald"
                title={t("checkout.address")}
              >
                {address}
              </SectionCard>
            </Reveal>
          </div>


          {/* Payment + Summary share one vertical column in the right rail */}
          <aside className="h-fit lg:sticky lg:top-28 space-y-7">
            {/* Payment */}
            <Reveal>
              <SectionCard
                icon={Wallet}
                variant="amber"
                title={t("checkout.payment")}
              >
                {payment}
              </SectionCard>
            </Reveal>

            {/* Summary */}
            <Reveal delay={150}>

              <GlowCard variant="violet" className="p-6 md:p-7">
                <div className="flex items-center gap-3 mb-5">
                  <Icon3D icon={ReceiptText} variant="violet" size="sm" />
                  <h2 className="font-bold text-lg">
                    <span className="bg-gradient-to-r from-violet-500 to-pink-500 bg-clip-text text-transparent">
                      {t("cart.summary")}
                    </span>
                  </h2>
                </div>

                <ul className="divide-y divide-border/60 mb-4 max-h-80 overflow-y-auto pr-1 -mr-1">
                  {items.map((i) => (
                    <li key={i.productId} className="flex gap-3 py-3 text-sm">
                      <img
                        src={i.image}
                        alt=""
                        width={112}
                        height={112}
                        className="h-14 w-14 rounded-xl object-cover bg-brand-soft ring-1 ring-border/60 shrink-0"
                        loading="lazy"
                      />
                      <div className="flex-1 min-w-0 flex flex-col justify-between">
                        <p className="line-clamp-2 font-medium leading-snug">
                          {lang === "ar" && i.nameAr ? i.nameAr : i.name}
                        </p>
                        <div className="flex items-center gap-2 mt-1.5">
                          <div className="inline-flex items-center rounded-full border border-border/70 bg-background/70 backdrop-blur overflow-hidden">
                            <button
                              type="button"
                              disabled={busy || i.quantity <= 1}
                              onClick={() => setQuantity(i.productId, i.quantity - 1)}
                              aria-label={t("cart.decrease")}
                              className="h-7 w-7 grid place-items-center hover:bg-gradient-to-br hover:from-sky-500/20 hover:to-violet-500/20 transition-colors"
                            >
                              <Minus className="h-3.5 w-3.5" />
                            </button>
                            <span className="px-2 min-w-[1.75rem] text-center text-xs font-bold tabular-nums">
                              {i.quantity}
                            </span>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setQuantity(i.productId, i.quantity + 1)}
                              aria-label={t("cart.increase")}
                              className="h-7 w-7 grid place-items-center hover:bg-gradient-to-br hover:from-sky-500/20 hover:to-violet-500/20 transition-colors"
                            >
                              <Plus className="h-3.5 w-3.5" />
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => remove(i.productId)}
                            aria-label={t("cart.remove")}
                            className="h-7 w-7 grid place-items-center rounded-full border border-rose-500/30 text-rose-500 hover:bg-rose-500 hover:text-white transition-colors"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                      <p className="font-semibold whitespace-nowrap self-start">
                        {formatKwd(toFils(i.price) * i.quantity, lang)}
                      </p>
                    </li>
                  ))}
                </ul>

                {items.length > 0 && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={clear}
                    className="text-xs font-medium text-muted-foreground hover:text-rose-500 transition-colors mb-3"
                  >
                    {t("cart.clear")}
                  </button>
                )}

                <div className="mb-4">
                  {coupon}
                </div>

                <div className="space-y-3 text-sm border-t border-border/60 pt-4">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">{t("cart.subtotal")}</span>
                    <span className="font-semibold">{formatKwd(subtotalFils, lang)}</span>
                  </div>
                  {applied && (
                    <div className="flex justify-between items-center rounded-xl bg-gradient-to-r from-emerald-500/10 to-cyan-500/10 px-3 py-2 border border-emerald-500/20">
                      <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-600 dark:text-emerald-400">
                        <Tag className="h-3.5 w-3.5" />
                        {applied.coupon.code}
                      </span>
                      <span className="font-bold text-emerald-600 dark:text-emerald-400">
                        −{formatKwd(discountFils, lang)}
                      </span>
                    </div>
                  )}
                  <div className="flex justify-between items-baseline pt-2">
                    <span className="font-semibold text-base">{t("cart.total")}</span>
                    <span className="font-extrabold text-2xl bg-gradient-to-r from-sky-500 via-violet-500 to-pink-500 bg-clip-text text-transparent">
                      {formatKwd(totalFils, lang)}
                    </span>
                  </div>
                </div>

                {hold}
                {zeroTotalNotice}
                {quoteNoticePanel}
                {pendingOrderNotice}
                {payButton}
              </GlowCard>
            </Reveal>
          </aside>
        </form>
      </section>
    </SiteLayout>
  );
}

function SectionCard({
  icon,
  variant,
  title,
  children,
}: {
  icon: LucideIcon;
  variant: GradientKey;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <GlowCard variant={variant} className="p-6 md:p-7">
      <div className="flex items-center gap-3 mb-5">
        <Icon3D icon={icon} variant={variant} size="sm" />
        <h2 className="font-bold text-lg md:text-xl">{title}</h2>
      </div>
      {children}
    </GlowCard>
  );
}

// Informational: the method itself is chosen on MyFatoorah's hosted page.
function MethodOption({ logo, title }: { logo: string; title: string }) {
  return (
    <li className="flex w-full items-center gap-4 rounded-2xl border-2 border-border bg-card/60 px-4 py-3.5">
      <span className="flex h-10 w-14 shrink-0 items-center justify-center rounded-lg bg-white p-1 ring-1 ring-border/60">
        <img src={logo} alt="" className="max-h-full max-w-full object-contain" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-bold">{title}</span>
      </span>
    </li>
  );
}
