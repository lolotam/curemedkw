import type { ReactNode } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { CartProvider } from "@/lib/cart";
import { I18nPreview } from "@/lib/i18n";
import PaymentCallback from "./PaymentCallback";

const mocks = vi.hoisted(() => ({
  verify: vi.fn(),
  confirmation: vi.fn(),
}));

vi.mock("@/lib/payment", () => ({
  verifyMyFatoorahPayment: mocks.verify,
  getGuestToken: () => "guest-tok",
}));
vi.mock("@/lib/db", () => ({
  fetchCheckoutConfirmation: mocks.confirmation,
}));
vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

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

describe("PaymentCallback shipping & edited-cart safety (T024, OBJ-04)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    sessionStorage.clear();
    localStorage.clear();
  });

  it("keeps an edited cart intact when paying a previously resumed order", async () => {
    localStorage.setItem(
      "curemed.cart.v1",
      JSON.stringify([{ productId: "edited-p2", name: "New", nameAr: "جديد", image: "/x.webp", brand: "flexitol", price: 5, quantity: 1 }]),
    );
    mocks.verify.mockResolvedValueOnce({
      payment_status: "paid",
      order_id: "resumed-order-1",
      order_number: "CM-RES-1",
    });
    mocks.confirmation.mockResolvedValueOnce({
      items: [{ productId: "old-p1", quantity: 1 }],
    });

    render(
      <MemoryRouter initialEntries={["/payment-callback?paymentId=pay-1&order_id=resumed-order-1"]}>
        <I18nPreview lang="en" setLang={() => {}}>
          <CartProvider>
            <Routes>
              <Route path="/payment-callback" element={<PaymentCallback />} />
            </Routes>
          </CartProvider>
        </I18nPreview>
      </MemoryRouter>,
    );

    await waitFor(() => expect(screen.getByText(/CM-RES-1/)).toBeInTheDocument());
    const stored = JSON.parse(localStorage.getItem("curemed.cart.v1") || "[]");
    expect(stored).toHaveLength(1);
    expect(stored[0].productId).toBe("edited-p2");
  });
});
