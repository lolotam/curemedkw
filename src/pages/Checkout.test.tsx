import type { ReactNode } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { toast } from "sonner";
import { CartProvider, type CartItem } from "@/lib/cart";
import { I18nProvider } from "@/lib/i18n";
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
      showCart: true, canCheckout: mocks.canCheckout, mode: { noticeEn: "Ordering paused" },
    }),
    useSiteSetting: (key: string) => ({ data: key === "branding_checkout_page_style" ? mocks.design : "default" }),
    useCreateOrder: () => ({ mutateAsync: mocks.createOrder, isPending: false }),
    useProfile: () => ({ data: null }),
  };
});

vi.mock("@/lib/payment", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/payment")>();
  return {
    ...actual,
    sha256Hex: vi.fn(async () => "payment-token-hash"),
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
const CART_ITEM: CartItem = {
  productId: "product-1",
  name: "Test product",
  nameAr: "منتج اختباري",
  brand: "flexitol",
  image: "/test-product.webp",
  price: 10,
  quantity: 2,
};

function renderCheckout() {
  window.localStorage.setItem(CART_STORAGE_KEY, JSON.stringify([CART_ITEM]));
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });

  return render(
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <CartProvider>
          <MemoryRouter>
            <Checkout />
          </MemoryRouter>
        </CartProvider>
      </I18nProvider>
    </QueryClientProvider>,
  );
}

function fillRequiredCheckoutForm(container: HTMLElement, phone = "55683677") {
  const inputs = container.querySelectorAll("input");
  fireEvent.change(inputs[0], { target: { value: "Waleed Mohamed" } });
  fireEvent.change(inputs[1], { target: { value: "dr.vet.waleedtam@gmail.com" } });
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
    id: "11111111-1111-4111-8111-111111111111",
    orderNumber: "CM-1001",
    total: 20,
  });
  mocks.createMyFatoorahPayment.mockReset();
  mocks.createMyFatoorahPayment.mockResolvedValue({
    success: true,
    order_id: "11111111-1111-4111-8111-111111111111",
    payment_url: "#knet-gateway",
  });
  mocks.saveGuestToken.mockReset();
});

describe("Checkout cart summary", () => {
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

  it("keeps cart items while redirecting to the payment gateway", async () => {
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalled());

    expect(JSON.parse(window.localStorage.getItem(CART_STORAGE_KEY) ?? "[]")).toEqual([CART_ITEM]);
  });

  it("stores checkout phone with the fixed Kuwait country code", async () => {
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container, "55683677");

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalled());

    expect(mocks.createOrder.mock.calls[0][0]).toEqual(
      expect.objectContaining({ customerPhone: "+96555683677" }),
    );
  });

  it("stores the Kuwaiti area as city and keeps the governorate and building", async () => {
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);
    expect(screen.getByLabelText(/Building \/ House/)).toBeRequired();

    fireEvent.click(screen.getByRole("button", { name: "Pay Now" }));

    await waitFor(() => expect(mocks.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      governorate: "Capital", city: "Sharq", area: "Sharq", building: "12",
    })));
  });

  it.each([
    { area: "Salmiya", building: "12", error: "Please select an area in your chosen governorate." },
    { area: "Sharq", building: "  ", error: "Please enter your building or house number." },
  ])("rejects a saved Kuwait address with area $area and building '$building'", ({ area, building, error }) => {
    const showError = vi.spyOn(toast, "error").mockImplementation(() => undefined);
    try {
      window.localStorage.setItem("curemed.checkout.form.v1", JSON.stringify({
        customerName: "Test buyer", customerEmail: "buyer@example.test", customerPhone: "55683677",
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
      country: "Bahrain", governorate: "Capital", city: "Capital", area: "Manama", building: "",
    })));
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

  it("removes a cart coupon without submitting a completed checkout form", () => {
    mocks.design = "coast";
    sessionStorage.setItem("curemed.appliedCoupon", JSON.stringify({
      coupon: { code: "TEST", minOrderAmount: 10 }, discount: 2,
    }));
    const { container } = renderCheckout();
    fillRequiredCheckoutForm(container);
    expect(container.querySelector(".order-total")).toHaveTextContent("KD 18.00");
    fireEvent.click(screen.getByRole("button", { name: "Remove TEST" }));
    expect(sessionStorage.getItem("curemed.appliedCoupon")).toBeNull();
    expect(container.querySelector(".order-total")).toHaveTextContent("KD 20.00");
    expect(mocks.createOrder).not.toHaveBeenCalled();
  });

  it.each(["coast", "oasis", "express"])("keeps checkout behavior for %s", async design => {
    mocks.design = design;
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
    fill("phone", "55683677");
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
    await waitFor(() => expect(mocks.createMyFatoorahPayment).toHaveBeenCalledTimes(1));
    expect(mocks.createOrder).toHaveBeenCalledTimes(1);
    expect(mocks.createOrder).toHaveBeenCalledWith(expect.objectContaining({
      customerPhone: "+96555683677", city: "Sharq", area: "Sharq", building: "12",
      paymentMethod: "pay_by_link", items: [expect.objectContaining({ quantity: 2, unitPrice: 10 })],
    }));
  });
});
