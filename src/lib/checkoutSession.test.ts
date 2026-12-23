import { beforeEach, describe, expect, it } from "vitest";
import {
  cartMatchesItems,
  checkoutFingerprint,
  clearCheckoutSession,
  loadCheckoutSession,
  pendingOrderFor,
  rememberCheckoutOrder,
  renewCheckoutSession,
  resolveCheckoutSession,
  savePendingCart,
  takePendingCart,
  type CheckoutFingerprintInput,
} from "./checkoutSession";

const BASE_INPUT: CheckoutFingerprintInput = {
  customerId: null,
  items: [
    { productId: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", quantity: 1 },
    { productId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", quantity: 2 },
  ],
  couponCode: "save10",
  customer: {
    name: "Waleed Mohamed",
    email: "buyer@example.test",
    phone: "+96555683677",
    country: "Kuwait",
    governorate: "Capital",
    city: "Sharq",
    area: "Sharq",
    block: "1",
    street: "Gulf St",
    building: "12",
    addressLine: "",
    notes: "Leave at reception",
  },
  language: "en",
  subtotalFils: 20000,
  discountFils: 2000,
  totalFils: 18000,
};

beforeEach(() => {
  window.sessionStorage.clear();
});

describe("checkoutSession", () => {
  it("produces a stable 64-char sha256 fingerprint independent of item order, case, or whitespace", async () => {
    const fp1 = await checkoutFingerprint(BASE_INPUT);
    const fp2 = await checkoutFingerprint({
      ...BASE_INPUT,
      items: [...BASE_INPUT.items].reverse().map((i) => ({ ...i, productId: i.productId.toUpperCase() })),
      couponCode: "  SAVE10  ",
      customer: {
        ...BASE_INPUT.customer,
        name: "  Waleed Mohamed  ",
        notes: "  Leave at reception  ",
      },
    });
    expect(fp1).toMatch(/^[0-9a-f]{64}$/);
    expect(fp2).toBe(fp1);
  });

  it("changes fingerprint when items, quantities, address, customerId, coupon, language, or quote change", async () => {
    const base = await checkoutFingerprint(BASE_INPUT);
    const variants: CheckoutFingerprintInput[] = [
      { ...BASE_INPUT, customerId: "user-123" },
      { ...BASE_INPUT, items: [{ productId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", quantity: 3 }] },
      { ...BASE_INPUT, couponCode: null },
      { ...BASE_INPUT, customer: { ...BASE_INPUT.customer, building: "99" } },
      { ...BASE_INPUT, language: "ar" },
      { ...BASE_INPUT, totalFils: 17000 },
    ];
    for (const variant of variants) {
      expect(await checkoutFingerprint(variant)).not.toBe(base);
    }
  });

  it("reuses key and guestToken for an unchanged fingerprint and keeps guestToken across edits", async () => {
    const fp1 = await checkoutFingerprint(BASE_INPUT);
    const first = resolveCheckoutSession(fp1);
    expect(loadCheckoutSession()).toEqual(first);

    // Same fingerprint returns exact same session
    expect(resolveCheckoutSession(fp1)).toEqual(first);

    // Changed fingerprint rotates checkoutKey while preserving guestToken
    const fp2 = await checkoutFingerprint({ ...BASE_INPUT, couponCode: null });
    const second = resolveCheckoutSession(fp2);
    expect(second.checkoutKey).not.toBe(first.checkoutKey);
    expect(second.guestToken).toBe(first.guestToken);
    expect(second.fingerprint).toBe(fp2);
  });

  it("renews both checkoutKey and guestToken on renewCheckoutSession", async () => {
    const fp = await checkoutFingerprint(BASE_INPUT);
    const first = resolveCheckoutSession(fp);
    const renewed = renewCheckoutSession(fp);
    expect(renewed.checkoutKey).not.toBe(first.checkoutKey);
    expect(renewed.guestToken).not.toBe(first.guestToken);
    expect(renewed.fingerprint).toBe(fp);
  });

  it("recovers pendingOrderId only for matching fingerprint across reload", async () => {
    const fp = await checkoutFingerprint(BASE_INPUT);
    const otherFp = await checkoutFingerprint({ ...BASE_INPUT, couponCode: null });
    const session = resolveCheckoutSession(fp);
    rememberCheckoutOrder(session, "order-1");

    expect(pendingOrderFor(fp)).toBe("order-1");
    expect(pendingOrderFor(otherFp)).toBeNull();

    clearCheckoutSession();
    expect(pendingOrderFor(fp)).toBeNull();
    expect(loadCheckoutSession()).toBeNull();
  });

  it("takes pending cart only for matching orderId and leaves another order's cart untouched", () => {
    savePendingCart({ orderId: "order-1", items: [{ productId: "p1", quantity: 2 }] });
    // Mismatched orderId returns null and preserves order-1's pending cart
    expect(takePendingCart("order-2")).toBeNull();
    expect(takePendingCart("order-1")).toEqual({
      orderId: "order-1",
      items: [{ productId: "p1", quantity: 2 }],
    });
    expect(takePendingCart("order-1")).toBeNull();
  });

  it("compares carts strictly by productId (case-insensitive) and quantity", () => {
    expect(
      cartMatchesItems(
        [
          { productId: "P1", quantity: 2 },
          { productId: "p2", quantity: 1 },
        ],
        [
          { productId: "p2", quantity: 1 },
          { productId: "p1", quantity: 2 },
        ],
      ),
    ).toBe(true);
    expect(cartMatchesItems([{ productId: "p1", quantity: 2 }], [{ productId: "p1", quantity: 3 }])).toBe(false);
    expect(cartMatchesItems([{ productId: "p1", quantity: 2 }], [{ productId: "p1", quantity: 2 }, { productId: "p2", quantity: 1 }])).toBe(false);
    expect(cartMatchesItems([], [])).toBe(true);
  });

  it("binds customerId on CheckoutSession and rotates key, token and createdAt when shopper changes", async () => {
    const fpGuest = await checkoutFingerprint({ ...BASE_INPUT, customerId: null });
    const fpUserA = await checkoutFingerprint({ ...BASE_INPUT, customerId: "user-a" });
    const fpUserB = await checkoutFingerprint({ ...BASE_INPUT, customerId: "user-b" });

    // Guest (null) -> User A
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-12-22T10:00:00Z"));
      const guest = resolveCheckoutSession(fpGuest, null);
      expect(guest.customerId).toBeNull();

      vi.setSystemTime(new Date("2026-12-22T10:05:00Z"));
      const userA = resolveCheckoutSession(fpUserA, "user-a");
      expect(userA.customerId).toBe("user-a");
      expect(userA.checkoutKey).not.toBe(guest.checkoutKey);
      expect(userA.guestToken).not.toBe(guest.guestToken);
      expect(userA.createdAt).toBeGreaterThan(guest.createdAt);

      // User A -> User B
      vi.setSystemTime(new Date("2026-12-22T10:10:00Z"));
      const userB = resolveCheckoutSession(fpUserB, "user-b");
      expect(userB.customerId).toBe("user-b");
      expect(userB.checkoutKey).not.toBe(userA.checkoutKey);
      expect(userB.guestToken).not.toBe(userA.guestToken);
      expect(userB.createdAt).toBeGreaterThan(userA.createdAt);

      // User B -> Guest (null)
      vi.setSystemTime(new Date("2026-12-22T10:15:00Z"));
      const guestAgain = resolveCheckoutSession(fpGuest, null);
      expect(guestAgain.customerId).toBeNull();
      expect(guestAgain.checkoutKey).not.toBe(userB.checkoutKey);
      expect(guestAgain.guestToken).not.toBe(userB.guestToken);
      expect(guestAgain.createdAt).toBeGreaterThan(userB.createdAt);
    } finally {
      vi.useRealTimers();
    }
  });

  it("hides pendingOrderFor when customerId differs from the stored session", async () => {
    const fpUserA = await checkoutFingerprint({ ...BASE_INPUT, customerId: "user-a" });
    const session = resolveCheckoutSession(fpUserA, "user-a");
    rememberCheckoutOrder(session, "order-user-a");

    expect(pendingOrderFor(fpUserA, "user-a")).toBe("order-user-a");
    expect(pendingOrderFor(fpUserA, null)).toBeNull();
    expect(pendingOrderFor(fpUserA, "user-b")).toBeNull();
  });

  it("rejects legacy stored sessions missing customerId", () => {
    window.sessionStorage.setItem(
      "curemed.checkout.session.v1",
      JSON.stringify({
        checkoutKey: "11111111-1111-4111-8111-111111111111",
        fingerprint: "a".repeat(64),
        guestToken: "legacy-guest-token-123456",
        createdAt: Date.now(),
      }),
    );
    expect(loadCheckoutSession()).toBeNull();
  });

  it("exposes resumableOrderFor(customerId) independent of live fingerprint changes (OBJ-04)", async () => {
    const mod = await import("./checkoutSession");
    const resumableOrderFor = (mod as unknown as {
      resumableOrderFor?: (customerId: string | null) => string | null;
    }).resumableOrderFor;
    expect(typeof resumableOrderFor).toBe("function");

    const fpUserA = await checkoutFingerprint({ ...BASE_INPUT, customerId: "user-a" });
    const session = resolveCheckoutSession(fpUserA, "user-a");
    rememberCheckoutOrder(session, "order-resumable-a");

    expect(resumableOrderFor!("user-a")).toBe("order-resumable-a");
    expect(resumableOrderFor!("user-b")).toBeNull();
    expect(resumableOrderFor!(null)).toBeNull();
  });
});
