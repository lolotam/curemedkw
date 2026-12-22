import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CartProvider } from "@/lib/cart";
import { I18nProvider } from "@/lib/i18n";
import { savePendingCart, resolveCheckoutSession, rememberCheckoutOrder, clearCheckoutSession, checkoutFingerprint } from "@/lib/checkoutSession";
import { saveGuestToken } from "@/lib/payment";
import PaymentCallback from "./PaymentCallback";

const mocks = vi.hoisted(() => ({
  verifyMyFatoorahPayment: vi.fn(),
  fetchCheckoutConfirmation: vi.fn(),
}));

vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/lib/payment", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payment")>();
  return {
    ...actual,
    verifyMyFatoorahPayment: mocks.verifyMyFatoorahPayment,
  };
});

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    fetchCheckoutConfirmation: mocks.fetchCheckoutConfirmation,
  };
});

const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const CART_KEY = "curemed.cart.v1";
const PAID_ITEM = {
  productId: "p1", name: "Balm", nameAr: "بلسم", brand: "flexitol", image: "/a.webp", price: 10, quantity: 2,
};
const NEWER_ITEM = {
  productId: "p2", name: "Cream", nameAr: "كريم", brand: "flexitol", image: "/b.webp", price: 5, quantity: 1,
};

function renderCallback(search = `?paymentId=pay-1&order_id=${ORDER_ID}`) {
  return render(
    <I18nProvider>
      <CartProvider>
        <MemoryRouter initialEntries={[`/payment/callback${search}`]}>
          <Routes>
            <Route path="/payment/callback" element={<PaymentCallback />} />
            <Route path="/checkout" element={<p>Checkout page</p>} />
            <Route path="/order-confirmation/:id" element={<p>Confirmation page</p>} />
          </Routes>
        </MemoryRouter>
      </CartProvider>
    </I18nProvider>,
  );
}

beforeAll(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
});

afterAll(() => {
  vi.unstubAllGlobals();
});

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  mocks.verifyMyFatoorahPayment.mockReset();
  mocks.fetchCheckoutConfirmation.mockReset();

  saveGuestToken(ORDER_ID, "guest-token-value-123456");
  sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
    coupon: { id: "c1", code: "SAVE10", discountType: "percent", discountValue: 10, minOrderAmount: 0 },
    discount: 2,
  }));
  const fp = await checkoutFingerprint({
    customerId: null,
    items: [{ productId: "p1", quantity: 2 }],
    couponCode: "SAVE10",
    customer: {
      name: "Test", email: "a@b.test", phone: "+96555683677", country: "Kuwait",
      governorate: "Capital", city: "Sharq", area: "Sharq", block: "1",
      street: "St", building: "1", addressLine: "", notes: "",
    },
    language: "en",
    subtotalFils: 20000,
    discountFils: 2000,
    totalFils: 18000,
  });
  const session = resolveCheckoutSession(fp);
  rememberCheckoutOrder(session, ORDER_ID);
});

