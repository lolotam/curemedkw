import type { ReactNode } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useParams } from "react-router-dom";
import { toast } from "sonner";
import { CartProvider, type CartItem } from "@/lib/cart";
import { I18nProvider } from "@/lib/i18n";
import { DEFAULT_SHIPPING_POLICY } from "@/lib/shippingPolicy";
import Checkout from "@/pages/Checkout";

const mocks = vi.hoisted(() => ({
  design: "default",
  canCheckout: true,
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
      showCart: true, canCheckout: mocks.canCheckout, isPending: false, isError: false,
      mode: { noticeEn: "Ordering paused" },
    }),
    usePriceVisibility: () => ({
      data: { global: false, brands: { flexitol: false } },
      isPending: false,
      isError: false,
      isSuccess: true,
      error: null,
      refetch: vi.fn(),
    }),
    useSiteSetting: (key: string) => ({ data: key === "branding_checkout_page_style" ? mocks.design : "default", isPending: false }),
    useCreateOrder: () => ({ mutateAsync: mocks.createOrder, isPending: false }),
    useProfile: () => ({ data: null }),
  };
});

vi.mock("@/lib/useShippingOffer", () => ({
  useShippingOffer: () => ({
    policy: DEFAULT_SHIPPING_POLICY,
    serverTime: "2026-12-23T08:00:00.000Z",
    skewMs: 0,
    now: new Date("2026-12-23T08:00:00.000Z"),
    isPending: false,
    isError: false,
    isFetching: false,
    error: null,
    refetch: vi.fn(),
  }),
}));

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
    rpc: vi.fn(async (name: string) => {
      if (name === "get_shipping_offer") {
        return {
          data: {
            shipping_policy: DEFAULT_SHIPPING_POLICY,
            server_time: "2026-12-23T08:00:00.000Z",
          },
          error: null,
        };
      }
      return { data: null, error: null };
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

function ConfirmedRoute() {
  const { id } = useParams();
  return <p>Confirmed route {id}</p>;
}

function renderCheckout() {
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([CART_ITEM]));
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
              <Route path="/order-confirmation/:id" element={<ConfirmedRoute />} />
            </Routes>
          </MemoryRouter>
        </CartProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function fillRequiredCheckoutForm(container: HTMLElement, phone = "50000001") {
  const inputs = container.querySelectorAll("input");
  fireEvent.change(inputs[0], { target: { value: "Test Buyer" } });
  fireEvent.change(inputs[1], { target: { value: "buyer@example.test" } });
  fireEvent.change(inputs[2], { target: { value: phone } });

  const selects = container.querySelectorAll("select");
  fireEvent.change(selects[1], { target: { value: "Capital" } });
  fireEvent.change(selects[2], { target: { value: "Sharq" } });

  fireEvent.change(inputs[3], { target: { value: "1" } });
  fireEvent.change(inputs[4], { target: { value: "Arabian Gulf Street" } });
  fireEvent.change(screen.getByLabelText(/Building \/ House/), { target: { value: "12" } });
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
  mocks.design = "default";
  mocks.canCheckout = true;
  mocks.createOrder.mockReset();
  mocks.createOrder.mockResolvedValue({
    status: "created",
    orderId: ORDER_ID,
    orderNumber: "CM-1001",
    paymentStatus: "pending_payment",
    subtotalFils: 20000,
    discountFils: 0,
    deliverySpeed: "next_day",
    deliveryFeeFils: 0,
    totalFils: 20000,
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

describe("Checkout cart summary & atomic RPC contract", () => {
  it("links back to the storefront", () => {
    renderCheckout();

    expect(screen.getByRole("link", { name: "Continue shopping" })).toHaveAttribute(
      "href",
      "/curemed",
    );
  });

  it("clears every item from the summary", async () => {
    renderCheckout();

    fireEvent.click(screen.getByRole("button", { name: "Clear cart" }));

    await waitFor(() => {
      expect(screen.queryByText("Test product")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Clear cart" })).not.toBeInTheDocument();
    });
  });

  it("does not show the redundant edit-cart hint", () => {
    renderCheckout();

    expect(screen.queryByText("Edit your cart")).not.toBeInTheDocument();
  });

  it("keeps cart items while redirecting and passes null payment method for hosted invoice", async () => {
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
    expect(mocks.createMyFatoorahPayment).toHaveBeenCalledWith(
      ORDER_ID,
      null,
      expect.any(String),
    );
    expect(mocks.saveGuestToken).toHaveBeenCalledWith(ORDER_ID, expect.any(String));
    expect(JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) ?? "[]")).toEqual([CART_ITEM]);
  });

  it("sends only productId/quantity without client unitPrice or discountAmount authority", async () => {
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container, "50000001");

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    const arg = mocks.createOrder.mock.calls[0][0];
    expect(arg.customer).toEqual(
      expect.objectContaining({
        phone: "+96550000001",
        governorate: "Capital",
        city: "Sharq",
        area: "Sharq",
        building: "12",
      }),
    );
    expect(arg.items).toEqual([{ productId: CART_ITEM.productId, quantity: 2 }]);
    expect(arg.items[0]).not.toHaveProperty("unitPrice");
    expect(arg).not.toHaveProperty("discountAmount");
    expect(arg.expectedQuote).toEqual({
      subtotalFils: 20000,
      discountFils: 0,
      totalFils: 20000,
      deliverySpeed: "next_day",
      deliveryFeeFils: 0,
      shippingPolicy: DEFAULT_SHIPPING_POLICY,
      shippingArea: "Sharq",
    });
    expect(typeof arg.paymentSessionToken).toBe("string");
    expect(arg.paymentSessionToken.length).toBeGreaterThanOrEqual(16);
    expect(arg).not.toHaveProperty("paymentSessionTokenHash");
  });

  it.each([
    { area: "Salmiya", building: "12", error: "Please select an area in your chosen governorate." },
    { area: "Sharq", building: "  ", error: "Please enter your building or house number." },
  ])("rejects a saved Kuwait address with area $area and building '$building'", ({ area, building, error }) => {
    const showError = vi.spyOn(toast, "error").mockImplementation(() => undefined);
    try {
      window.localStorage.setItem("curemed.checkout.form.v1", JSON.stringify({
        customerName: "Test buyer", customerEmail: "buyer@example.test", customerPhone: "50000001",
        country: "Kuwait", governorate: "Capital", area, block: "1", street: "Test Street", building,
      }));
      renderCheckout();

      fireEvent.submit(screen.getByRole("button", { name: "Pay Now" }).closest("form")!);

      expect(showError).toHaveBeenCalledWith(error);
      expect(mocks.createOrder).not.toHaveBeenCalled();
      expect(mocks.createMyFatoorahPayment).not.toHaveBeenCalled();
    } finally {
      showError.mockRestore();
    }
  });

  it("keeps the governorate as city and building optional outside Kuwait", async () => {
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);
    const [country, governorate, area] = screen.getAllByRole("combobox");
    fireEvent.change(country, { target: { value: "Bahrain" } });
    fireEvent.change(governorate, { target: { value: "Capital" } });
    fireEvent.change(area, { target: { value: "Manama" } });
    const building = screen.getByLabelText(/Building \/ House/);
    fireEvent.change(building, { target: { value: "" } });
    expect(building).not.toBeRequired();

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      customer: expect.objectContaining({
        country: "Bahrain", governorate: "Capital", city: "Capital", area: "Manama", building: "",
      }),
      expectedQuote: {
        subtotalFils: 20000,
        discountFils: 0,
        totalFils: 20000,
        deliverySpeed: "next_day",
        deliveryFeeFils: 0,
        shippingPolicy: DEFAULT_SHIPPING_POLICY,
        shippingArea: "Manama",
      },
    })));
  });

  it("blocks zero-total online checkout when coupon covers 100%", async () => {
    const showError = vi.spyOn(toast, "error").mockImplementation(() => undefined);
    try {
      sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
        coupon: {
          id: "c-free", code: "FREE100", discountType: "percent", discountValue: 100,
          minOrderAmount: 0, maxUses: null, usedCount: 0, expiresAt: null, isActive: true, createdAt: "",
        },
        discount: 20,
      }));
      const { container } = renderCheckout();
      fillRequiredCheckoutForm(container);

      const payButton = screen.getByRole("button", { name: "Pay Now" });
      expect(payButton).toBeDisabled();
      fireEvent.submit(payButton.closest("form")!);
      expect(mocks.createOrder).not.toHaveBeenCalled();
      expect(mocks.createMyFatoorahPayment).not.toHaveBeenCalled();
      await waitFor(() => expect(showError).toHaveBeenCalled());
    } finally {
      showError.mockRestore();
    }
  });

  it("prevents double-submit with an immediate ref lock and disables controls in-flight", async () => {
    let resolveCreate!: (value: unknown) => void;
    mocks.createOrder.mockReturnValue(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);

    const form = screen.getByRole("button", { name: "Pay Now" }).closest("form")!;
    fireEvent.submit(form);
    fireEvent.submit(form);

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: /Creating payment/i })).toBeDisabled();

    await act(async () => {
      resolveCreate({
        status: "created",
        orderId: ORDER_ID,
        orderNumber: "CM-1001",
        paymentStatus: "pending_payment",
        subtotalFils: 20000,
        discountFils: 0,
        deliverySpeed: "next_day",
        deliveryFeeFils: 0,
        totalFils: 20000,
      });
    });
    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
  });

  it("reuses the same checkoutKey and guestToken on retry after payment failure", async () => {
    mocks.createMyFatoorahPayment
      .mockResolvedValueOnce({
        success: false,
        order_id: ORDER_ID,
        error_code: "payment_gateway_unreachable",
        error: "Unreachable",
      })
      .mockResolvedValueOnce({
        success: true,
        order_id: ORDER_ID,
        invoice_id: "inv-1",
        payment_url: "#hosted-gateway",
      });

    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));

    mocks.createOrder.mockResolvedValueOnce({
      status: "reused",
      orderId: ORDER_ID,
      orderNumber: "CM-1001",
      paymentStatus: "pending_payment",
      subtotalFils: 20000,
      discountFils: 0,
      deliverySpeed: "next_day",
      deliveryFeeFils: 0,
      totalFils: 20000,
    });

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(2));

    expect(mocks.createOrder.mock.calls[0][0].checkoutKey).toBe(mocks.createOrder.mock.calls[1][0].checkoutKey);
    expect(typeof mocks.createOrder.mock.calls[0][0].paymentSessionToken).toBe("string");
    expect(mocks.createOrder.mock.calls[0][0].paymentSessionToken.length).toBeGreaterThanOrEqual(16);
    expect(mocks.createOrder.mock.calls[0][0].paymentSessionToken).toBe(mocks.createOrder.mock.calls[1][0].paymentSessionToken);
  });

  it("rotates checkoutKey when customer edits address after an unpaid attempt", async () => {
    mocks.createMyFatoorahPayment.mockResolvedValueOnce({
      success: false,
      order_id: ORDER_ID,
      error_code: "payment_gateway_unreachable",
    });

    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));

    fireEvent.change(screen.getByLabelText(/Building \/ House/), { target: { value: "99" } });
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(2));

    expect(mocks.createOrder.mock.calls[1][0].checkoutKey).not.toBe(mocks.createOrder.mock.calls[0][0].checkoutKey);
  });

  it("syncs unit prices and waits for re-confirmation on quote_changed", async () => {
    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "price_changed",
      subtotalFils: 24000,
      discountFils: 0,
      totalFils: 24000,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 12000 }],
    });

    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
    expect(mocks.createMyFatoorahPayment).not.toHaveBeenCalled();

    const stored = JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) ?? "[]");
    expect(stored[0].price).toBe(12);
  });

  it("navigates to order confirmation on verification_pending from createMyFatoorahPayment without toast.error", async () => {
    const showError = vi.spyOn(toast, "error").mockImplementation(() => undefined);
    try {
      mocks.createMyFatoorahPayment.mockResolvedValueOnce({
        success: false,
        order_id: ORDER_ID,
        error_code: "verification_pending",
        error: "Verification pending",
      });

      const { container } = renderCheckout();
      fillRequiredCheckoutForm(container);
      fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

      await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(screen.getByText(`Confirmed route ${ORDER_ID}`)).toBeVisible());
      expect(showError).not.toHaveBeenCalled();
    } finally {
      showError.mockRestore();
    }
  });

  it("unlocks submitLock, submitting and redirecting on pageshow (bfcache persisted and while redirecting)", async () => {
    let resolveCreate!: (value: unknown) => void;
    mocks.createOrder.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /Creating payment/i })).toBeDisabled());

    // bfcache restore (persisted: true) unlocks immediately
    act(() => {
      const evt = new Event("pageshow");
      Object.defineProperty(evt, "persisted", { value: true });
      window.dispatchEvent(evt);
    });

    await waitFor(() => expect(screen.getByRole("button", { name: "Pay Now" })).toBeEnabled());

    // Resolve first create so redirecting triggers and test non-persisted pageshow while redirecting
    await act(async () => {
      resolveCreate({
        status: "created",
        orderId: ORDER_ID,
        orderNumber: "CM-1001",
        paymentStatus: "pending_payment",
        subtotalFils: 20000,
        discountFils: 0,
        deliverySpeed: "next_day",
        deliveryFeeFils: 0,
        totalFils: 20000,
      });
    });
    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
    act(() => {
      const evt = new Event("pageshow");
      Object.defineProperty(evt, "persisted", { value: false });
      window.dispatchEvent(evt);
    });
    await waitFor(() => expect(screen.getByRole("button", { name: "Pay Now" })).toBeEnabled());
  });

  it("on quote_changed price_changed drops cached coupon if its discount disagrees, and keeps it when unchanged", async () => {
    // Case 1: Active coupon terms were edited on server (10% of 24.000 = 2.400, server sent 1.200)
    sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
      coupon: {
        id: "c-edit", code: "SAVE10", discountType: "percent", discountValue: 10,
        minOrderAmount: 0, maxUses: null, usedCount: 0, expiresAt: null, isActive: true,
        description: "", createdAt: "", updatedAt: "",
      },
      discount: 2,
    }));
    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "price_changed",
      subtotalFils: 24000,
      discountFils: 1200,
      totalFils: 22800,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 12000 }],
    });

    const showError = vi.spyOn(toast, "error").mockImplementation(() => undefined);
    try {
      const first = renderCheckout();
      fillRequiredCheckoutForm(first.container);
      fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
      await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));
      await waitFor(() => expect(sessionStorage.getItem("curemed.appliedCoupon")).toBeNull());
      expect(showError).toHaveBeenCalledWith(
        "Prices changed since this cart was built, and the coupon no longer applies, so it was removed. The totals were updated — please review them before you pay.",
      );
      expect(screen.getByRole("status")).toHaveTextContent(
        "Prices changed since this cart was built, and the coupon no longer applies, so it was removed.",
      );
      first.unmount();
    } finally {
      showError.mockRestore();
    }

    // Case 2: Only product price changed; coupon discount matches 10% of 24.000 = 2.400 -> kept
    window.localStorage.clear();
    sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
      coupon: {
        id: "c-ok", code: "SAVE10", discountType: "percent", discountValue: 10,
        minOrderAmount: 0, maxUses: null, usedCount: 0, expiresAt: null, isActive: true,
        description: "", createdAt: "", updatedAt: "",
      },
      discount: 2,
    }));
    mocks.createOrder.mockResolvedValueOnce({
      status: "quote_changed",
      reason: "price_changed",
      subtotalFils: 24000,
      discountFils: 2400,
      totalFils: 21600,
      items: [{ productId: CART_ITEM.productId, unitPriceFils: 12000 }],
    });

    const second = renderCheckout();
    fillRequiredCheckoutForm(second.container);
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(2));
    expect(sessionStorage.getItem("curemed.appliedCoupon")).not.toBeNull();
  });
});

