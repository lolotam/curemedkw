import type { ReactNode } from "react";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { CartProvider, type CartItem } from "@/lib/cart";
import { I18nPreview, I18nProvider } from "@/lib/i18n";
import type { ShippingPolicy } from "@/lib/shippingPolicy";
import Checkout from "@/pages/Checkout";

const mocks = vi.hoisted(() => ({
  policy: {
    mode: "paid",
    freeThresholdKwd: 0,
    sameDayEnabled: false,
    sameDayCutoffTime: "13:00",
    sameDayDays: [0, 1, 2, 3, 4, 5, 6],
  } as ShippingPolicy,
  nowIso: "2026-12-23T08:00:00.000Z",
  offerError: false,
  offerPending: false,
  offerRefetch: vi.fn(),
  confirmation: null as Record<string, unknown> | null,
  updateCoupon: vi.fn(),
  createOrder: vi.fn(),
  createMyFatoorahPayment: vi.fn(),
  saveGuestToken: vi.fn(),
}));

vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/lib/auth", () => ({
  useAuth: () => ({ user: null }),
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    useEcommerceGates: () => ({
      showCart: true,
      canCheckout: true,
      isOnHold: false,
      isLoading: false,
      isPending: false,
      isError: false,
      error: null,
      mode: { noticeEn: "Ordering paused" },
      refetch: vi.fn(),
    }),
    usePriceVisibility: () => ({
      data: { global: false, brands: { flexitol: false } },
      isPending: false,
      isError: false,
      isSuccess: true,
    }),
    useSiteSetting: () => ({ data: "default", isPending: false, isError: false }),
    useCreateOrder: () => ({ mutateAsync: mocks.createOrder, isPending: false }),
    useProfile: () => ({ data: null }),
    useCheckoutConfirmation: () => ({
      data: mocks.confirmation,
      isPending: false,
      isError: false,
    }),
    fetchCheckoutConfirmation: vi.fn(async () => mocks.confirmation),
  };
});

vi.mock("@/lib/useShippingOffer", () => ({
  useShippingOffer: () => ({
    policy: mocks.offerError ? null : mocks.policy,
    serverTime: mocks.offerError ? null : mocks.nowIso,
    skewMs: 0,
    now: new Date(mocks.nowIso),
    isPending: mocks.offerPending,
    isError: mocks.offerError,
    error: mocks.offerError ? new Error("offer_unavailable") : null,
    refetch: mocks.offerRefetch,
  }),
}));

vi.mock("@/lib/useCartCoupon", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/useCartCoupon")>();
  return {
    ...actual,
    useCartCoupon: () => ({
      applied: {
        coupon: {
          id: "c-100",
          code: "FREE100",
          discountType: "percent",
          discountValue: 100,
          minOrderAmount: 0,
        },
        discount: 20,
      },
      discountFils: 20000,
      totalFils: 0,
      updateCoupon: mocks.updateCoupon,
    }),
  };
});

vi.mock("@/lib/payment", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payment")>();
  return {
    ...actual,
    sha256Hex: vi.fn(async () => "a".repeat(64)),
    saveGuestToken: mocks.saveGuestToken,
    createMyFatoorahPayment: mocks.createMyFatoorahPayment,
  };
});

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({ maybeSingle: vi.fn(async () => ({ data: null })) }),
      }),
    }),
    functions: { invoke: vi.fn() },
  },
}));

const CART_STORAGE_KEY = "curemed.cart.v1";
const ORDER_ID = "11111111-1111-4111-8111-111111111111";
const CART_ITEM: CartItem = {
  productId: "22222222-2222-4222-8222-222222222222",
  name: "Test product",
  nameAr: "منتج اختباري",
  brand: "flexitol",
  image: "/test-product.webp",
  price: 10,
  quantity: 2,
};

function renderCheckoutWithFullDiscount() {
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([CART_ITEM]));
  window.localStorage.setItem(
    "curemed.checkout.form.v1",
    JSON.stringify({
      customerName: "Waleed Mohamed",
      customerEmail: "dr.vet.waleedtam@gmail.com",
      customerPhone: "55683677",
      country: "Kuwait",
      governorate: "Capital",
      area: "Sharq",
      block: "1",
      street: "Arabian Gulf Street",
      building: "12",
      addressLine: "",
      notes: "",
    }),
  );
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <CartProvider>
          <MemoryRouter initialEntries={["/checkout"]}>
            <Routes>
              <Route path="/checkout" element={<Checkout />} />
            </Routes>
          </MemoryRouter>
        </CartProvider>
      </I18nProvider>
    </QueryClientProvider>,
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