describe("PaymentCallback", () => {
  it("on paid: retains guest token, clears session/coupon, and clears cart when it matches paid order", async () => {
    localStorage.setItem(CART_KEY, JSON.stringify([PAID_ITEM]));
    savePendingCart({ orderId: ORDER_ID, items: [{ productId: "p1", quantity: 2 }] });
    mocks.verifyMyFatoorahPayment.mockResolvedValue({
      success: true, order_id: ORDER_ID, order_number: "CM-1001", payment_status: "paid", message: "Paid",
    });

    renderCallback();

    await waitFor(() => expect(screen.getByText("#CM-1001")).toBeVisible());
    expect(sessionStorage.getItem(`mf_guest_token:${ORDER_ID}`)).toBe("guest-token-value-123456");
    expect(sessionStorage.getItem("curemed.checkout.session.v1")).toBeNull();
    expect(sessionStorage.getItem("curemed.appliedCoupon")).toBeNull();
    expect(JSON.parse(localStorage.getItem(CART_KEY) ?? "[]")).toEqual([]);
  });

  it("on paid: never wipes a newer cart that does not match the paid order", async () => {
    localStorage.setItem(CART_KEY, JSON.stringify([NEWER_ITEM]));
    savePendingCart({ orderId: ORDER_ID, items: [{ productId: "p1", quantity: 2 }] });
    mocks.verifyMyFatoorahPayment.mockResolvedValue({
      success: true, order_id: ORDER_ID, order_number: "CM-1001", payment_status: "paid", message: "Paid",
    });

    renderCallback();

    await waitFor(() => expect(screen.getByText("#CM-1001")).toBeVisible());
    expect(sessionStorage.getItem(`mf_guest_token:${ORDER_ID}`)).toBe("guest-token-value-123456");
    expect(JSON.parse(localStorage.getItem(CART_KEY) ?? "[]")).toEqual([NEWER_ITEM]);
  });

  it.each(["payment_failed", "pending_status_update"])("on %s: retains cart, coupon, guest token, and checkout session", async (status) => {
    localStorage.setItem(CART_KEY, JSON.stringify([PAID_ITEM]));
    savePendingCart({ orderId: ORDER_ID, items: [{ productId: "p1", quantity: 2 }] });
    mocks.verifyMyFatoorahPayment.mockResolvedValue({
      success: false, order_id: ORDER_ID, order_number: "CM-1001", payment_status: status, message: status,
    });

    renderCallback();

    await waitFor(() => expect(screen.getByText("#CM-1001")).toBeVisible());
    expect(sessionStorage.getItem(`mf_guest_token:${ORDER_ID}`)).toBe("guest-token-value-123456");
    expect(sessionStorage.getItem("curemed.checkout.session.v1")).not.toBeNull();
    expect(sessionStorage.getItem("curemed.appliedCoupon")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(CART_KEY) ?? "[]")).toEqual([PAID_ITEM]);
  });

  it.each([
    { label: "different cart items", cartItem: NEWER_ITEM },
    { label: "identical cart items", cartItem: PAID_ITEM },
  ])("revisiting paid ORDER_A while session belongs to newer ORDER_B preserves ORDER_B state ($label)", async ({ cartItem }) => {
    const ORDER_B = "22222222-2222-4222-8222-222222222222";
    const fpB = await checkoutFingerprint({
      customerId: null,
      items: [{ productId: cartItem.productId, quantity: cartItem.quantity }],
      couponCode: "SAVE10",
      customer: {
        name: "Test", email: "a@b.test", phone: "+96555683677", country: "Kuwait",
        governorate: "Capital", city: "Sharq", area: "Sharq", block: "1",
        street: "St", building: "1", addressLine: "", notes: "",
      },
      language: "en",
      subtotalFils: 20000,
      discountFils: 2000,
      totalFils: 18000,
    });
    clearCheckoutSession();
    const sessionB = rememberCheckoutOrder(resolveCheckoutSession(fpB), ORDER_B);
    localStorage.setItem(CART_KEY, JSON.stringify([cartItem]));
    savePendingCart({ orderId: ORDER_B, items: [{ productId: cartItem.productId, quantity: cartItem.quantity }] });
    mocks.verifyMyFatoorahPayment.mockResolvedValue({
      success: true, order_id: ORDER_ID, order_number: "CM-OLD", payment_status: "paid", message: "Paid",
    });

    renderCallback();

    await waitFor(() => expect(screen.getByText("#CM-OLD")).toBeVisible());
    expect(mocks.fetchCheckoutConfirmation).not.toHaveBeenCalled();
    expect(JSON.parse(sessionStorage.getItem("curemed.checkout.session.v1") ?? "null")).toEqual(sessionB);
    expect(JSON.parse(sessionStorage.getItem("curemed.checkout.pending-cart.v1") ?? "null")).toEqual({
      orderId: ORDER_B,
      items: [{ productId: cartItem.productId, quantity: cartItem.quantity }],
    });
    expect(sessionStorage.getItem("curemed.appliedCoupon")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(CART_KEY) ?? "[]")).toEqual([cartItem]);
  });

  it("reopened tab (no session) clears coupon and cart only when cart matches paid order", async () => {
    // Matching cart -> both cleared
    clearCheckoutSession();
    localStorage.setItem(CART_KEY, JSON.stringify([PAID_ITEM]));
    savePendingCart({ orderId: ORDER_ID, items: [{ productId: "p1", quantity: 2 }] });
    mocks.verifyMyFatoorahPayment.mockResolvedValue({
      success: true, order_id: ORDER_ID, order_number: "CM-1001", payment_status: "paid", message: "Paid",
    });
    const first = renderCallback();
    await waitFor(() => expect(screen.getByText("#CM-1001")).toBeVisible());
    expect(sessionStorage.getItem("curemed.appliedCoupon")).toBeNull();
    expect(JSON.parse(localStorage.getItem(CART_KEY) ?? "[]")).toEqual([]);
    first.unmount();

    // Differing cart -> both preserved
    sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
      coupon: { id: "c1", code: "SAVE10", discountType: "percent", discountValue: 10, minOrderAmount: 0 },
      discount: 2,
    }));
    localStorage.setItem(CART_KEY, JSON.stringify([NEWER_ITEM]));
    savePendingCart({ orderId: ORDER_ID, items: [{ productId: "p1", quantity: 2 }] });
    renderCallback();
    await waitFor(() => expect(screen.getByText("#CM-1001")).toBeVisible());
    expect(sessionStorage.getItem("curemed.appliedCoupon")).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(CART_KEY) ?? "[]")).toEqual([NEWER_ITEM]);
  });
});
