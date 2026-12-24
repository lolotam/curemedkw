// Checkout session: ties each confirmed checkout request to a key, and a
// browser tab's checkout to one guest token.
//
// - The key identifies one request (cart, coupon, details, confirmed totals).
//   Submitting the same request again reuses the unpaid order instead of
//   creating another; any change gets a new key and a new order at once.
// - The token authorizes a guest order. It goes to the server, which digests
//   it with SHA-256 and stores only the digest: a digest read from a stored
//   row is no credential. The token stays the same across changes in this tab,
//   which is how the server knows which earlier unpaid orders the new one
//   replaces.
// - The shopper (`customerId`: a signed-in customer, or null for a guest)
//   binds both to one person. The server answers, and replaces, a shopper's
//   own orders only, so a session is never reused under another sign-in.
// Both live in sessionStorage: per tab, gone when the tab closes.

import { canonicalizeShippingPolicy, parseShippingPolicy, type ShippingPolicy } from "./shippingPolicy";

export interface CheckoutCustomer {
  name: string;
  email: string;
  phone: string;
  country: string;
  governorate: string;
  city: string;
  area: string;
  block: string;
  street: string;
  building: string;
  addressLine: string;
  notes: string;
}

export interface CheckoutCartItem {
  productId: string;
  quantity: number;
}

export interface CheckoutFingerprintInput {
  /** Signed-in customer id, or null for a guest. */
  customerId: string | null;
  items: ReadonlyArray<CheckoutCartItem>;
  couponCode: string | null;
  customer: CheckoutCustomer;
  language: "ar" | "en";
  /** The totals the shopper saw and confirmed. */
  subtotalFils: number;
  discountFils: number;
  totalFils: number;
  /**
   * The delivery offer the shopper confirmed. A v1 request has none, and its
   * digest stays exactly what it was, so a session that is still open across
   * the upgrade keeps matching.
   */
  shippingExpectation?: ShippingExpectation | null;
}

/**
 * The shipping offer a shopper confirmed: the speed, the fee, the policy it
 * came from and the area it was for. It is stored before the request is sent
 * and holds no contact data.
 */
export interface ShippingExpectation {
  /** The confirmed speed. */
  speed: "next_day" | "same_day";
  /** The confirmed delivery fee, in fils. */
  feeFils: number;
  /** The policy the offer came from. */
  policy: ShippingPolicy;
  /** The canonical area the offer was for. */
  area: string;
}

export interface CheckoutSession {
  /** Sent as `p_checkout_key`. */
  checkoutKey: string;
  /** Digest of the request this key was issued for. */
  fingerprint: string;
  /** Authorizes a guest order. The server digests it with SHA-256 and stores only the digest. */
  guestToken: string;
  /** The shopper this session belongs to: a signed-in customer id, or null for a guest. */
  customerId: string | null;
  /** The order created for this key, once there is one. */
  orderId?: string;
  /** The delivery offer confirmed for this key, stored before the request is sent. */
  shippingExpectation?: ShippingExpectation;
  createdAt: number;
}

/** The cart that was sent to payment, so the callback can tell it from a newer one. */
export interface PendingCart {
  orderId: string;
  items: ReadonlyArray<CheckoutCartItem>;
}

const SESSION_KEY = "curemed.checkout.session.v1";
const PENDING_CART_KEY = "curemed.checkout.pending-cart.v1";
/** Well inside the 24 hours the server keeps a checkout key. */
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/**
 * The digest a retired session carries. It is never a real request digest,
 * so the next request in this tab gets a new key while keeping the token.
 */
const RETIRED_FINGERPRINT = "0".repeat(64);

function readJson(key: string): unknown {
  try {
    if (typeof window === "undefined") return null;
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    window.sessionStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Storage can be full or blocked: checkout still works for this request. */
  }
}