beforeEach(() => {
  window.localStorage.clear();
  window.sessionStorage.clear();
  mocks.policy = {
    mode: "paid",
    freeThresholdKwd: 0,
    sameDayEnabled: false,
    sameDayCutoffTime: "13:00",
    sameDayDays: [0, 1, 2, 3, 4, 5, 6],
  };
  mocks.nowIso = "2026-12-23T08:00:00.000Z";
  mocks.offerError = false;
  mocks.offerPending = false;
  mocks.offerRefetch.mockReset();
  mocks.confirmation = null;
  mocks.updateCoupon.mockReset();
  mocks.createOrder.mockReset();
  mocks.createOrder.mockResolvedValue({
    status: "created",
    orderId: ORDER_ID,
    orderNumber: "CM-1001",
    paymentStatus: "pending_payment",
    subtotalFils: 20000,
    discountFils: 20000,
    deliveryFeeFils: 1250,
    deliverySpeed: "next_day",
    totalFils: 1250,
  });
  mocks.createMyFatoorahPayment.mockReset();
  mocks.createMyFatoorahPayment.mockResolvedValue({
    success: true,
    order_id: ORDER_ID,
    invoice_id: "inv-1",
    payment_url: "#hosted-gateway",
  });
  mocks.saveGuestToken.mockReset();
});

