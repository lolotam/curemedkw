import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n";
import { saveGuestToken } from "@/lib/payment";
import OrderConfirmation from "./OrderConfirmation";

const useCheckoutConfirmationMock = vi.hoisted(() => vi.fn());

vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  return {
    ...actual,
    useCheckoutConfirmation: useCheckoutConfirmationMock,
  };
});

const ORDER_ID = "11111111-1111-4111-8111-111111111111";

function renderPage() {
  return render(
    <I18nProvider>
      <MemoryRouter initialEntries={[`/order-confirmation/${ORDER_ID}`]}>
        <Routes>
          <Route path="/order-confirmation/:id" element={<OrderConfirmation />} />
          <Route path="/checkout" element={<p>Checkout</p>} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  useCheckoutConfirmationMock.mockReset();
});

describe("OrderConfirmation", () => {
  it("passes the stored guest token to useCheckoutConfirmation and formats totals with 3 decimals", () => {
    saveGuestToken(ORDER_ID, "guest-token-123456");
    useCheckoutConfirmationMock.mockReturnValue({
      isLoading: false,
      data: {
        orderId: ORDER_ID,
        orderNumber: "CM-1001",
        paymentStatus: "paid",
        orderStatus: "confirmed",
        paymentMethod: "online",
        paymentOnlineMethod: "KNET",
        currency: "KWD",
        subtotalFils: 12345,
        discountFils: 1235,
        totalFils: 11110,
        couponCode: "SAVE10",
        language: "en",
        createdAt: "2026-12-22T00:00:00Z",
        paidAt: "2026-12-22T00:01:00Z",
        items: [
          {
            productId: "p1",
            name: "Balm",
            image: "/a.webp",
            brand: "flexitol",
            quantity: 1,
            unitPriceFils: 12345,
            lineTotalFils: 12345,
          },
        ],
      },
    });

    renderPage();

    expect(useCheckoutConfirmationMock).toHaveBeenCalledWith(ORDER_ID, "guest-token-123456");
    expect(screen.getByText("CM-1001")).toBeVisible();
    expect(screen.getAllByText("KD 12.345").length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText("KD -1.235")).toBeVisible();
    expect(screen.getByText("KD 11.110")).toBeVisible();
    expect(screen.queryByRole("link", { name: /Try again|Retry/i })).not.toBeInTheDocument();
  });

  it("shows not-found view when confirmation returns null (unauthorized or missing)", () => {
    useCheckoutConfirmationMock.mockReturnValue({ isLoading: false, data: null });
    renderPage();
    expect(useCheckoutConfirmationMock).toHaveBeenCalledWith(ORDER_ID, null);
    expect(screen.queryByText("CM-1001")).not.toBeInTheDocument();
  });

  it("offers retry link when paymentStatus is retryable", () => {
    saveGuestToken(ORDER_ID, "guest-token-123456");
    useCheckoutConfirmationMock.mockReturnValue({
      isLoading: false,
      data: {
        orderId: ORDER_ID,
        orderNumber: "CM-1002",
        paymentStatus: "payment_failed",
        orderStatus: "pending",
        paymentMethod: "online",
        paymentOnlineMethod: null,
        currency: "KWD",
        subtotalFils: 10000,
        discountFils: 0,
        totalFils: 10000,
        couponCode: null,
        language: "en",
        createdAt: "2026-12-22T00:00:00Z",
        paidAt: null,
        items: [],
      },
    });

    renderPage();
    expect(screen.getByRole("link", { name: /Try again|Retry/i })).toHaveAttribute("href", "/checkout");
  });
});