function removeKey(key: string) {
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function isSession(value: unknown): value is CheckoutSession {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  if (typeof v.checkoutKey !== "string" || !UUID_PATTERN.test(v.checkoutKey)) return false;
  if (typeof v.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(v.fingerprint)) return false;
  if (typeof v.guestToken !== "string" || v.guestToken.length < 16) return false;
  if (!(v.customerId === null || typeof v.customerId === "string")) return false;
  if (typeof v.createdAt !== "number" || !Number.isFinite(v.createdAt)) return false;
  // A stored expectation that cannot be read is a broken session: it is not
  // used, so the tab starts a clean one instead of asking the server to
  // replay a request it cannot describe.
  if (v.shippingExpectation !== undefined && v.shippingExpectation !== null) {
    return normalizeShippingExpectation(v.shippingExpectation) !== null;
  }
  return true;
}

/**
 * The stored delivery offer, in the exact shape the digest is built from. A
 * value that is not a usable offer is refused rather than repaired.
 */
export function normalizeShippingExpectation(value: unknown): ShippingExpectation | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.speed !== "next_day" && v.speed !== "same_day") return null;
  if (typeof v.feeFils !== "number" || !Number.isFinite(v.feeFils) || v.feeFils < 0) return null;
  if (!Number.isInteger(v.feeFils)) return null;
  if (typeof v.area !== "string" || !v.area.trim()) return null;
  let policy: ShippingPolicy;
  try {
    policy = canonicalizeShippingPolicy(parseShippingPolicy(v.policy));
  } catch {
    return null;
  }
  return { speed: v.speed, feeFils: v.feeFils, policy, area: v.area.trim() };
}

/** The part of the digest that describes the delivery offer. */
function shippingExpectationFingerprintPart(expectation: ShippingExpectation) {
  const policy = canonicalizeShippingPolicy(expectation.policy);
  return {
    speed: expectation.speed,
    fee_millis: expectation.feeFils,
    area: expectation.area.trim(),
    policy: {
      mode: policy.mode,
      free_threshold_millis: Math.round(policy.freeThresholdKwd * 1000),
      same_day_enabled: policy.sameDayEnabled,
      same_day_cutoff: policy.sameDayCutoffTime,
      same_day_days: [...policy.sameDayDays],
    },
  };
}

function isPendingCart(value: unknown): value is PendingCart {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return typeof v.orderId === "string" && Array.isArray(v.items)
    && v.items.every((i) => typeof i === "object" && i !== null
      && typeof (i as { productId?: unknown }).productId === "string"
      && typeof (i as { quantity?: unknown }).quantity === "number");
}

function normalizedItems(items: ReadonlyArray<CheckoutCartItem>): CheckoutCartItem[] {
  return items
    .map((i) => ({ productId: i.productId.trim().toLowerCase(), quantity: i.quantity }))
    .sort((a, b) => (a.productId < b.productId ? -1 : a.productId > b.productId ? 1 : 0));
}

/**
 * Digest of everything an order is made of. It deliberately leaves out the
 * payment method (chosen on the provider's page) and the design.
 */
export async function checkoutFingerprint(input: CheckoutFingerprintInput): Promise<string> {
  const c = input.customer;
  const text = (value: string) => value.trim();
  const base = {
    version: 1,
    customer_id: input.customerId,
    items: normalizedItems(input.items),
    coupon: (input.couponCode ?? "").trim().toUpperCase(),
    customer: {
      name: text(c.name), email: text(c.email), phone: text(c.phone), country: text(c.country),
      governorate: text(c.governorate), city: text(c.city), area: text(c.area), block: text(c.block),
      street: text(c.street), building: text(c.building), address_line: text(c.addressLine), notes: text(c.notes),
    },
    language: input.language,
    quote: {
      subtotal_millis: Math.round(input.subtotalFils),
      discount_millis: Math.round(input.discountFils),
      total_millis: Math.round(input.totalFils),
    },
  };
  // A request without a delivery offer keeps the digest it always had, so a
  // session that is still open across the upgrade still matches.
  const expectation = input.shippingExpectation
    ? normalizeShippingExpectation(input.shippingExpectation)
    : null;
  const canonical = expectation
    ? { ...base, shipping_expectation: shippingExpectationFingerprintPart(expectation) }
    : base;
  return sha256Hex(JSON.stringify(canonical));
}