describe("Checkout shipping choices & payable totals (T016, OBJ-02, OBJ-03, OBJ-04, OBJ-11)", () => {
  it("exposes accessible ShippingChoices radio group with Far-Area extra-time notice", async () => {
    const { ShippingChoices } = await import("@/components/site/ShippingChoices");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingChoices
          mode="paid"
          value="next_day"
          onChange={() => {}}
          nextDayFeeFils={1250}
          sameDayFeeFils={1500}
          sameDayEligible={false}
          sameDayReason="far"
          cutoffTime="13:00"
          far
        />
      </I18nPreview>,
    );
    expect(screen.getByRole("radiogroup")).toBeInTheDocument();
    expect(screen.getByText(/extra time/i)).toBeInTheDocument();
    expect(screen.getByText(/1\.250/)).toBeInTheDocument();
  });

  it("shows localized closed cutoff notice when sameDayReason is cutoff", async () => {
    const { ShippingChoices } = await import("@/components/site/ShippingChoices");
    render(
      <I18nPreview lang="ar" setLang={() => {}}>
        <ShippingChoices
          mode="paid"
          value="next_day"
          onChange={() => {}}
          nextDayFeeFils={1250}
          sameDayFeeFils={1500}
          sameDayEligible={false}
          sameDayReason="cutoff"
          cutoffTime="13:00"
          far={false}
        />
      </I18nPreview>,
    );
    expect(screen.getByText(/انتهى وقت التوصيل في نفس اليوم/)).toBeInTheDocument();
    expect(screen.getByText(/اخترنا التوصيل في اليوم التالي/)).toBeInTheDocument();
  });

  it("allows submitting a 100%-off coupon with paid Next Day at KD 1.250 (OBJ-11)", async () => {
    renderCheckoutWithFullDiscount();

    const payButton = screen.getByRole("button", { name: "Pay Now" });
    expect(payButton).toBeEnabled();
    expect(screen.getAllByText(/KD 1\.250/).length).toBeGreaterThanOrEqual(1);

    fireEvent.click(payButton);

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    expect(mocks.createOrder.mock.calls[0][0].expectedQuote).toEqual({
      subtotalFils: 20000,
      discountFils: 20000,
      totalFils: 1250,
      deliverySpeed: "next_day",
      deliveryFeeFils: 1250,
      shippingPolicy: mocks.policy,
      shippingArea: "Sharq",
    });
  });

  it("blocks submitting a 100%-off coupon when delivery is free (payableTotalFils === 0, OBJ-11)", () => {
    mocks.policy = {
      mode: "free_all",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };

    renderCheckoutWithFullDiscount();

    const payButton = screen.getByRole("button", { name: "Pay Now" });
    expect(payButton).toBeDisabled();
    expect(screen.getByRole("alert")).toBeInTheDocument();

    fireEvent.submit(payButton.closest("form")!);
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("blocks new order submission when useShippingOffer fails and never sends a v1 payload (P1-4)", async () => {
    mocks.offerError = true;
    renderCheckoutWithFullDiscount();

    const payButton = screen.getByRole("button", { name: "Pay Now" });
    expect(payButton).toBeDisabled();

    fireEvent.submit(payButton.closest("form")!);
    await waitFor(() => expect(mocks.createOrder).not.toHaveBeenCalled());
  });

  it("blocks new order submission when destination is unresolved and never sends a v1 payload (P1-4)", async () => {
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([CART_ITEM]));
    window.localStorage.setItem(
      "curemed.checkout.form.v1",
      JSON.stringify({
        customerName: "Waleed Mohamed",
        customerEmail: "dr.vet.waleedtam@gmail.com",
        customerPhone: "55683677",
        country: "Kuwait",
        governorate: "Capital",
        area: "Unknown Area",
        block: "1",
        street: "Arabian Gulf Street",
        building: "12",
        addressLine: "",
        notes: "",
      }),
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <CartProvider>
            <MemoryRouter initialEntries={["/checkout"]}>
              <Routes>
                <Route path="/checkout" element={<Checkout />} />
              </Routes>
            </MemoryRouter>
          </CartProvider>
        </I18nProvider>
      </QueryClientProvider>,
    );

    const payButton = screen.getByRole("button", { name: "Pay Now" });
    fireEvent.submit(payButton.closest("form")!);
    await waitFor(() => expect(mocks.createOrder).not.toHaveBeenCalled());
  });

  it("persists speed='next_day' after cutoff fallback even when Same Day window reopens (P1-5)", async () => {
    // 08:00 UTC = 11:00 Asia/Kuwait (before 13:00 cutoff)
    mocks.policy = {
      mode: "paid",
      freeThresholdKwd: 0,
      sameDayEnabled: true,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    mocks.nowIso = "2026-12-23T08:00:00.000Z";
    const view = renderCheckoutWithFullDiscount();

    const sameDayRadio = screen.getByRole("radio", { name: /Same Day/i });
    const nextDayRadio = screen.getByRole("radio", { name: /Next Day/i });
    fireEvent.click(sameDayRadio);
    expect(sameDayRadio).toBeChecked();

    // Cross cutoff: 11:00 UTC = 14:00 Asia/Kuwait (after 13:00 cutoff)
    mocks.nowIso = "2026-12-23T11:00:00.000Z";
    view.rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <I18nProvider>
          <CartProvider>
            <MemoryRouter initialEntries={["/checkout"]}>
              <Routes>
                <Route path="/checkout" element={<Checkout />} />
              </Routes>
            </MemoryRouter>
          </CartProvider>
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(nextDayRadio).toBeChecked();
    expect(screen.getByText(/closed at/i)).toBeInTheDocument();

    // Reopen next morning: 08:00 UTC = 11:00 Asia/Kuwait -> must stay on Next Day!
    mocks.nowIso = "2026-12-24T08:00:00.000Z";
    view.rerender(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <I18nProvider>
          <CartProvider>
            <MemoryRouter initialEntries={["/checkout"]}>
              <Routes>
                <Route path="/checkout" element={<Checkout />} />
              </Routes>
            </MemoryRouter>
          </CartProvider>
        </I18nProvider>
      </QueryClientProvider>,
    );
    expect(screen.getByRole("radio", { name: /Next Day/i })).toBeChecked();
    expect(screen.getByRole("radio", { name: /Same Day/i })).not.toBeChecked();
  });

  it("exposes a separate Resume Frozen Order action showing order number, speed, KD 0.000, and total even on empty cart (P1-6)", async () => {
    const frozenOrderId = "33333333-3333-4333-8333-333333333333";
    window.sessionStorage.setItem(
      "curemed.checkout.session.v1",
      JSON.stringify({
        checkoutKey: "44444444-4444-4444-8444-444444444444",
        fingerprint: "f".repeat(64),
        guestToken: "guest-token-1234567890",
        customerId: null,
        orderId: frozenOrderId,
        createdAt: Date.now(),
      }),
    );
    mocks.confirmation = {
      orderId: frozenOrderId,
      orderNumber: "CM-FROZEN-99",
      orderStatus: "pending",
      paymentMethod: "online",
      paymentStatus: "pending_payment",
      deliverySpeed: "next_day",
      deliveryFeeFils: 0,
      shippingFar: false,
      totalFils: 20000,
      items: [{ productId: CART_ITEM.productId, quantity: 2 }],
    };

    // Empty cart!
    window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([]));
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <I18nProvider>
          <CartProvider>
            <MemoryRouter initialEntries={["/checkout"]}>
              <Routes>
                <Route path="/checkout" element={<Checkout />} />
              </Routes>
            </MemoryRouter>
          </CartProvider>
        </I18nProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/CM-FROZEN-99/)).toBeInTheDocument();
    expect(screen.getByText(/KD 0\.000/)).toBeInTheDocument();
    expect(screen.getByText(/KD 20\.000/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resume/i })).toBeEnabled();
  });

  it("runs lost-response recovery BEFORE zeroTotal when offer flipped from paid to free_all (P1-9)", async () => {
    const { checkoutFingerprint } = await import("@/lib/checkoutSession");
    const paidPolicy: ShippingPolicy = {
      mode: "paid",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    const expectation = {
      speed: "next_day" as const,
      feeFils: 1250,
      policy: paidPolicy,
      area: "Sharq",
    };
    const originalKey = "55555555-5555-4555-8555-555555555555";
    const originalFingerprint = await checkoutFingerprint({
      customerId: null,
      items: [{ productId: CART_ITEM.productId, quantity: 2 }],
      couponCode: "FREE100",
      customer: {
        name: "Waleed Mohamed",
        email: "dr.vet.waleedtam@gmail.com",
        phone: "+96555683677",
        country: "Kuwait",
        governorate: "Capital",
        city: "Sharq",
        area: "Sharq",
        block: "1",
        street: "Arabian Gulf Street",
        building: "12",
        addressLine: "",
        notes: "",
      },
      language: "en",
      subtotalFils: 20000,
      discountFils: 20000,
      totalFils: 1250,
      shippingExpectation: expectation,
    });
    window.sessionStorage.setItem(
      "curemed.checkout.session.v1",
      JSON.stringify({
        checkoutKey: originalKey,
        fingerprint: originalFingerprint,
        guestToken: "guest-token-lost-response",
        customerId: null,
        shippingExpectation: expectation,
        createdAt: Date.now(),
      }),
    );

    // Current offer flipped to free_all (so current payableTotalFils === 0).
    mocks.policy = {
      mode: "free_all",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };

    renderCheckoutWithFullDiscount();

    const retryButton = screen.getByRole("button", { name: "Pay Now" });
    expect(retryButton).toBeEnabled();
    fireEvent.click(retryButton);

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    expect(mocks.createOrder.mock.calls[0][0].checkoutKey).toBe(originalKey);
  });

  it("retires session key and clears invalid coupon on quote_changed with couponInvalid: true (P1-9)", async () => {
    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "shipping_changed",
      couponInvalid: true,
      subtotalFils: 20000,
      discountFils: 0,
      deliveryFeeFils: 1250,
      deliverySpeed: "next_day",
      totalFils: 21250,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 10000 }],
      shippingPolicy: mocks.policy,
      serverTime: "2026-12-23T08:05:00.000Z",
    });

    renderCheckoutWithFullDiscount();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    const firstKey = mocks.createOrder.mock.calls[0][0].checkoutKey;
    expect(mocks.updateCoupon).toHaveBeenCalledWith(null);

    const sessionAfter = JSON.parse(window.sessionStorage.getItem("curemed.checkout.session.v1") ?? "{}");
    expect(sessionAfter.checkoutKey).not.toBe(firstKey);
  });

  it("displays Far-Area extra-delivery-time notice even in free_all mode (P2-5)", async () => {
    const { ShippingChoices } = await import("@/components/site/ShippingChoices");
    render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingChoices
          mode="free_all"
          value="next_day"
          onChange={() => {}}
          nextDayFeeFils={0}
          sameDayFeeFils={0}
          sameDayEligible={false}
          sameDayReason="mode"
          cutoffTime="13:00"
          far
        />
      </I18nPreview>,
    );
    expect(screen.getByText(/extra time/i)).toBeInTheDocument();
  });
});
