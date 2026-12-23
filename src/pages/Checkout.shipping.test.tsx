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
      isPending: false,
      isError: false,
      mode: { noticeEn: "Ordering paused" },
    }),
    usePriceVisibility: () => ({
      data: { global: true, brands: { flexitol: true } },
      isPending: false,
      isError: false,
      isSuccess: true,
    }),
    useSiteSetting: () => ({ data: "default", isPending: false, isError: false }),
    useCreateOrder: () => ({ mutateAsync: mocks.createOrder, isPending: false }),
    useProfile: () => ({ data: null }),
  };
});

vi.mock("@/lib/useShippingOffer", () => ({
  useShippingOffer: () => ({
    policy: mocks.policy,
    serverTime: "2026-12-23T08:00:00.000Z",
    skewMs: 0,
    now: new Date("2026-12-23T08:00:00.000Z"),
    isPending: false,
    isError: false,
    error: null,
    refetch: vi.fn(),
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
      updateCoupon: vi.fn(),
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
});
