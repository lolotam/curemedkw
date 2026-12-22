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
  return typeof v.checkoutKey === "string" && UUID_PATTERN.test(v.checkoutKey)
    && typeof v.fingerprint === "string" && /^[0-9a-f]{64}$/.test(v.fingerprint)
    && typeof v.guestToken === "string" && v.guestToken.length >= 16
    && (v.customerId === null || typeof v.customerId === "string")
    && typeof v.createdAt === "number" && Number.isFinite(v.createdAt);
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
  const canonical = {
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
  return sha256Hex(JSON.stringify(canonical));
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
