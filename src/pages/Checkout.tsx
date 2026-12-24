import { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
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
  usePriceVisibility,
  useCheckoutConfirmation,
  fetchCheckoutConfirmation,
  type CheckoutConfirmation,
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
  discardShippingExpectation,
  loadCheckoutSession,
  pendingOrderFor,
  rememberCheckoutOrder,
  rememberShippingExpectation,
  reconstructLostResponseFingerprint,
  reconstructV1LostResponseFingerprint,
  renewCheckoutSession,
  resolveCheckoutSession,
  resumableOrderFor,
  retireCheckoutSession,
  savePendingCart,
  type CheckoutCustomer,
  type CheckoutSession,
  type ShippingExpectation,
} from "@/lib/checkoutSession";
import { canUseApplePay, canUseGooglePay } from "@/lib/deviceWallets";
import { useShippingOffer, type ShippingOfferState } from "@/lib/useShippingOffer";
import {
  NEXT_DAY_FEE_FILS,
  SAME_DAY_FEE_FILS,
  computeShippingQuote,
  resolveShippingDestination,
  shippingEligibility,
  type DeliverySpeed,
} from "@/lib/shippingQuote";
import {
  DEFAULT_SHIPPING_POLICY,
  canonicalizeShippingPolicy,
  type ShippingPolicy,
} from "@/lib/shippingPolicy";
import { ShippingOffer } from "@/components/site/ShippingOffer";
import { ShippingChoices } from "@/components/site/ShippingChoices";
import { BRAND_LIST } from "@/lib/brands";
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
/**
 * Payment states that may still be paid for the same frozen order. A terminal
 * state, a cancelled order, or a missing order can never be continued.
 */
const RETRYABLE_PAYMENT_STATUSES = new Set([
  "pending_payment",
  "payment_failed",
  "payment_cancelled",
  "payment_expired",
]);

/**
 * The money a resumable order must carry: a currency, complete integer fils
 * amounts that add up, and a fee that agrees with the speed — a legacy order
 * with no speed never carries a fee. A confirmation that misses any of this
 * is not a payable order, and a zero total can never be paid, so the panel
 * and the resume action stay closed.
 */
function isValidResumableMoney(order: CheckoutConfirmation): boolean {
  if (typeof order.currency !== "string" || order.currency.length === 0) return false;
  if (!Number.isInteger(order.subtotalFils) || order.subtotalFils < 0) return false;
  if (!Number.isInteger(order.discountFils) || order.discountFils < 0 || order.discountFils > order.subtotalFils) {
    return false;
  }
  if (!Number.isInteger(order.deliveryFeeFils) || order.deliveryFeeFils < 0) return false;
  if (!Number.isInteger(order.totalFils) || order.totalFils <= 0) return false;
  if (order.subtotalFils - order.discountFils + order.deliveryFeeFils !== order.totalFils) return false;
  if (order.deliverySpeed === null) return order.deliveryFeeFils === 0;
  return order.deliverySpeed === "next_day" || order.deliverySpeed === "same_day";
}
/**
 * The server refused the delivery offer: the closing time passed, Same Day is
 * not on offer, or the policy changed. The refused offer is dropped and the
 * shopper confirms a new one.
 */
const SHIPPING_REFUSAL_CODES = new Set([
  "same_day_cutoff_passed",
  "same_day_unavailable",
  "checkout_upgrade_required",
  "invalid_shipping_destination",
  "invalid_shipping_quote",
  "invalid_shipping_policy",
]);
/** The brands a cart line may carry. Any other brand has no known price. */
const KNOWN_BRANDS = new Set<string>(BRAND_LIST.map((brand) => brand.key));

/**
 * The cache key of the delivery offer. It is spelled here, not imported from
 * `useShippingOffer`, so this surface only depends on the hook itself.
 */
const SHIPPING_OFFER_CACHE_KEY = ["shipping-offer"] as const;

/** The server offer as this surface anchors it: policy, instant, receipt tick. */
interface OfferSnapshot {
  policy: ShippingPolicy;
  serverTime: string;
  serverMs: number;
  receivedPerfMs: number;
}

/**
 * Compares two server instants by their full precision without importing the
 * hook module — tests mock that module. Returns null when either instant
 * cannot be parsed. Equal milliseconds are broken by fractional digits.
 */
function compareServerInstants(a: string, b: string): number | null {
  const aMs = Date.parse(a);
  const bMs = Date.parse(b);
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return null;
  if (aMs !== bMs) return aMs < bMs ? -1 : 1;
  const fraction = (value: string): string => {
    const match = /\.(\d+)(?:Z|[+-]\d{2}:?\d{2})$/.exec(value);
    return match ? match[1] : "";
  };
  const fa = fraction(a);
  const fb = fraction(b);
  const len = Math.max(fa.length, fb.length);
  const pa = fa.padEnd(len, "0");
  const pb = fb.padEnd(len, "0");
  if (pa === pb) return 0;
  return pa < pb ? -1 : 1;
}

/** A stored request whose answer never arrived, matched to what is on screen. */
interface LostResponseMatch {
  session: CheckoutSession;
  /** The stored delivery offer, or null for a request sent before the offer existed. */
  expectation: ShippingExpectation | null;
}

/**
 * Whether a stored session could still recover a lost answer: no order id
 * yet, and the same shopper. Read synchronously so the pay action stays
 * enabled from the first paint while a matching request may exist; the
 * fingerprint comparison itself runs in `findLostResponseSession`.
 */
function peekRecoverableSession(customerId: string | null): boolean {
  const stored = loadCheckoutSession();
  return !!stored && !stored.orderId && stored.customerId === customerId;
}

const noticeClass =
  "mt-4 rounded-lg border px-3 py-2.5 text-xs dark:bg-slate-950/40";