describe("Selectable checkout designs", () => {
  it("shows the hold and keeps the payment action disabled", () => {
    mocks.design = "coast";
    mocks.canCheckout = false;
    renderCheckout();
    expect(screen.getByText("Ordering paused")).toBeVisible();
    expect(screen.getByRole("button", { name: "Pay Now" })).toBeDisabled();
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it("removes a cart coupon without submitting a completed checkout form and formats 3 decimals", () => {
    mocks.design = "coast";
    sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
      coupon: {
        id: "c-test", code: "TEST", discountType: "percent", discountValue: 10,
        minOrderAmount: 10, maxUses: null, usedCount: 0, expiresAt: null, isActive: true, createdAt: "",
      },
      discount: 2,
    }));
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);
    expect(container.querySelector(".order-total")).toHaveTextContent("KD 18.000");
    fireEvent.click(screen.getByRole("button", { name: "Remove TEST" }));
    expect(sessionStorage.getItem("curemed.appliedCoupon")).toBeNull();
    expect(container.querySelector(".order-total")).toHaveTextContent("KD 20.000");
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it.each(["coast", "oasis", "express"])("keeps hosted checkout behavior and disables controls in-flight for %s", async design => {
    mocks.design = design;
    let resolveCreate!: (value: unknown) => void;
    mocks.createOrder.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveCreate = resolve;
      }),
    );
    const { container } = renderCheckout();
    expect(container.querySelector(".order-view")).toHaveAttribute("data-design", design);
    const guided = design !== "coast";
    const next = () => fireEvent.click(screen.getByRole("button", { name: /^Next/ }));
    if (guided) {
      next();
      expect(screen.getByLabelText(/Full name/i)).toBeRequired();
      expect(screen.queryByRole("button", { name: "Pay Now" })).not.toBeInTheDocument();
    }
    const fill = (field: string, value: string) =>
      fireEvent.change(container.querySelector("#checkout-" + field)!, { target: { value } });
    fill("fullName", "Test buyer");
    fill("email", "buyer@example.test");
    fill("phone", "50000001");
    if (guided) next();
    fill("governorate", "Capital");
    fill("area", "Sharq");
    fill("block", "1");
    fill("street", "Test Street");
    fill("building", "12");
    if (guided) {
      next();
      fireEvent.click(screen.getByRole("button", { name: /contact/i }));
      expect(screen.getByLabelText(/Full name/i)).toHaveValue("Test buyer");
      next();
      expect(screen.getByLabelText(/Building/)).toHaveValue("12");
      next();
    }
    expect(mocks.createOrder).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));
    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledTimes(1));

    // Controls in OrderItems / OrderSummary / CouponInput must be disabled while submitting
    expect(screen.getByRole("button", { name: /Increase quantity/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: /Remove item/ })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear cart" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: /Promo code/i })).toBeDisabled();

    await act(async () => {
      resolveCreate({
        status: "created",
        orderId: ORDER_ID,
        orderNumber: "CM-1001",
        paymentStatus: "pending_payment",
        subtotalFils: 20000,
        discountFils: 0,
        deliverySpeed: "next_day",
        deliveryFeeFils: 0,
        totalFils: 20000,
      });
    });

    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
    expect(mocks.createMyFatoorahPayment).toHaveBeenCalledWith(ORDER_ID, null, expect.any(String));
    expect(mocks.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      customer: expect.objectContaining({
        phone: "+96550000001", city: "Sharq", area: "Sharq", building: "12",
      }),
      items: [{ productId: CART_ITEM.productId, quantity: 2 }],
      expectedQuote: {
        subtotalFils: 20000,
        discountFils: 0,
        totalFils: 20000,
        deliverySpeed: "next_day",
        deliveryFeeFils: 0,
        shippingPolicy: DEFAULT_SHIPPING_POLICY,
        shippingArea: "Sharq",
      },
    }));
  });
});
