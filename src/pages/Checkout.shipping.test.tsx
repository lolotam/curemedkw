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
  gatesError: false,
  gatesRefetch: vi.fn(),
  priceVisibility: { global: false, brands: { flexitol: false } } as {
    global: boolean;
    brands: Record<string, boolean>;
  },
  confirmation: null as Record<string, unknown> | null,
  updateCoupon: vi.fn(),
  couponDiscountFils: 20000,
  appliedCoupon: {
    coupon: {
      id: "c-100",
      code: "FREE100",
      discountType: "percent",
      discountValue: 100,
      minOrderAmount: 0,
    },
    discount: 20,
  } as Record<string, unknown> | null,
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
      canCheckout: !mocks.gatesError,
      isOnHold: false,
      isLoading: false,
      isPending: false,
      isError: mocks.gatesError,
      error: mocks.gatesError ? new Error("gates_unavailable") : null,
      mode: { noticeEn: "Ordering paused" },
      refetch: mocks.gatesRefetch,
    }),
    usePriceVisibility: () => ({
      data: mocks.priceVisibility,
      isPending: false,
      isError: false,
      isSuccess: true,
      refetch: vi.fn(),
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
      applied: mocks.appliedCoupon,
      discountFils: mocks.couponDiscountFils,
      totalFils: Math.max(0, 20000 - mocks.couponDiscountFils),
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

function renderCheckoutWithFullDiscount(queryClient?: QueryClient) {
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([CART_ITEM]));
  window.localStorage.setItem(
    "curemed.checkout.form.v1",
    JSON.stringify({
      customerName: "Test Buyer",
      customerEmail: "buyer@example.test",
      customerPhone: "50000001",
      country: "Kuwait",
      governorate: "Capital",
      area: "Sharq",
      block: "1",
      street: "Test Street",
      building: "12",
      addressLine: "",
      notes: "",
    }),
  );
  const client = queryClient ?? new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return {
    queryClient: client,
    ...render(
      <QueryClientProvider client={client}>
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
    ),
  };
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
  mocks.gatesError = false;
  mocks.gatesRefetch.mockReset();
  mocks.priceVisibility = { global: false, brands: { flexitol: false } };
  mocks.confirmation = null;
  mocks.updateCoupon.mockReset();
  mocks.couponDiscountFils = 20000;
  mocks.appliedCoupon = {
    coupon: {
      id: "c-100",
      code: "FREE100",
      discountType: "percent",
      discountValue: 100,
      minOrderAmount: 0,
    },
    discount: 20,
  };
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
        customerName: "Test Buyer",
        customerEmail: "buyer@example.test",
        customerPhone: "50000001",
        country: "Kuwait",
        governorate: "Capital",
        area: "Unknown Area",
        block: "1",
        street: "Test Street",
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
      currency: "KWD",
      subtotalFils: 20000,
      discountFils: 0,
      deliveryFeeFils: 0,
      shippingFar: false,
      totalFils: 20000,
      items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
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
        name: "Test Buyer",
        email: "buyer@example.test",
        phone: "+96550000001",
        country: "Kuwait",
        governorate: "Capital",
        city: "Sharq",
        area: "Sharq",
        block: "1",
        street: "Test Street",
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

  it("keeps Resume payment enabled and shows frozen total when live cart holds a hidden brand but frozen order lines are visible (P1-5)", async () => {
    const frozenOrderId = "33333333-3333-4333-8333-333333333333";
    mocks.priceVisibility = { global: false, brands: { flexitol: false, kapiva: true } };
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
      orderNumber: "CM-FROZEN-VIS",
      orderStatus: "pending",
      paymentMethod: "online",
      paymentStatus: "pending_payment",
      currency: "KWD",
      subtotalFils: 20000,
      discountFils: 0,
      deliverySpeed: "next_day",
      deliveryFeeFils: 1250,
      shippingFar: false,
      totalFils: 21250,
      items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
    };
    window.localStorage.setItem(
      CART_STORAGE_KEY,
      JSON.stringify([{ ...CART_ITEM, productId: "99999999-9999-4999-8999-999999999999", brand: "kapiva" }]),
    );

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

    expect(await screen.findByText(/CM-FROZEN-VIS/)).toBeInTheDocument();
    expect(screen.getByText(/KD 21\.250/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resume/i })).toBeEnabled();
  });

  it.each([
    { label: "hidden brand", items: [{ productId: CART_ITEM.productId, quantity: 1, brand: "kapiva" }] },
    { label: "empty brand", items: [{ productId: CART_ITEM.productId, quantity: 1, brand: "" }] },
    { label: "unknown brand", items: [{ productId: CART_ITEM.productId, quantity: 1, brand: "mystery_brand" }] },
    { label: "zero quantity", items: [{ productId: CART_ITEM.productId, quantity: 0, brand: "flexitol" }] },
    { label: "fractional quantity", items: [{ productId: CART_ITEM.productId, quantity: 1.5, brand: "flexitol" }] },
  ])("hides frozen order amounts and disables Resume payment when frozen order has $label (P1-5)", async ({ items }) => {
    const frozenOrderId = "33333333-3333-4333-8333-333333333333";
    mocks.priceVisibility = { global: false, brands: { flexitol: false, kapiva: true } };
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
      orderNumber: "CM-FROZEN-BAD",
      orderStatus: "pending",
      paymentMethod: "online",
      paymentStatus: "pending_payment",
      currency: "KWD",
      subtotalFils: 20000,
      discountFils: 0,
      deliverySpeed: "next_day",
      deliveryFeeFils: 1250,
      shippingFar: false,
      totalFils: 21250,
      items,
    };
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

    expect(await screen.findByText(/CM-FROZEN-BAD/)).toBeInTheDocument();
    expect(screen.queryByText(/KD 21\.250/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resume/i })).toBeDisabled();
  });

  it("shows the frozen order resume panel immediately after createOrder succeeds and startPayment fails in the same visit (P1-5)", async () => {
    mocks.confirmation = {
      orderId: ORDER_ID,
      orderNumber: "CM-SAME-VISIT",
      orderStatus: "pending",
      paymentMethod: "online",
      paymentStatus: "pending_payment",
      currency: "KWD",
      subtotalFils: 20000,
      discountFils: 20000,
      deliverySpeed: "next_day",
      deliveryFeeFils: 1250,
      shippingFar: false,
      totalFils: 1250,
      items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
    };
    mocks.createMyFatoorahPayment.mockResolvedValueOnce({
      success: false,
      order_id: ORDER_ID,
      error_code: "payment_gateway_unreachable",
      error: "Unreachable",
    });

    renderCheckoutWithFullDiscount();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/CM-SAME-VISIT/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /resume/i })).toBeEnabled();
  });

  it("writes AnchoredShippingOffer shape to ['shipping-offer'] cache on quote_changed and lets a newer read win (Codex P1-2 + Sol New P1-2)", async () => {
    const deltaPolicy: ShippingPolicy = {
      mode: "free_above_threshold",
      freeThresholdKwd: 50,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "shipping_changed",
      subtotalFils: 20000,
      discountFils: 20000,
      deliveryFeeFils: 1250,
      deliverySpeed: "next_day",
      totalFils: 1250,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 10000 }],
      shippingPolicy: deltaPolicy,
      serverTime: "2026-12-23T08:05:00.000Z",
    });

    const view = renderCheckoutWithFullDiscount();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    const cached = view.queryClient.getQueryData(["shipping-offer"]) as Record<string, unknown> | undefined;
    expect(cached).toBeDefined();
    expect(cached?.shippingPolicy).toEqual(deltaPolicy);
    expect(cached).not.toHaveProperty("policy");
    expect(cached?.serverTime).toBe("2026-12-23T08:05:00.000Z");
    expect(await screen.findByText(/more to unlock free shipping/i)).toBeInTheDocument();
    expect(screen.getByText(/KD 50\.000/)).toBeInTheDocument();

    // Older server read arrives (paid at 08:02Z) -> must NOT clear serverOfferOverride.
    mocks.policy = {
      mode: "paid",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    mocks.nowIso = "2026-12-23T08:02:00.000Z";
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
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
    expect(screen.getByText(/more to unlock free shipping/i)).toBeInTheDocument();
    expect(screen.getByText(/KD 50\.000/)).toBeInTheDocument();

    // Newer server read arrives with free_all -> must override the quote_changed snapshot immediately.
    mocks.policy = {
      mode: "free_all",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    mocks.nowIso = "2026-12-23T08:10:00.000Z";
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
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

    // In free_all with 100% coupon, payableTotalFils === 0 -> submit button becomes disabled immediately.
    await waitFor(() => expect(screen.getByRole("button", { name: /Confirm new total|Pay Now/i })).toBeDisabled());
  });

  it("blocks submission when prices are hidden even with a matching lost-response session (Sol P1-3)", async () => {
    const { checkoutFingerprint } = await import("@/lib/checkoutSession");
    const expectation = {
      speed: "next_day" as const,
      feeFils: 1250,
      policy: mocks.policy,
      area: "Sharq",
    };
    const fp = await checkoutFingerprint({
      customerId: null,
      items: [{ productId: CART_ITEM.productId, quantity: 2 }],
      couponCode: "FREE100",
      customer: {
        name: "Test Buyer",
        email: "buyer@example.test",
        phone: "+96550000001",
        country: "Kuwait",
        governorate: "Capital",
        city: "Sharq",
        area: "Sharq",
        block: "1",
        street: "Test Street",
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
        checkoutKey: "55555555-5555-4555-8555-555555555555",
        fingerprint: fp,
        guestToken: "guest-token-hidden-price",
        customerId: null,
        shippingExpectation: expectation,
        createdAt: Date.now(),
      }),
    );
    mocks.priceVisibility = { global: true, brands: { flexitol: false } };

    renderCheckoutWithFullDiscount();
    const form = screen.getByRole("button", { name: "Pay Now" }).closest("form")!;
    fireEvent.submit(form);

    await waitFor(() => expect(mocks.createOrder).not.toHaveBeenCalled());
  });

  it("shows Try again button on empty cart when gates.isError is true (Sol P1-3)", () => {
    mocks.gatesError = true;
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

    const retryBtn = screen.getByRole("button", { name: /try again/i });
    expect(retryBtn).toBeInTheDocument();
    fireEvent.click(retryBtn);
    expect(mocks.gatesRefetch).toHaveBeenCalledTimes(1);
  });

  it("re-checks Same Day eligibility against live monotonic clock on submit and falls back to next_day without calling createOrder (Sol P1-4)", async () => {
    let fakePerfNow = 1000;
    const perfSpy = vi.spyOn(performance, "now").mockImplementation(() => fakePerfNow);
    try {
      mocks.policy = {
        mode: "paid",
        freeThresholdKwd: 0,
        sameDayEnabled: true,
        sameDayCutoffTime: "13:00",
        sameDayDays: [0, 1, 2, 3, 4, 5, 6],
      };
      // 09:55 UTC = 12:55 Kuwait (5 minutes before 13:00 cutoff).
      mocks.nowIso = "2026-12-23T09:55:00.000Z";
      renderCheckoutWithFullDiscount();

      const sameDayRadio = screen.getByRole("radio", { name: /Same Day/i });
      fireEvent.click(sameDayRadio);
      expect(sameDayRadio).toBeChecked();

      // Advance monotonic clock by 10 minutes -> 13:05 Kuwait without rerendering offer.
      fakePerfNow += 10 * 60 * 1000;
      fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

      await waitFor(() => expect(screen.getByRole("radio", { name: /Next Day/i })).toBeChecked());
      expect(screen.getByText(/Delivery options changed\. Review the total and confirm again\./i)).toBeInTheDocument();
      expect(mocks.createOrder).not.toHaveBeenCalled();
    } finally {
      perfSpy.mockRestore();
    }
  });

  it("recovers a v1 session after switching from free_all to paid with product net total and does not retry on checkout_superseded (Sol P1-6)", async () => {
    const { checkoutFingerprint } = await import("@/lib/checkoutSession");
    const { CheckoutOrderError } = await import("@/lib/db");
    mocks.appliedCoupon = null;
    mocks.couponDiscountFils = 0;

    const originalKey = "66666666-6666-4666-8666-666666666666";
    const v1Fingerprint = await checkoutFingerprint({
      customerId: null,
      items: [{ productId: CART_ITEM.productId, quantity: 2 }],
      couponCode: null,
      customer: {
        name: "Test Buyer",
        email: "buyer@example.test",
        phone: "+96550000001",
        country: "Kuwait",
        governorate: "Capital",
        city: "Sharq",
        area: "Sharq",
        block: "1",
        street: "Test Street",
        building: "12",
        addressLine: "",
        notes: "",
      },
      language: "en",
      subtotalFils: 20000,
      discountFils: 0,
      totalFils: 20000,
    });
    window.sessionStorage.setItem(
      "curemed.checkout.session.v1",
      JSON.stringify({
        checkoutKey: originalKey,
        fingerprint: v1Fingerprint,
        guestToken: "guest-token-v1-recovery",
        customerId: null,
        createdAt: Date.now(),
      }),
    );

    // Store switched to paid (1.250 KD next_day fee).
    mocks.policy = {
      mode: "paid",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    mocks.createOrder.mockRejectedValueOnce(new CheckoutOrderError("checkout_superseded"));

    renderCheckoutWithFullDiscount();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    expect(mocks.createOrder.mock.calls[0][0].checkoutKey).toBe(originalKey);
    expect(mocks.createOrder.mock.calls[0][0].expectedQuote.totalFils).toBe(20000);
    // Must not auto-retry with a new key on checkout_superseded.
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);
  });

  it("never calls createMyFatoorahPayment when a v2 created reply misses delivery fields or mismatches totalFils (Sol New P1-3)", async () => {
    const badReplies = [
      {
        status: "created",
        orderId: ORDER_ID,
        orderNumber: "CM-BAD-1",
        paymentStatus: "pending_payment",
        subtotalFils: 20000,
        discountFils: 20000,
        totalFils: 1250,
      },
      {
        status: "created",
        orderId: ORDER_ID,
        orderNumber: "CM-BAD-2",
        paymentStatus: "pending_payment",
        subtotalFils: 20000,
        discountFils: 20000,
        deliverySpeed: "next_day",
        deliveryFeeFils: 1250,
        totalFils: 9999,
      },
    ];

    for (const badReply of badReplies) {
      mocks.createOrder.mockReset();
      mocks.createMyFatoorahPayment.mockReset();
      mocks.createOrder.mockResolvedValueOnce(badReply);

      const view = renderCheckoutWithFullDiscount();
      fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

      await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
      expect(mocks.createMyFatoorahPayment).not.toHaveBeenCalled();
      view.unmount();
    }
  });

  it("preserves shippingExpectation when auto-retrying after checkout_key_expired and recovers key2 after offer flips to free_all (R3-03)", async () => {
    const { CheckoutOrderError } = await import("@/lib/db");
    const paidPolicy: ShippingPolicy = {
      mode: "paid",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    mocks.policy = paidPolicy;
    mocks.createOrder
      .mockRejectedValueOnce(new CheckoutOrderError("checkout_key_expired"))
      .mockRejectedValueOnce(new Error("network lost"));

    const view = renderCheckoutWithFullDiscount();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(2));
    const key1 = mocks.createOrder.mock.calls[0][0].checkoutKey;
    const key2 = mocks.createOrder.mock.calls[1][0].checkoutKey;
    expect(key2).not.toBe(key1);

    const saved = JSON.parse(window.sessionStorage.getItem("curemed.checkout.session.v1") ?? "{}");
    expect(saved.checkoutKey).toBe(key2);
    expect(saved.shippingExpectation).toEqual({
      speed: "next_day",
      feeFils: 1250,
      policy: paidPolicy,
      area: "Sharq",
    });

    // Live offer flips to free_all -> retry must still recover key2 with the original v2 quote.
    mocks.policy = {
      mode: "free_all",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    view.rerender(
      <QueryClientProvider client={view.queryClient}>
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

    const retryButton = screen.getByRole("button", { name: "Pay Now" });
    await waitFor(() => expect(retryButton).toBeEnabled());
    fireEvent.click(retryButton);

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(3));
    expect(mocks.createOrder.mock.calls[2][0].checkoutKey).toBe(key2);
    expect(mocks.createOrder.mock.calls[2][0].expectedQuote).toMatchObject({
      deliverySpeed: "next_day",
      deliveryFeeFils: 1250,
      shippingPolicy: paidPolicy,
    });
  });

  it.each([
    {
      label: "totalFils is 0 despite non-zero subtotal and deliveryFee",
      confirmation: {
        orderId: "33333333-3333-4333-8333-333333333333",
        orderNumber: "CM-FROZEN-ZERO",
        orderStatus: "pending",
        paymentMethod: "online",
        paymentStatus: "pending_payment",
        currency: "KWD",
        subtotalFils: 20000,
        discountFils: 0,
        deliverySpeed: "next_day",
        deliveryFeeFils: 1250,
        shippingFar: false,
        totalFils: 0,
        items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
      },
    },
    {
      label: "subtotalFils and discountFils are missing",
      confirmation: {
        orderId: "33333333-3333-4333-8333-333333333333",
        orderNumber: "CM-FROZEN-INCOMPLETE",
        orderStatus: "pending",
        paymentMethod: "online",
        paymentStatus: "pending_payment",
        deliverySpeed: "next_day",
        deliveryFeeFils: 1250,
        shippingFar: false,
        totalFils: 21250,
        items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
      },
    },
  ])("hides bogus KD 0.000 and blocks Resume payment when confirmation is malformed: $label (R3-04)", async ({ confirmation }) => {
    window.sessionStorage.setItem(
      "curemed.checkout.session.v1",
      JSON.stringify({
        checkoutKey: "44444444-4444-4444-8444-444444444444",
        fingerprint: "f".repeat(64),
        guestToken: "guest-token-1234567890",
        customerId: null,
        orderId: confirmation.orderId,
        createdAt: Date.now(),
      }),
    );
    mocks.confirmation = confirmation;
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

    expect(screen.queryByText(/KD 0\.000/)).not.toBeInTheDocument();
    const resumeBtn = screen.queryByRole("button", { name: /resume/i });
    if (resumeBtn) {
      expect(resumeBtn).toBeDisabled();
    }
  });

  it.each([
    { label: "fresh confirmation returns null", fresh: null },
    {
      label: "fresh confirmation has different totalFils",
      fresh: {
        orderId: "33333333-3333-4333-8333-333333333333",
        orderNumber: "CM-FROZEN-RESUME-CHECK",
        orderStatus: "pending",
        paymentMethod: "online",
        paymentStatus: "pending_payment",
        currency: "KWD",
        subtotalFils: 20000,
        discountFils: 0,
        deliverySpeed: "next_day",
        deliveryFeeFils: 1250,
        shippingFar: false,
        totalFils: 19000,
        items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
      },
    },
    {
      label: "fresh confirmation is arithmetically valid but differs from displayed total",
      fresh: {
        orderId: "33333333-3333-4333-8333-333333333333",
        orderNumber: "CM-FROZEN-RESUME-CHECK",
        orderStatus: "pending",
        paymentMethod: "online",
        paymentStatus: "pending_payment",
        currency: "KWD",
        subtotalFils: 18000,
        discountFils: 0,
        deliverySpeed: "next_day",
        deliveryFeeFils: 1250,
        shippingFar: false,
        totalFils: 19250,
        items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
      },
    },
  ])("refuses Resume payment without calling MyFatoorah when $label (R3-04)", async ({ fresh }) => {
    const db = await import("@/lib/db");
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
      orderNumber: "CM-FROZEN-RESUME-CHECK",
      orderStatus: "pending",
      paymentMethod: "online",
      paymentStatus: "pending_payment",
      currency: "KWD",
      subtotalFils: 20000,
      discountFils: 0,
      deliverySpeed: "next_day",
      deliveryFeeFils: 1250,
      shippingFar: false,
      totalFils: 21250,
      items: [{ productId: CART_ITEM.productId, quantity: 2, brand: "flexitol" }],
    };
    vi.mocked(db.fetchCheckoutConfirmation).mockResolvedValueOnce(fresh as never);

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

    const resumeBtn = await screen.findByRole("button", { name: /resume/i });
    expect(resumeBtn).toBeEnabled();
    fireEvent.click(resumeBtn);

    await waitFor(() => expect(db.fetchCheckoutConfirmation).toHaveBeenCalled());
    expect(mocks.createMyFatoorahPayment).not.toHaveBeenCalled();
  });

  it("enforces sub-millisecond serverTime ordering between live offer and quote_changed (R3-05)", async () => {
    const freeAllPolicy: ShippingPolicy = {
      mode: "free_all",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    const thresholdPolicy: ShippingPolicy = {
      mode: "free_above_threshold",
      freeThresholdKwd: 50,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };
    const paidPolicy: ShippingPolicy = {
      mode: "paid",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    };

    // 1) Reverse order inside the same millisecond:
    //    Newer live offer (.123900Z, free_all) is already cached when an older
    //    quote_changed (.123100Z, free_above_threshold 50) arrives.
    const reverseClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    reverseClient.setQueryData(["shipping-offer"], {
      shippingPolicy: freeAllPolicy,
      serverTime: "2026-12-23T08:05:00.123900Z",
      receivedPerfMs: 0,
    });
    mocks.policy = freeAllPolicy;
    mocks.nowIso = "2026-12-23T08:05:00.123900Z";
    mocks.appliedCoupon = null;
    mocks.couponDiscountFils = 0;

    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "shipping_changed",
      subtotalFils: 20000,
      discountFils: 0,
      deliveryFeeFils: 1250,
      deliverySpeed: "next_day",
      totalFils: 21250,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 10000 }],
      shippingPolicy: thresholdPolicy,
      serverTime: "2026-12-23T08:05:00.123100Z",
    });

    const reverseView = renderCheckoutWithFullDiscount(reverseClient);
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    const cachedAfterReverse = reverseClient.getQueryData(["shipping-offer"]) as Record<string, unknown> | undefined;
    expect(cachedAfterReverse?.serverTime).toBe("2026-12-23T08:05:00.123900Z");
    expect(cachedAfterReverse?.shippingPolicy).toEqual(freeAllPolicy);
    expect(screen.queryByText(/Add KD 50\.000 more to unlock free shipping/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/more to unlock free shipping/i)).not.toBeInTheDocument();
    reverseView.unmount();

    // 2) Forward order inside the same millisecond:
    //    quote_changed sets .123100Z (free_above_threshold 50), then a newer live
    //    read at .123900Z (free_all) arrives -> must override immediately.
    mocks.createOrder.mockReset();
    mocks.appliedCoupon = {
      coupon: {
        id: "c-100",
        code: "FREE100",
        discountType: "percent",
        discountValue: 100,
        minOrderAmount: 0,
      },
      discount: 20,
    };
    mocks.couponDiscountFils = 20000;
    mocks.policy = paidPolicy;
    mocks.nowIso = "2026-12-23T08:05:00.123000Z";

    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "shipping_changed",
      subtotalFils: 20000,
      discountFils: 20000,
      deliveryFeeFils: 1250,
      deliverySpeed: "next_day",
      totalFils: 1250,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 10000 }],
      shippingPolicy: thresholdPolicy,
      serverTime: "2026-12-23T08:05:00.123100Z",
    });

    const forwardView = renderCheckoutWithFullDiscount();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/more to unlock free shipping/i)).toBeInTheDocument();

    mocks.policy = freeAllPolicy;
    mocks.nowIso = "2026-12-23T08:05:00.123900Z";
    forwardView.rerender(
      <QueryClientProvider client={forwardView.queryClient}>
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

    await waitFor(() => expect(screen.getByRole("button", { name: /Confirm new total|Pay Now/i })).toBeDisabled());
    expect(screen.queryByText(/more to unlock free shipping/i)).not.toBeInTheDocument();
  });
});