/**
 * The digest of the request that was sent, rebuilt from what is on screen
 * now and the delivery offer that was stored before it was sent.
 *
 * This is how a lost answer is recognized: the basket, the coupon, the
 * address and the stored offer must still describe the same request. The
 * total is rebuilt from the stored fee, not from today's offer, so a policy
 * that changed after the request does not hide the original one.
 */
export function reconstructLostResponseFingerprint(
  input: CheckoutFingerprintInput,
  expectation: ShippingExpectation,
): Promise<string> {
  const normalized = normalizeShippingExpectation(expectation);
  if (!normalized) {
    return Promise.reject(new Error("invalid_shipping_expectation"));
  }
  const subtotal = Math.round(input.subtotalFils);
  const discount = Math.round(input.discountFils);
  return checkoutFingerprint({
    ...input,
    totalFils: Math.max(0, subtotal - discount) + normalized.feeFils,
    shippingExpectation: normalized,
  });
}

/**
 * The digest of a lost answer from before the delivery offer existed: a v1
 * request, rebuilt from what is on screen. No delivery offer travels with
 * it, and the total is the product net alone — the totals a v1 request was
 * fingerprinted under — so a session still open across the upgrade is
 * recognized as the request it was sent as, not turned away as a changed
 * one.
 */
export function reconstructV1LostResponseFingerprint(
  input: CheckoutFingerprintInput,
): Promise<string> {
  const subtotal = Math.round(input.subtotalFils);
  const discount = Math.round(input.discountFils);
  return checkoutFingerprint({
    ...input,
    shippingExpectation: null,
    totalFils: Math.max(0, subtotal - discount),
  });
}

function freshSession(fingerprint: string, customerId: string | null): CheckoutSession {
  return {
    checkoutKey: crypto.randomUUID(),
    fingerprint,
    guestToken: crypto.randomUUID(),
    customerId,
    createdAt: Date.now(),
  };
}

/** The session of this tab, or null when there is none (or it is too old). */
export function loadCheckoutSession(): CheckoutSession | null {
  const stored = readJson(SESSION_KEY);
  if (!isSession(stored)) return null;
  if (Date.now() - stored.createdAt > SESSION_MAX_AGE_MS) {
    removeKey(SESSION_KEY);
    return null;
  }
  return stored;
}

export function clearCheckoutSession() {
  removeKey(SESSION_KEY);
}

function activate(session: CheckoutSession): CheckoutSession {
  writeJson(SESSION_KEY, session);
  return session;
}

/**
 * The session to send for this request, and the tab's session from now on.
 * - Same request as before, by the same shopper: the stored key and token, so
 *   an unpaid order for it is reused rather than duplicated.
 * - Changed request: a new key with the same token. The token is what lets the
 *   server replace the earlier unpaid order of this tab.
 * - Another shopper in this tab (signed in, signed out, or a different
 *   account; `customerId` differs): a new key, a new token and a new start
 *   time. The old token stands for the other shopper's orders, so it is never
 *   carried over.
 */
export function resolveCheckoutSession(fingerprint: string, customerId: string | null = null): CheckoutSession {
  const stored = loadCheckoutSession();
  if (!stored) return activate(freshSession(fingerprint, customerId));
  if (stored.customerId !== customerId) return activate(freshSession(fingerprint, customerId));
  if (stored.fingerprint === fingerprint) return stored;
  return activate({
    checkoutKey: crypto.randomUUID(),
    fingerprint,
    guestToken: stored.guestToken,
    customerId: stored.customerId,
    createdAt: stored.createdAt,
  });
}

/** A fresh key and token, for a key the server refused or already closed. */
export function renewCheckoutSession(fingerprint: string, customerId: string | null = null): CheckoutSession {
  return activate(freshSession(fingerprint, customerId));
}

/** Links the order to its session, so a later visit can offer to continue it. */
export function rememberCheckoutOrder(session: CheckoutSession, orderId: string): CheckoutSession {
  const next = { ...session, orderId };
  activate(next);
  return next;
}

/**
 * The unpaid order this exact request already has, when the shopper comes back
 * to the checkout. `fingerprint` is the digest of the request on screen. The
 * order belongs to the stored session's shopper only: it is never offered to
 * another one who signed in in the same tab.
 */
