import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CartProvider, type CartItem } from "@/lib/cart";
import { I18nPreview } from "@/lib/i18n";
import type { ShippingPolicy } from "@/lib/shippingPolicy";
import Cart from "@/pages/Cart";
import Checkout from "@/pages/Checkout";

const mocks = vi.hoisted(() => ({
  gates: {
    showCart: true,
    canCheckout: true,
    isOnHold: false,
    isLoading: false,
    isPending: false,
    isError: false,
    error: null as Error | null,
    mode: { noticeEn: "Ordering paused" },
    refetch: vi.fn(),
  },
  visibility: {
    data: { global: false, brands: { flexitol: false } } as { global: boolean; brands: Record<string, boolean> },
    isPending: false,
    isError: false,
    isSuccess: true,
    error: null as Error | null,
    refetch: vi.fn(),
  },
  policy: {
    mode: "free_above_threshold",
    freeThresholdKwd: 20,
    sameDayEnabled: true,
    sameDayCutoffTime: "13:00",
    sameDayDays: [0, 1, 2, 3, 4, 5, 6],
  } as ShippingPolicy,
  offerError: false,
  offerPending: false,
  cartStyle: "coast",
  checkoutStyle: "default",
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
    useEcommerceGates: () => mocks.gates,
    usePriceVisibility: () => mocks.visibility,
    useSiteSetting: (key: string) => {
      if (key === "branding_cart_page_style") return { data: mocks.cartStyle, isPending: false, isError: false };
      if (key === "branding_checkout_page_style") return { data: mocks.checkoutStyle, isPending: false, isError: false };
      if (key === "shipping_policy") return { data: mocks.policy, isPending: false, isError: false };
      if (key === "price_visibility") return { data: mocks.visibility.data, isPending: false, isError: false };
      return { data: "default", isPending: false, isError: false };
    },
    useCreateOrder: () => ({ mutateAsync: vi.fn(), isPending: false }),
    useProfile: () => ({ data: null }),
    useCheckoutConfirmation: () => ({ data: null, isPending: false, isError: false }),
  };
});

vi.mock("@/lib/useShippingOffer", () => ({
  useShippingOffer: () => ({
    policy: mocks.offerError ? null : mocks.policy,
    serverTime: mocks.offerError ? null : "2026-12-23T08:00:00.000Z",
    skewMs: 0,
    now: new Date("2026-12-23T08:00:00.000Z"),
    isPending: mocks.offerPending,
    isError: mocks.offerError,
    error: mocks.offerError ? new Error("offer_failed") : null,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/lib/logs", () => ({ logOperation: vi.fn() }));

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: vi.fn(async () => ({ data: null })) }) }) }),
    functions: { invoke: vi.fn() },
  },
}));

const CART_ITEM: CartItem = {
  productId: "22222222-2222-4222-8222-222222222222",
  name: "Balm",
  nameAr: "بلسم",
  brand: "flexitol",
  image: "/sample.webp",
  price: 15,
  quantity: 1,
};

function renderPage(page: "cart" | "checkout", item: CartItem = CART_ITEM) {
  window.localStorage.setItem("curemed.cart.v1", JSON.stringify([item]));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const path = page === "cart" ? "/cart" : "/checkout";
  return render(
    <QueryClientProvider client={client}>
      <I18nPreview lang="en" setLang={() => {}}>
        <CartProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/cart" element={<Cart />} />
              <Route path="/checkout" element={<Checkout />} />
              <Route path="/curemed" element={<p>Catalogue</p>} />
            </Routes>
          </MemoryRouter>
        </CartProvider>
      </I18nPreview>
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
  mocks.gates = {
    showCart: true,
    canCheckout: true,
    isOnHold: false,
    isLoading: false,
    isPending: false,
    isError: false,
    error: null,
    mode: { noticeEn: "Ordering paused" },
    refetch: vi.fn(),
  };
  mocks.visibility = {
    data: { global: false, brands: { flexitol: false } },
    isPending: false,
    isError: false,
    isSuccess: true,
    error: null,
    refetch: vi.fn(),
  };
  mocks.policy = {
    mode: "free_above_threshold",
    freeThresholdKwd: 20,
    sameDayEnabled: true,
    sameDayCutoffTime: "13:00",
    sameDayDays: [0, 1, 2, 3, 4, 5, 6],
  };
  mocks.offerError = false;
  mocks.offerPending = false;
  mocks.cartStyle = "coast";
  mocks.checkoutStyle = "default";
});

describe("ShippingOffer integration across Cart & Checkout (T019, P1-3, P2-6)", () => {
  it("keeps productNetFils independent of delivery fee at the 1-fils boundary", async () => {
    const { ShippingOffer } = await import("@/components/site/ShippingOffer");
    const { rerender } = render(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="free_above_threshold" thresholdFils={20000} productNetFils={19999} visible />
      </I18nPreview>,
    );
    expect(screen.getByRole("status")).toHaveTextContent("0.001");

    rerender(
      <I18nPreview lang="en" setLang={() => {}}>
        <ShippingOffer mode="free_above_threshold" thresholdFils={20000} productNetFils={20000} visible />
      </I18nPreview>,
    );
    expect(screen.getByRole("status")).toHaveTextContent(/FREE/i);
  });

  it("SHOWS prices and shipping upsell on Cart and Checkout when global=false and brand=false (P1-3)", () => {
    mocks.visibility.data = { global: false, brands: { flexitol: false } };

    const cartView = renderPage("cart");
    expect(screen.getByRole("status")).toHaveTextContent("5.000");
    expect(screen.getAllByText(/KD 15\.000/).length).toBeGreaterThanOrEqual(1);
    cartView.unmount();

    renderPage("checkout");
    expect(screen.getByRole("status")).toHaveTextContent("5.000");
    expect(screen.getAllByText(/KD 15\.000/).length).toBeGreaterThanOrEqual(1);
  });

  it.each([
    ["global hidden", { global: true, brands: { flexitol: false } }, CART_ITEM],
    ["hidden brand", { global: false, brands: { flexitol: true } }, CART_ITEM],
    ["unknown brand", { global: false, brands: { flexitol: false } }, { ...CART_ITEM, brand: "unknown_brand" as CartItem["brand"] }],
  ])("fails closed on Cart and Checkout when price_visibility has %s (P1-3)", (_label, vis, item) => {
    mocks.visibility.data = vis;

    const cartView = renderPage("cart", item);
    expect(screen.queryByText(/unlock free shipping/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/KD 15\.000/)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Proceed to checkout/i })).not.toBeInTheDocument();
    cartView.unmount();

    renderPage("checkout", item);
    expect(screen.queryByText(/unlock free shipping/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay Now" })).toBeDisabled();
  });

  it("fails closed on Cart and Checkout when ecommerce_mode isError=true even with stale cached open gates (P1-3)", () => {
    mocks.gates = {
      ...mocks.gates,
      showCart: true,
      canCheckout: true,
      isOnHold: false,
      isPending: false,
      isError: true,
      error: new Error("mode read failed"),
    };

    const cartView = renderPage("cart");
    expect(screen.queryByText(/unlock free shipping/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Proceed to checkout/i })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
    cartView.unmount();

    renderPage("checkout");
    expect(screen.queryByText(/unlock free shipping/i)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay Now" })).toBeDisabled();
    expect(screen.getByRole("button", { name: /try again|retry/i })).toBeInTheDocument();
  });
});