/**
 * The server offer, when this surface can read it.
 *
 * The read lives in db.ts. A storefront surface that does not expose it (a
 * preview, a partially built bundle) has no server clock and no offer: the
 * checkout keeps its legacy free-delivery path and claims nothing. The read
 * fails before it registers any hook, so the hook order never changes.
 */
function useShippingOfferSafely(): ShippingOfferState | null {
  try {
    return useShippingOffer();
  } catch {
    return null;
  }
}

/**
 * The cache handle, when this surface has one. A surface without a query
 * provider (a preview, a partially built bundle) skips the cache write and
 * keeps its local snapshot instead.
 */
function useQueryClientSafely(): QueryClient | null {
  try {
    return useQueryClient();
  } catch {
    return null;
  }
}

/** Waits for another request's lease on the same order to end. */
const PAYMENT_RETRY_DELAY_MS = 2_000;
const PAYMENT_RETRY_LIMIT = 2;
/** What the shopper must confirm after the server quoted different totals. */
type QuoteNotice = "price_changed" | "coupon_changed" | "shipping_changed" | "price_and_coupon_changed";
const QUOTE_NOTICE_KEY: Record<QuoteNotice, string> = {
  price_changed: "checkout.quote.priceChanged",
  coupon_changed: "checkout.quote.couponChanged",
  // The delivery offer moved on its own: the coupon still stands.
  shipping_changed: "shipping.choices.changed",
  price_and_coupon_changed: "checkout.quote.priceAndCouponChanged",
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export default function Checkout() {
  const { items, subtotalFils, clear, setQuantity, remove, syncUnitPrices } = useCart();
  const { t, lang } = useI18n();
  const navigate = useNavigate();
  const gates = useEcommerceGates();
  const { showCart, canCheckout, mode } = gates;
  // The gate read reports its own readiness. A pending or failed read is not
  // an open shop: nothing is submitted and nothing is resumed from it.
  const gateRead = gates as typeof gates & { isPending?: boolean; isError?: boolean };
  const gatesPending = gateRead.isPending === true || gateRead.isLoading === true;
  const gatesFailed = gateRead.isError === true || gateRead.error != null;
  const setting = useSiteSetting<unknown>(PAGE_STYLE_KEYS.checkout, "default");
  const design = pageStyle(setting.data);
  // The product net after the coupon. Only this amount counts toward the
  // free-delivery minimum; the delivery fee is added on top of it.
  const { applied, discountFils, totalFils: productNetFils, updateCoupon } = useCartCoupon(subtotalFils);
  const createOrder = useCreateOrder();
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);
  const customerId = user?.id ?? null;
  // The cache handle for the offer: a snapshot the server pushes with a quote
  // change is written straight into it, so every surface reads the same offer.
  const queryClient = useQueryClientSafely();
  // The server offer this surface anchors between the quote change and the
  // next offer read, and the flag for a read the shopper is waiting on.
  const [serverOfferOverride, setServerOfferOverride] = useState<OfferSnapshot | null>(null);
  // What the override replaced: the server time and policy of the offer read
  // as it stood when the snapshot was taken. The moment a read lands with a
  // different one, the snapshot stands down — a newer read always wins.
  const [overrideBase, setOverrideBase] = useState<{ serverTime: string | null; policyKey: string | null } | null>(null);
  const [awaitingOfferRefresh, setAwaitingOfferRefresh] = useState(false);
  // True while a stored request may still be a lost answer: set synchronously
  // from the stored session, then refined by the fingerprint comparison.
  const [recoverableMatch, setRecoverableMatch] = useState(() => peekRecoverableSession(user?.id ?? null));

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

  // ---------------------------------------------------------------------
  // Delivery
  // ---------------------------------------------------------------------
  // The offer comes from the server, with the server's clock: a device that
  // is an hour out must not decide whether Same Day is still open.
  const offer = useShippingOfferSafely();
  // The offer the shopper is looking at. A snapshot the server pushed with a
  // quote change stands in until the next read lands; a failed or pending
  // read fails closed, even over an older snapshot.
  const effectivePolicy = useMemo((): ShippingPolicy | null => {
    if (!offer || offer.isError === true || offer.isPending === true) return null;
    return serverOfferOverride?.policy ?? offer.policy ?? null;
  }, [offer, serverOfferOverride]);
  // The corrected server clock, or the device clock on a surface that cannot
  // read the offer at all. An override anchors its own monotonic clock.
  const [deviceNow] = useState(() => new Date());
  const now = useMemo(() => {
    if (serverOfferOverride) {
      return new Date(serverOfferOverride.serverMs
        + Math.max(0, performance.now() - serverOfferOverride.receivedPerfMs));
    }
    return offer?.now ?? deviceNow;
  }, [serverOfferOverride, offer, deviceNow]);
  // The instant `offer.now` stood at, with the monotonic reading taken at the
  // same moment, so the submit-time re-check derives the live instant from
  // the anchor instead of reusing a value that was rendered seconds ago.
  const offerNowMs = offer?.now.getTime();
  const offerNowRef = useRef<{ ms: number; perfMs: number } | null>(null);
  useEffect(() => {
    if (offerNowMs === undefined) {
      offerNowRef.current = null;
      return;
    }
    offerNowRef.current = { ms: offerNowMs, perfMs: performance.now() };
  }, [offerNowMs, offer?.serverTime]);
  // The price-visibility row, read through the storefront hook. A `true`
  // flag — `global` or a brand's — hides that price; a read that has not
  // settled, or that failed, hides prices until it does.
  const visibilityQuery = usePriceVisibility();
  const visibilityPending = visibilityQuery.isPending === true;
  const visibilityFailed = visibilityQuery.isError === true || visibilityQuery.error != null;
  // The confirmed speed. It only ever moves back to Next Day on its own.
  const [speed, setSpeed] = useState<DeliverySpeed>("next_day");
  // Set when the server refused the offer the shopper was looking at.
  const [shippingNotice, setShippingNotice] = useState<string | null>(null);
  // The canonical destination, when the address the shopper typed is a real
  // one: Kuwait sends the area as the city, the other countries the governorate.
  const destination = useMemo(() => {
    if (!form.country || !form.governorate || !form.area) return null;
    const city = isKuwait ? form.area : form.governorate;
    const resolved = resolveShippingDestination(form.country, form.governorate, city, form.area);
    return resolved.ok ? resolved : null;
  }, [form.country, form.governorate, form.area, isKuwait]);
  // Why Same Day is on offer or not, in one fixed order.
  const eligibility = useMemo(
    () => shippingEligibility(
      effectivePolicy ?? DEFAULT_SHIPPING_POLICY,
      destination?.country ?? "",
      destination?.far ?? false,
      now,
    ),
    [effectivePolicy, destination, now],
  );
  // When Same Day closes while `same_day` is still the chosen speed — or the
  // window reopens the next day — the choice never moves back on its own: it
  // stays pinned on Next Day until the shopper picks again.
  useEffect(() => {
    if (effectivePolicy != null && speed === "same_day" && !eligibility.eligible) {
      setSpeed("next_day");
    }
  }, [effectivePolicy, speed, eligibility.eligible]);
  // The offer for this basket. The speed falls back to Next Day whenever Same
  // Day cannot run, and the fee follows it.
  const quote = useMemo(
    () => effectivePolicy
      ? computeShippingQuote(
        effectivePolicy,
        productNetFils,
        destination?.country ?? "",
        destination?.far ?? false,
        speed,
        now,
      )
      : null,
    [effectivePolicy, productNetFils, destination, speed, now],
  );
  const deliveryFeeFils = quote?.feeFils ?? 0;
  // What the shopper pays: the products after the coupon, plus delivery.
  const payableTotalFils = productNetFils + deliveryFeeFils;
  // The delivery offer the shopper confirms. It travels with the request.
  // It is built from the confirmed fields, not from the whole quote, so the
  // corrected clock ticking by does not change the request.
  const confirmedSpeed = quote?.speed;
  const confirmedFeeFils = quote?.feeFils;
  const shippingExpectation = useMemo((): ShippingExpectation | null => {
    if (!effectivePolicy || !confirmedSpeed || confirmedFeeFils === undefined || !destination) return null;
    try {
      return {
        speed: confirmedSpeed,
        feeFils: confirmedFeeFils,
        policy: canonicalizeShippingPolicy(effectivePolicy),
        area: destination.area,
      };
    } catch {
      return null;
    }
  }, [effectivePolicy, confirmedSpeed, confirmedFeeFils, destination]);
  // Prices must be allowed for every line before a price-derived offer shows,
  // before the totals are shown and before the order is placed.
  // Polarity matches AdminFlags.tsx and ProductCard.tsx (see
  // storefrontCatalog.test.tsx): `global: true` and `brands[brand]: true`
  // each mean that price is hidden, so prices are shown only when `global`
  // is `false` and every line's brand flag is `false` too.
  const pricesVisible = useMemo(() => {
    if (visibilityPending || visibilityFailed || !visibilityQuery.data) return false;
    const visibility = visibilityQuery.data;
    if (visibility.global !== false) return false;
    return items.every((item) => KNOWN_BRANDS.has(item.brand) && visibility.brands[item.brand] === false);
  }, [visibilityPending, visibilityFailed, visibilityQuery.data, items]);
  const thresholdFils = effectivePolicy?.mode === "free_above_threshold"
    ? Math.round(effectivePolicy.freeThresholdKwd * 1000)
    : 0;
  const readFailed = gatesFailed || visibilityFailed;
  const offerVisible =
    !gatesPending && !readFailed && !gates.isOnHold && thresholdFils > 0 && pricesVisible;
  // A new order needs a live offer on the screen: a read in flight, a failed
  // read, or a read that was ordered after a quote change blocks it.
  const offerReady =
    effectivePolicy !== null
    && offer?.isPending !== true
    && offer?.isError !== true
    && offer?.isFetching !== true
    && !awaitingOfferRefresh;
  // The frozen order this shopper can come back to, whatever they changed in
  // the cart since. It is checked again on the server before anything is paid.
  const [resumableOrderId, setResumableOrderId] = useState<string | null>(null);
  const [guestToken, setGuestToken] = useState<string | null>(null);
  useEffect(() => {
    const stored = loadCheckoutSession();
    setGuestToken(stored?.guestToken ?? null);
    setResumableOrderId(resumableOrderFor(user?.id ?? null));
  }, [user?.id]);
  const confirmation = useCheckoutConfirmation(resumableOrderId ?? undefined, guestToken);
  const resumableOrder = useMemo(() => {
    const read = confirmation.data;
    if (!read || !resumableOrderId || read.orderId !== resumableOrderId) return null;
    if (read.orderStatus === "cancelled") return null;
    if (read.paymentMethod !== "online") return null;
    if (!RETRYABLE_PAYMENT_STATUSES.has(read.paymentStatus)) return null;
    // A malformed or zero-total confirmation is no resumable order: it never
    // renders, so no "KD 0.000" and no enabled resume button can appear.
    if (!isValidResumableMoney(read)) return null;
    return read;
  }, [confirmation.data, resumableOrderId]);
  // Whether the frozen order's own lines may be shown and its amount paid:
  // every line needs a known brand whose price the visibility row allows, a
  // real product id and a positive whole quantity. The check runs against
  // the frozen order's items alone — never against the cart as it stands
  // now — so an edited cart can neither reveal nor pay for an order whose
  // own lines are hidden, and a visible frozen order stays resumable even
  // when the cart picked up a hidden brand since.
  const resumableOrderEligible = useMemo(() => {
    const visibility = visibilityQuery.data;
    if (!resumableOrder || visibilityPending || visibilityFailed || !visibility) return false;
    if (visibility.global !== false) return false;
    if (!Array.isArray(resumableOrder.items) || resumableOrder.items.length === 0) return false;
    return resumableOrder.items.every((item) =>
      typeof item.productId === "string" && item.productId.length > 0
      && Number.isInteger(item.quantity) && item.quantity > 0
      && typeof item.brand === "string" && item.brand.length > 0
      && KNOWN_BRANDS.has(item.brand)
      && visibility.brands[item.brand] === false
    );
  }, [resumableOrder, visibilityPending, visibilityFailed, visibilityQuery.data]);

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
        totalFils: payableTotalFils,
        shippingExpectation: shippingExpectation ?? undefined,
      })
        .then((fingerprint) => setPendingOrderId(pendingOrderFor(fingerprint, user?.id ?? null)))
        .catch(() => setPendingOrderId(null));
    }, 300);
    return () => clearTimeout(timer);
  }, [busy, lineItems, couponCode, lang, subtotalFils, discountFils, payableTotalFils, shippingExpectation, user?.id, buildCustomer]);

  // A stored, orderless session that still describes what is on screen is a
  // lost answer: the request left, but its confirmation never came back. A v1
  // session stored before the delivery offer existed is matched with the v1
  // digest, so a tab kept open across the upgrade is recognized as what it
  // was sent as. Nothing else in the session is read here.
  const findLostResponseSession = useCallback(
    async (): Promise<LostResponseMatch | null> => {
      const stored = loadCheckoutSession();
      if (!stored || stored.orderId || stored.customerId !== customerId) return null;
      const baseInput = {
        customerId,
        items: lineItems,
        couponCode,
        customer: buildCustomer(),
        language: lang,
        subtotalFils,
        discountFils,
        totalFils: payableTotalFils,
      };
      try {
        if (stored.shippingExpectation) {
          const candidate = await reconstructLostResponseFingerprint(baseInput, stored.shippingExpectation);
          return candidate === stored.fingerprint
            ? { session: stored, expectation: stored.shippingExpectation }
            : null;
        }
        const v1Candidate = await reconstructV1LostResponseFingerprint(baseInput);
        return v1Candidate === stored.fingerprint
          ? { session: stored, expectation: null }
          : null;
      } catch {
        return null;
      }
    },
    [customerId, lineItems, couponCode, buildCustomer, lang, subtotalFils, discountFils, payableTotalFils],
  );

  // Refine the synchronous peek with the real fingerprint match, so the pay
  // action keeps its lost-answer escape only while the stored request still
  // describes what is on screen.
  useEffect(() => {
    if (busy) return;
    let cancelled = false;
    findLostResponseSession()
      .then((match) => {
        if (!cancelled) setRecoverableMatch(match !== null);
      })
      .catch(() => {
        if (!cancelled) setRecoverableMatch(false);
      });
    return () => {
      cancelled = true;
    };
  }, [busy, findLostResponseSession]);

  // Once the offer read the shopper was waiting for lands, the snapshot stands
  // down: the fresh read takes over. A failed read keeps everything closed.
  useEffect(() => {
    if (!awaitingOfferRefresh) return;
    if (!offer || offer.isError === true || offer.isFetching === true || offer.isPending === true) return;
    setAwaitingOfferRefresh(false);
    setServerOfferOverride(null);
    setOverrideBase(null);
  }, [awaitingOfferRefresh, offer]);

  // The quote-change snapshot is a stand-in, never a survivor: the first read
  // that is strictly newer than it — or that lands at the same instant with a
  // different policy — replaces it outright, without waiting for any flag. A
  // read that is older than the snapshot can never clear it: a slow in-flight
  // answer must not talk a newer snapshot down. A failed read closes the
  // offer entirely.
  useEffect(() => {
    if (!serverOfferOverride || !overrideBase) return;
    if (offer?.isError === true) {
      setServerOfferOverride(null);
      setOverrideBase(null);
      return;
    }
    const currentServerTime = offer?.serverTime ?? null;
    const currentPolicyKey = offer?.policy ? JSON.stringify(offer.policy) : null;
    const cmp = currentServerTime
      ? compareServerInstants(currentServerTime, serverOfferOverride.serverTime)
      : null;
    const isNewerThanOverride = cmp !== null && cmp > 0;
    const isSameInstantDifferentPolicy = cmp === 0
      && currentServerTime !== overrideBase.serverTime
      && currentPolicyKey !== overrideBase.policyKey;
    if (isNewerThanOverride || isSameInstantDifferentPolicy) {
      setServerOfferOverride(null);
      setOverrideBase(null);
    }
  }, [serverOfferOverride, overrideBase, offer]);

  // Nothing is collected for a zero total: online payment is switched off and said so.
  // A full discount with free delivery leaves nothing to pay; the same
  // discount with paid delivery still has the delivery fee to pay.
  const zeroTotal = payableTotalFils <= 0;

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
      case "same_day_cutoff_passed":
      case "same_day_unavailable":
      case "checkout_upgrade_required":
        toast.error(t("shipping.choices.changed"));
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
    // every submit would quote the same disagreement again. A coupon the
    // server marked invalid is dropped outright.
    const couponDropped = result.couponInvalid === true
      || reason === "coupon_changed"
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
    // The answer carries the policy it quoted when it can: anchor it here and
    // put it in the offer cache, so the shopper reads the replacement without
    // a round trip. The cache carries the offer in its anchored shape —
    // `shippingPolicy`, not this surface's `policy` — so the offer hook reads
    // it back as a real offer and every surface sees the same one. The
    // snapshot stands only until a read lands with a different server time
    // or policy, which the base below watches for.
    if (result.shippingPolicy && result.serverTime && Number.isFinite(Date.parse(result.serverTime))) {
      const snapshot: OfferSnapshot = {
        policy: result.shippingPolicy,
        serverTime: result.serverTime,
        serverMs: Date.parse(result.serverTime),
        receivedPerfMs: performance.now(),
      };
      // The snapshot takes over only when it is not older than the offer on
      // the screen: a cached read that already carries a newer instant is
      // never regressed by the quote change.
      const cmpOffer = offer?.serverTime
        ? compareServerInstants(result.serverTime, offer.serverTime)
        : null;
      if (cmpOffer === null || cmpOffer >= 0) {
        setServerOfferOverride(snapshot);
        setOverrideBase({
          serverTime: offer?.serverTime ?? null,
          policyKey: offer?.policy ? JSON.stringify(offer.policy) : null,
        });
      }
      // The cache write cancels the reads still in flight and is monotonic in
      // server time: an older answer that lands after this write is dropped
      // by the updater, so the cached offer only moves forward.
      const cachedRaw = queryClient?.getQueryData(SHIPPING_OFFER_CACHE_KEY);
      const cachedTime =
        typeof cachedRaw === "object" && cachedRaw !== null
        && typeof (cachedRaw as { serverTime?: unknown }).serverTime === "string"
          ? (cachedRaw as { serverTime: string }).serverTime
          : null;
      const cachedCmp = cachedTime ? compareServerInstants(result.serverTime, cachedTime) : null;
      if (cachedCmp === null || cachedCmp >= 0) {
        void queryClient?.cancelQueries?.({ queryKey: SHIPPING_OFFER_CACHE_KEY });
        queryClient?.setQueryData(SHIPPING_OFFER_CACHE_KEY, (prev: unknown) => {
          const prevTime =
            typeof prev === "object" && prev !== null && typeof (prev as { serverTime?: unknown }).serverTime === "string"
              ? (prev as { serverTime: string }).serverTime
              : null;
          if (prevTime) {
            const cmp = compareServerInstants(result.serverTime, prevTime);
            if (cmp !== null && cmp < 0) return prev;
          }
          return {
            shippingPolicy: result.shippingPolicy,
            serverTime: result.serverTime,
            serverMs: snapshot.serverMs,
            receivedPerfMs: snapshot.receivedPerfMs,
          };
        });
      }
      setAwaitingOfferRefresh(false);
      if (result.deliverySpeed === "next_day") setSpeed("next_day");
    } else {
      setAwaitingOfferRefresh(true);
      offer?.refetch();
    }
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

  // Continues a frozen order: the same order, the same amount, the same
  // items. The status is checked again on the server before anything is paid,
  // and the basket that goes with it is the confirmed one, never the live
  // cart. The amounts shown on the panel are the authority: a fresh read that
  // disagrees with any of them refuses the resume instead of paying a total
  // the shopper never saw.
  const resumePayment = async (displayed: CheckoutConfirmation) => {
    const orderId = displayed.orderId;
    // A gate that cannot be read, or prices that may not be shown, is not an
    // open shop: the frozen order keeps waiting.
    if (gatesPending || gatesFailed || !canCheckout
      || visibilityPending || visibilityFailed || visibilityQuery.data?.global !== false) {
      toast.error(t("shipping.checkout.resumeFailed"));
      return;
    }
    if (!guestToken) {
      toast.error(t("shipping.checkout.resumeFailed"));
      return;
    }
    let read: CheckoutConfirmation | null = null;
    try {
      read = await fetchCheckoutConfirmation(orderId, guestToken);
    } catch {
      read = null;
    }
    if (!read || read.orderId !== orderId || read.orderStatus === "cancelled"
      || read.paymentMethod !== "online" || !RETRYABLE_PAYMENT_STATUSES.has(read.paymentStatus)
      || !isValidResumableMoney(read)) {
      setResumableOrderId(null);
      toast.error(t("shipping.checkout.resumeFailed"));
      return;
    }
    // The frozen facts stand: the fresh read must carry exactly the amounts,
    // speed, destination class and currency the panel showed, or nothing is
    // paid and the frozen order is stood down.
    const unchanged = read.totalFils === displayed.totalFils
      && read.subtotalFils === displayed.subtotalFils
      && read.discountFils === displayed.discountFils
      && read.deliveryFeeFils === displayed.deliveryFeeFils
      && read.deliverySpeed === displayed.deliverySpeed
      && read.shippingFar === displayed.shippingFar
      && read.currency === displayed.currency;
    if (!unchanged) {
      setResumableOrderId(null);
      toast.error(t("shipping.checkout.resumeFailed"));
      return;
    }
    // The paid basket is the confirmed one: an edited cart must never be
    // attached to an order that was already made, and every line of that
    // order must be a real one — a known brand whose price the visibility row
    // allows, a real product id and a positive whole quantity. One bad or
    // hidden line refuses the resume outright.
    const visibility = visibilityQuery.data;
    const itemsValid = Array.isArray(read.items) && read.items.length > 0
      && read.items.every((item) =>
        typeof item.productId === "string" && item.productId.length > 0
        && Number.isInteger(item.quantity) && item.quantity > 0
        && typeof item.brand === "string" && item.brand.length > 0
        && KNOWN_BRANDS.has(item.brand)
        && visibility?.brands[item.brand] === false
      );
    if (!itemsValid) {
      setResumableOrderId(null);
      toast.error(t("shipping.checkout.resumeFailed"));
      return;
    }
    const confirmedItems = read.items
      .map((item) => ({ productId: item.productId as string, quantity: item.quantity }));
    setRedirecting(true);
    saveGuestToken(orderId, guestToken);
    savePendingCart({ orderId, items: confirmedItems });
    try {
      const res = await createMyFatoorahPayment(orderId, null, guestToken);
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
    setRedirecting(false);
  };

  // The frozen order keeps its own action: it is never tied to the live cart,
  // the current offer or the payable total, only to the gates and to the
  // visibility of the frozen order's own lines.
  const resumeDisabled =
    busy || !canCheckout || gatesPending || gatesFailed || visibilityPending || visibilityFailed
    || visibilityQuery.data?.global !== false
    || !resumableOrderEligible;

  // An order this shopper already started, shown apart from "Pay now" with
  // everything it froze: its number, its speed, its confirmed fee and total.
  // The amounts belong to the frozen order, so they show exactly when its own
  // lines are visible — not when the current cart's are.
  const resumableOrderPanel = resumableOrder && (
    <div className={cn(noticeClass, "border-emerald-300/70 bg-emerald-50 text-emerald-900 dark:border-emerald-500/30 dark:bg-emerald-950/40 dark:text-emerald-100")}>
      <p className="font-semibold">{resumableOrder.orderNumber}</p>
      {resumableOrder.deliverySpeed && (
        <p>
          {t("shipping.checkout.speed")}:{" "}
          {resumableOrder.shippingFar
            ? t("shipping.choices.standard")
            : resumableOrder.deliverySpeed === "same_day"
              ? t("shipping.choices.sameDay")
              : t("shipping.choices.nextDay")}
        </p>
      )}
      {resumableOrderEligible && (
        <p>
          {t("shipping.checkout.fee")}: {formatKwd(resumableOrder.deliveryFeeFils, lang)}
          {resumableOrder.shippingFar ? ` · ${t("shipping.choices.far")}` : ""}
        </p>
      )}
      {resumableOrderEligible && (
        <p className="font-semibold">{formatKwd(resumableOrder.totalFils, lang)}</p>
      )}
      <Button
        type="button"
        variant="outline"
        className="mt-2"
        disabled={resumeDisabled}
        onClick={() => {
          if (resumeDisabled || !resumableOrder) return;
          submitLock.current = true;
          setSubmitting(true);
          void resumePayment(resumableOrder).finally(() => {
            submitLock.current = false;
            setSubmitting(false);
          });
        }}
      >
        {lang === "ar" ? "استئناف دفع الطلب" : "Resume payment"}
      </Button>
    </div>
  );

  // A gate read or a price-visibility read that failed is closed, but it is
  // never silent: the shopper sees why and can read again. Defined before the
  // early returns below, so an empty cart still shows it.
  const readErrorPanel = readFailed && (
    <div role="alert" className={cn(noticeClass, "border-rose-300/70 bg-rose-50 text-rose-900 dark:border-rose-500/30 dark:bg-slate-950/40 dark:text-rose-100")}>
      <p>{t("checkout.error.generic")}</p>
      <Button
        type="button"
        variant="outline"
        className="mt-2"
        onClick={() => {
          gates.refetch?.();
          visibilityQuery.refetch?.();
          offer?.refetch();
          setAwaitingOfferRefresh(false);
        }}
      >
        {lang === "ar" ? "حاول مرة أخرى" : "Try again"}
      </Button>
    </div>
  );

  // Shopping closed entirely: the cart icon is hidden, so this page is only
  // reachable by a stale link or a bookmark. Send the visitor to the catalogue.
  if (!showCart && !gatesPending && !gatesFailed) return <Navigate to="/curemed" replace />;

  if (setting.isPending) return <SiteLayout><div role="status" className="min-h-80 animate-pulse bg-muted" /></SiteLayout>;

  if (items.length === 0) {
    // A failed gate or visibility read closes the shop even with an empty
    // cart, and it is never silent: the error and its retry are shown, and
    // the frozen order's panel stands down — a closed shop cannot resume a
    // payment.
    if (readErrorPanel) {
      if (design !== "default") {
        return <OrderLayout page="checkout" design={design} totalFils={payableTotalFils} hidePrices emptyExtra={readErrorPanel} />;
      }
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
                {readErrorPanel}
              </Reveal>
            </div>
          </section>
        </SiteLayout>
      );
    }
    if (design !== "default") {
      return <OrderLayout page="checkout" design={design} totalFils={payableTotalFils} hidePrices={!pricesVisible} emptyExtra={resumableOrderPanel} />;
    }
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
              {resumableOrderPanel}
            </Reveal>
          </div>
        </section>
      </SiteLayout>
    );
  }

  const placeOrder = async (recoveredMatch: LostResponseMatch | null) => {
    const customer = buildCustomer();
    let fingerprint: string;
    let expectation: ShippingExpectation | null;
    let base: CheckoutSession;
    if (recoveredMatch) {
      // A lost answer is replayed exactly as it was sent: its original key,
      // its original token and the offer it was confirmed under, even across
      // the closing time or a policy change. Nothing is re-derived from
      // today's offer, so a later policy cannot hide the original request.
      base = recoveredMatch.session;
      expectation = recoveredMatch.expectation;
      fingerprint = base.fingerprint;
    } else {
      fingerprint = await checkoutFingerprint({
        customerId,
        items: lineItems,
        couponCode,
        customer,
        language: lang,
        subtotalFils,
        discountFils,
        totalFils: payableTotalFils,
        shippingExpectation: shippingExpectation ?? undefined,
      });
      // Same request as before keeps its key, so its unpaid order is reused. The
      // session belongs to this shopper: another sign-in in this tab gets a new one.
      expectation = shippingExpectation;
      base = resolveCheckoutSession(fingerprint, customerId);
    }
    // The confirmed offer travels with the request, and is stored before the
    // request is sent, so a lost answer can still be recognized.
    let session = expectation ? rememberShippingExpectation(base, expectation) : base;
    // The amount the request carries: the products after the coupon, plus the
    // confirmed fee when there is one. A recovered v1 answer has no offer of
    // its own, so it sends exactly the product net its digest was built from —
    // never today's live total, even if the policy has since moved to paid.
    const productNetExpectedFils = Math.max(0, subtotalFils - discountFils);
    const requestTotalFils = expectation
      ? productNetExpectedFils + expectation.feeFils
      : productNetExpectedFils;
    const requestQuote = expectation
      ? {
        subtotalFils,
        discountFils,
        totalFils: requestTotalFils,
        deliverySpeed: expectation.speed,
        deliveryFeeFils: expectation.feeFils,
        shippingPolicy: expectation.policy,
        shippingArea: expectation.area,
      }
      : { subtotalFils, discountFils, totalFils: requestTotalFils };
    for (let attempt = 0; ; attempt += 1) {
      let result: CreateOrderResult;
      try {
        result = await createOrder.mutateAsync({
          checkoutKey: session.checkoutKey,
          customer,
          items: lineItems,
          couponCode,
          expectedQuote: requestQuote,
          // The server digests the token and stores only the digest.
          paymentSessionToken: session.guestToken,
          language: lang,
        });
      } catch (error) {
        const code = error instanceof CheckoutOrderError ? error.code : "checkout_unavailable";
        // A recovered answer that the server refuses on its key is never
        // retried under a fresh one: the lost request belongs to the key it
        // was sent with, and a new key would place a second order instead of
        // recovering the first. The session is cleared and a fresh
        // confirmation asked for.
        if (recoveredMatch && STALE_KEY_CODES.has(code)) {
          clearCheckoutSession();
          setRecoverableMatch(false);
          reportOrderError(code);
          return;
        }
        // The key was closed, expired, or issued to another request. That call
        // ordered nothing, so one retry with a fresh key is safe. The
        // confirmed offer travels with the renewed key too: the retry stays a
        // v2 request quoting the offer the shopper confirmed, never a v1 one.
        if (STALE_KEY_CODES.has(code) && attempt === 0) {
          const renewed = renewCheckoutSession(fingerprint, customerId);
          session = expectation ? rememberShippingExpectation(renewed, expectation) : renewed;
          continue;
        }
        // The delivery offer was refused: the closing time passed, Same Day is
        // not on offer, or the policy changed. The refused offer is dropped,
        // its key is retired, and the shopper confirms a new one.
        if (SHIPPING_REFUSAL_CODES.has(code)) {
          discardShippingExpectation();
          retireCheckoutSession(customerId);
          setRecoverableMatch(false);
          setShippingNotice(t("shipping.choices.changed"));
          offer?.refetch();
        }
        reportOrderError(code);
        return;
      }
      if (result.status === "quote_changed") {
        applyQuoteChange(result);
        // The refused key is retired, so the rejected request is never sent
        // again, and the lost-answer escape is cleared with it.
        retireCheckoutSession(customerId);
        setRecoverableMatch(false);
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
      // The stored order has to be the one the shopper confirmed — complete
      // and consistent — before any payment starts. A reply that misses its
      // id or amounts, or that carries different ones, never opens a payment
      // page: the shopper sees the refusal instead of a charge that was never
      // agreed. A v2 reply must also carry exactly the speed and the fee the
      // confirmed offer named; a recovered v1 answer has no offer to check
      // against.
      if (
        !result.orderId
        || !Number.isInteger(result.subtotalFils)
        || !Number.isInteger(result.discountFils)
        || !Number.isInteger(result.totalFils)
        || result.subtotalFils !== subtotalFils
        || result.discountFils !== discountFils
        || result.totalFils !== requestTotalFils
        || (expectation !== null
          && (result.deliverySpeed !== expectation.speed || result.deliveryFeeFils !== expectation.feeFils))
      ) {
        reportOrderError("checkout_unavailable");
        return;
      }
      session = rememberCheckoutOrder(session, result.orderId);
      // The resume panel is armed before the payment starts, so a visit that
      // fails to reach the provider still shows the order it can come back to.
      setResumableOrderId(result.orderId);
      setGuestToken(session.guestToken);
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
    // A gate that cannot be read is not an open shop.
    if (gatesPending || gatesFailed) {
      toast.error(t("checkout.error.generic"));
      return;
    }
    // A price-visibility row that failed, is still loading, or that hides a
    // line is never worked around — not even by a lost-answer recovery: no
    // request at all leaves while the prices it would charge are hidden.
    if (visibilityPending || visibilityFailed || !pricesVisible) {
      toast.error(t("checkout.error.generic"));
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
    // The live instant at the click, on the monotonic clock: the override's
    // anchor, else the cached offer's anchor, else the offer's observed
    // instant plus the ticks since it was observed — never a rendered value
    // that the seconds have already left behind.
    const getLiveNow = (): Date => {
      if (serverOfferOverride) {
        return new Date(serverOfferOverride.serverMs
          + Math.max(0, performance.now() - serverOfferOverride.receivedPerfMs));
      }
      const cached = queryClient?.getQueryData(SHIPPING_OFFER_CACHE_KEY) as
        | { serverMs?: unknown; receivedPerfMs?: unknown }
        | undefined;
      if (
        cached
        && typeof cached.serverMs === "number" && Number.isFinite(cached.serverMs)
        && typeof cached.receivedPerfMs === "number" && Number.isFinite(cached.receivedPerfMs)
        && cached.receivedPerfMs >= 0
      ) {
        return new Date(cached.serverMs + Math.max(0, performance.now() - cached.receivedPerfMs));
      }
      if (offerNowRef.current) {
        return new Date(offerNowRef.current.ms
          + Math.max(0, performance.now() - offerNowRef.current.perfMs));
      }
      return offer?.now ?? new Date();
    };
    submitLock.current = true;
    setSubmitting(true);
    setQuoteNotice(null);
    try {
      // A lost answer is recognized before any new-order gate: the request
      // was already confirmed under its own key and its own offer, so it is
      // replayed as it was sent — even when today's offer has since moved to
      // a free one and the live total reads zero.
      const recoveredMatch = await findLostResponseSession();
      if (!recoveredMatch) {
        // Same Day may have closed while the shopper was typing, so the
        // eligibility is checked again at the click on the live clock. The
        // choice falls back to Next Day and waits for an explicit
        // confirmation; nothing is ordered in the meantime.
        const submitEligibility = shippingEligibility(
          effectivePolicy ?? DEFAULT_SHIPPING_POLICY,
          destination?.country ?? "",
          destination?.far ?? false,
          getLiveNow(),
        );
        if (speed === "same_day" && !submitEligibility.eligible) {
          setSpeed("next_day");
          setShippingNotice(t("shipping.choices.changed"));
          return;
        }
        // A new order is never sent without a valid v2 offer and a confirmed
        // destination: there is no v1 fallback.
        if (!offerReady || !destination || !shippingExpectation) {
          toast.error(t("checkout.error.generic"));
          return;
        }
        if (zeroTotal) {
          toast.error(t("checkout.error.zeroTotal"));
          return;
        }
      }
      logOperation({
        category: "order", operation: "checkout_started", status: "info",
        metadata: { items_count: items.length, subtotal: subtotalFils / 1000, method: "hosted" },
      });
      await placeOrder(recoveredMatch);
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
  // The delivery block: one shared offer and one speed choice, above the totals.
  const speedLabel = quote
    ? destination?.far
      ? t("shipping.choices.standard")
      : quote.speed === "same_day"
        ? t("shipping.choices.sameDay")
        : t("shipping.choices.nextDay")
    : t("shipping.choices.nextDay");
  const deliverySummary = quote && pricesVisible ? { speedLabel, feeFils: deliveryFeeFils } : undefined;
  const shippingBlock = (
    <>
      <ShippingOffer
        mode={effectivePolicy?.mode}
        thresholdFils={thresholdFils}
        productNetFils={productNetFils}
        visible={offerVisible}
      />
      {quote && pricesVisible && !readFailed && (
        <ShippingChoices
          mode={effectivePolicy?.mode}
          value={quote.speed}
          onChange={(next) => {
            // A speed that cannot run is never selected, even by a stale click.
            if (next === "same_day" && !eligibility.eligible) {
              setSpeed("next_day");
              return;
            }
            setSpeed(next);
          }}
          nextDayFeeFils={quote.free ? 0 : NEXT_DAY_FEE_FILS}
          sameDayFeeFils={quote.free ? 0 : SAME_DAY_FEE_FILS}
          sameDayEligible={eligibility.eligible}
          sameDayReason={eligibility.reason}
          cutoffTime={effectivePolicy?.sameDayCutoffTime ?? DEFAULT_SHIPPING_POLICY.sameDayCutoffTime}
          far={destination?.far ?? false}
          disabled={busy}
        />
      )}
      {offer?.isError === true && !readFailed && (
        <div role="alert" className="shipping-choices-note">
          <p>{t("shipping.offer.readFailed")}</p>
          <Button
            type="button"
            variant="outline"
            className="mt-2"
            onClick={() => {
              setAwaitingOfferRefresh(false);
              offer?.refetch();
            }}
          >
            {lang === "ar" ? "حاول مرة أخرى" : "Try again"}
          </Button>
        </div>
      )}
      {readErrorPanel}
    </>
  );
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
  // The server refused the delivery offer the shopper was looking at.
  const shippingNoticePanel = shippingNotice && !busy && (
    <p role="alert" className={cn(noticeClass, "border-amber-300/70 bg-amber-50 text-amber-900 dark:border-amber-500/30 dark:text-amber-100")}>
      {shippingNotice}
    </p>
  );
  const pendingOrderNotice = pendingOrderId && !busy && !quoteNotice && (
    <p className="mt-4 text-xs text-muted-foreground">{t("checkout.pendingOrder")}</p>
  );
  // A lost answer that still matches keeps its escape open: the pay action is
  // not blocked by the zero-total gate or by an offer that is not on screen.
  const payDisabled =
    !canCheckout || busy || gatesPending || gatesFailed || visibilityPending || visibilityFailed
    || !pricesVisible
    || (!recoverableMatch && (!offerReady || zeroTotal));
  const payButton = (
    <Button
      type="submit"
      size="lg"
      disabled={payDisabled}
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
      <OrderLayout page="checkout" design={design} totalFils={payableTotalFils} hidePrices={!pricesVisible}>
        <CheckoutSteps
          key={design}
          design={design}
          contact={contact}
          address={address}
          payment={payment}
          onSubmit={submit}
          disabled={busy}
          summary={(ready) => (
            <OrderSummary
              totalFils={payableTotalFils}
              discountFils={discountFils}
              coupon={coupon}
              shipping={shippingBlock}
              delivery={deliverySummary}
              disabled={busy}
              hidePrices={!pricesVisible}
            >
              {hold}
              {zeroTotalNotice}
              {quoteNoticePanel}
              {shippingNoticePanel}
              {resumableOrderPanel}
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
                      {pricesVisible && (
                        <p className="font-semibold whitespace-nowrap self-start">
                          {formatKwd(toFils(i.price) * i.quantity, lang)}
                        </p>
                      )}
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

                {pricesVisible && (
                  <div className="mb-4">
                    {coupon}
                  </div>
                )}

                {shippingBlock}

                {pricesVisible && (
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
                    {deliverySummary && (
                      <>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{t("shipping.checkout.speed")}</span>
                          <span className="font-semibold">{deliverySummary.speedLabel}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-muted-foreground">{t("shipping.checkout.fee")}</span>
                          <span className="font-semibold">{formatKwd(deliverySummary.feeFils, lang)}</span>
                        </div>
                      </>
                    )}
                    <div className="flex justify-between items-baseline pt-2">
                      <span className="font-semibold text-base">{t("cart.total")}</span>
                      <span className="font-extrabold text-2xl bg-gradient-to-r from-sky-500 via-violet-500 to-pink-500 bg-clip-text text-transparent">
                        {formatKwd(payableTotalFils, lang)}
                      </span>
                    </div>
                  </div>
                )}

                {hold}
                {zeroTotalNotice}
                {quoteNoticePanel}
                {shippingNoticePanel}
                {resumableOrderPanel}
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
