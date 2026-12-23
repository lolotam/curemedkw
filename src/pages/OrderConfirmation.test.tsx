import type { ReactNode } from "react";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import OrderConfirmation from "./OrderConfirmation";

const mocks = vi.hoisted(() => ({ confirmation: vi.fn() }));

vi.mock("@/lib/db", () => ({
  useCheckoutConfirmation: mocks.confirmation,
}));
vi.mock("@/components/site/SiteLayout", () => ({
  SiteLayout: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/lib/payment", () => ({
  getGuestToken: () => null,
}));

describe("OrderConfirmation shipping breakdown (T024)", () => {
  it("renders v2 speed, 3-decimal delivery fee, and Far-Area notice", () => {
    mocks.confirmation.mockReturnValue({
      isLoading: false,
      data: {
        id: "11111111-1111-4111-8111-111111111111",
        orderNumber: "CM-V2-100",
        paymentStatus: "paid",
        paymentMethod: "pay_by_link",
        subtotalFils: 20000,
        discountFils: 0,
        deliveryFeeFils: 1250,
        deliverySpeed: "next_day",
        shippingFar: true,
        totalFils: 21250,
        couponCode: null,
        items: [{ productId: "p1", name: "Balm", quantity: 1, lineTotalFils: 20000, image: null }],
      },
    });

    render(
      <MemoryRouter initialEntries={["/order-confirmation/11111111-1111-4111-8111-111111111111"]}>
        <I18nPreview lang="en" setLang={() => {}}>
          <Routes>
            <Route path="/order-confirmation/:id" element={<OrderConfirmation />} />
          </Routes>
        </I18nPreview>
      </MemoryRouter>,
    );

    expect(screen.getByText(/CM-V2-100/)).toBeInTheDocument();
    expect(screen.getByText(/KD 1\.250/)).toBeInTheDocument();
    expect(screen.getByText(/21\.250/)).toBeInTheDocument();
    expect(screen.getByText(/extra time/i)).toBeInTheDocument();
  });

  it("omits invented speed or fee labels on legacy orders", () => {
    mocks.confirmation.mockReturnValue({
      isLoading: false,
      data: {
        id: "22222222-2222-4222-8222-222222222222",
        orderNumber: "CM-LEG-100",
        paymentStatus: "paid",
        paymentMethod: "pay_by_link",
        subtotalFils: 20000,
        discountFils: 0,
        totalFils: 20000,
        couponCode: null,
        items: [{ productId: "p1", name: "Balm", quantity: 1, lineTotalFils: 20000, image: null }],
      },
    });

    render(
      <MemoryRouter initialEntries={["/order-confirmation/22222222-2222-4222-8222-222222222222"]}>
        <I18nPreview lang="en" setLang={() => {}}>
          <Routes>
            <Route path="/order-confirmation/:id" element={<OrderConfirmation />} />
          </Routes>
        </I18nPreview>
      </MemoryRouter>,
    );

    expect(screen.getByText(/CM-LEG-100/)).toBeInTheDocument();
    expect(screen.queryByText(/Same Day/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/extra time/i)).not.toBeInTheDocument();
  });
});