export function pendingOrderFor(fingerprint: string, customerId: string | null = null): string | null {
  const stored = loadCheckoutSession();
  return stored && stored.customerId === customerId && stored.fingerprint === fingerprint && stored.orderId
    ? stored.orderId
    : null;
}

/**
 * The order this shopper can come back to, whatever they changed in the cart
 * since. It is the order id saved for this shopper's session, not a match on
 * what is on screen: a shopper who edits the basket may still want to pay
 * for the order they already started.
 *
 * The order itself is checked again on the server before anything is paid,
 * so this only decides which order the storefront offers to continue.
 */
export function resumableOrderFor(customerId: string | null): string | null {
  const stored = loadCheckoutSession();
  if (!stored || stored.customerId !== customerId) return null;
  return stored.orderId ?? null;
}

/**
 * Stores the delivery offer the shopper confirmed, before the request is
 * sent. It is what lets a lost answer be recognized later, and it holds no
 * contact data.
 */
export function rememberShippingExpectation(
  session: CheckoutSession,
  expectation: ShippingExpectation,
): CheckoutSession {
  const normalized = normalizeShippingExpectation(expectation);
  if (!normalized) return session;
  const next = { ...session, shippingExpectation: normalized };
  activate(next);
  return next;
}

/** The delivery offer stored for this tab, or null when there is none. */
export function storedShippingExpectation(): ShippingExpectation | null {
  const stored = loadCheckoutSession();
  if (!stored?.shippingExpectation) return null;
  return normalizeShippingExpectation(stored.shippingExpectation);
}

/**
 * Forgets the stored delivery offer without touching the key. Used when the
 * server refuses an offer that cannot be confirmed again.
 */
export function discardShippingExpectation(): void {
  const stored = loadCheckoutSession();
  if (!stored || !stored.shippingExpectation) return;
  const next: CheckoutSession = {
    checkoutKey: stored.checkoutKey,
    fingerprint: stored.fingerprint,
    guestToken: stored.guestToken,
    customerId: stored.customerId,
    createdAt: stored.createdAt,
  };
  if (stored.orderId) next.orderId = stored.orderId;
  activate(next);
}

/**
 * Retires the key of a request the server refused, so it is never sent
 * again. The token and the shopper stay: the next request in this tab is a
 * new one for the same shopper, and the server still knows which earlier
 * order it replaces.
 */
export function retireCheckoutSession(customerId: string | null = null): CheckoutSession | null {
  const stored = loadCheckoutSession();
  if (!stored || stored.customerId !== customerId) return null;
  const next: CheckoutSession = {
    checkoutKey: crypto.randomUUID(),
    fingerprint: RETIRED_FINGERPRINT,
    guestToken: stored.guestToken,
    customerId: stored.customerId,
    createdAt: Date.now(),
  };
  activate(next);
  return next;
}

export function savePendingCart(pending: PendingCart) {
  writeJson(PENDING_CART_KEY, pending);
}

/**
 * Returns and forgets the cart that was sent to payment for this order. A cart
 * stored for another order is left where it is: it belongs to that order's own
 * callback, and taking it here would lose it.
 */
export function takePendingCart(orderId: string): PendingCart | null {
  const stored = readJson(PENDING_CART_KEY);
  // Nothing usable is stored: drop it.
  if (!isPendingCart(stored)) {
    removeKey(PENDING_CART_KEY);
    return null;
  }
  if (stored.orderId !== orderId) return null;
  removeKey(PENDING_CART_KEY);
  return stored;
}

/** True when the cart still holds exactly the items that were paid for. */
export function cartMatchesItems(
  cart: ReadonlyArray<CheckoutCartItem>,
  paid: ReadonlyArray<CheckoutCartItem>,
): boolean {
  const keyOf = (i: CheckoutCartItem) => i.productId.toLowerCase();
  const left = new Map(cart.map((i) => [keyOf(i), i.quantity]));
  if (cart.length !== paid.length || left.size !== cart.length) return false;
  return paid.every((i) => left.get(keyOf(i)) === i.quantity);
}
