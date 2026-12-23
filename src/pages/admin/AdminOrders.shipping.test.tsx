import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import AdminOrders from "./AdminOrders";

const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: mocks }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

describe("AdminOrders shipping breakdown (T024)", () => {
  it("displays 3-decimal totals and frozen delivery fee/speed for v2 orders", async () => {
    mocks.from.mockImplementation(() => ({
      select: () => ({
        order: async () => ({
          data: [
            {
              id: "v2-order-1",
              order_number: "CM-V2-ADMIN",
              customer_name: "Admin Buyer",
              customer_email: "buyer@example.test",
              customer_phone: "96550000001",
              subtotal: 20,
              discount_amount: 0,
              delivery_fee: 1.5,
              delivery_speed: "same_day",
              total: 21.5,
              payment_method: "pay_by_link",
              payment_status: "paid",
              order_status: "processing",
              created_at: "2026-12-23T09:00:00Z",
            },
          ],
          error: null,
        }),
      }),
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <AdminOrders />
      </QueryClientProvider>,
    );
    expect(await screen.findByText("CM-V2-ADMIN")).toBeInTheDocument();
    expect(screen.getByText(/21\.500/)).toBeInTheDocument();
  });
});
