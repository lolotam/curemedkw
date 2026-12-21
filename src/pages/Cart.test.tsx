import type { ReactNode } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import { CartProvider } from "@/lib/cart";
import { I18nPreview } from "@/lib/i18n";
import { resolveEcommerceMode } from "@/lib/ecommerceMode";
import Cart from "./Cart";

const state = vi.hoisted(() => ({ design: "coast", pending: false, mode: {} }));
vi.mock("@/lib/db", () => ({
  useSiteSetting: (key: string) => ({ data: key === "branding_cart_page_style" ? state.design : "default", isPending: state.pending }),
  useEcommerceGates: () => resolveEcommerceMode(state.mode),
}));
vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/logs", () => ({ logOperation: vi.fn() }));

function view(lang: "en" | "ar" = "en") {
  return render(
    <MemoryRouter initialEntries={["/cart"]}>
      <I18nPreview lang={lang} setLang={() => {}}>
        <CartProvider>
          <Routes>
            <Route path="/cart" element={<Cart />} />
            <Route path="/checkout" element={<p>Direct checkout</p>} />
            <Route path="/curemed" element={<p>Catalogue</p>} />
          </Routes>
        </CartProvider>
      </I18nPreview>
    </MemoryRouter>,
  );
}

beforeEach(() => {
  state.design = "coast";
  state.mode = {};
  state.pending = false;
  sessionStorage.clear();
  localStorage.setItem("curemed.cart.v1", JSON.stringify([{
    productId: "1", name: "Balm", nameAr: "بلسم", image: "/sample.webp", brand: "flexitol", price: 6, quantity: 1,
  }]));
});

describe("Cart page styles", () => {
  it.each(["coast", "oasis", "express"])("supports cart edits and checkout with %s", design => {
    state.design = design;
    const { container } = view();
    expect(container.querySelector(".order-view")).toHaveAttribute("data-design", design);
    expect(screen.getByRole("link", { name: "Proceed to checkout" })).toHaveAttribute("href", "/checkout");
    fireEvent.click(screen.getByRole("button", { name: /Increase quantity/ }));
    expect(container.querySelector(".order-total")).toHaveTextContent("KD 12.00");
    fireEvent.click(screen.getByRole("button", { name: /Remove item/ }));
    expect(screen.getByText("Your cart is empty")).toBeVisible();
    expect(screen.queryByText("Proceed to checkout")).not.toBeInTheDocument();
  });

  it("preserves the checkout hold in Arabic", () => {
    state.mode = { checkoutEnabled: false, noticeAr: "الدفع متوقف" };
    view("ar");
    expect(screen.getByText("بلسم")).toBeVisible();
    expect(screen.getByText("الدفع متوقف")).toBeVisible();
    expect(screen.queryByRole("link", { name: "إتمام الشراء" })).not.toBeInTheDocument();
  });

  it("redirects to the catalogue when shopping is closed", () => {
    state.mode = { shoppingEnabled: false };
    view();
    expect(screen.getByText("Catalogue")).toBeVisible();
  });

  it("falls back to direct checkout for unsupported settings", () => {
    state.design = "invalid";
    view();
    expect(screen.getByText("Direct checkout")).toBeVisible();
  });

  it("waits for the design before deciding to redirect", () => {
    state.pending = true;
    state.design = "default";
    view();
    expect(screen.getByRole("status")).toBeVisible();
    expect(screen.queryByText("Direct checkout")).not.toBeInTheDocument();
  });
});
