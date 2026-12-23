import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { I18nPreview } from "@/lib/i18n";
import AdminOrders from "./AdminOrders";

const mocks = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock("@/integrations/supabase/clientRuntime", () => ({ supabase: mocks }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

function renderOrders(rows: Record<string, unknown>[], lang: "en" | "ar" = "en") {
  mocks.from.mockImplementation((table: string) => ({
    select: () => ({
      order: async () => ({
        data: table === "orders" ? rows : [],
        error: null,
      }),
      eq: (_column: string, id: string) => ({
        maybeSingle: async () => ({
          data: table === "orders" ? (rows.find((row) => row.id === id) ?? null) : null,
          error: null,
        }),
        order: async () => ({
          data: [],
          error: null,
        }),
      }),
    }),
  }));
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <I18nPreview lang={lang} setLang={() => {}}>
        <AdminOrders />
      </I18nPreview>
    </QueryClientProvider>,
  );
}

describe("AdminOrders shipping breakdown (T024)", () => {
  it("displays 3-decimal totals and frozen delivery fee/speed for v2 orders", async () => {
    renderOrders([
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
    ]);
    expect(await screen.findByText("CM-V2-ADMIN")).toBeInTheDocument();
    expect(screen.getByText(/21\.500/)).toBeInTheDocument();
  });

  it("displays Standard delivery and extra-delivery-time notice for Far-Area orders (P2-5)", async () => {
    renderOrders([
      {
        id: "v2-far-1",
        order_number: "CM-V2-FAR",
        customer_name: "Far Buyer",
        customer_email: "far@example.test",
        customer_phone: "96550000002",
        subtotal: 20,
        discount_amount: 0,
        delivery_fee: 1.25,
        delivery_speed: "next_day",
        shipping_policy_snapshot: { version: 1, far: true },
        total: 21.25,
        payment_method: "pay_by_link",
        payment_status: "paid",
        order_status: "processing",
        created_at: "2026-12-23T09:00:00Z",
      },
    ]);
    expect(await screen.findByText("CM-V2-FAR")).toBeInTheDocument();
    expect(screen.getByText(/Standard delivery/i)).toBeInTheDocument();
    expect(screen.getByText(/extra time/i)).toBeInTheDocument();
  });

  it("displays Arabic Standard delivery label and extra-time notice for Far-Area orders (P2-5)", async () => {
    renderOrders(
      [
        {
          id: "v2-far-ar",
          order_number: "CM-V2-FAR-AR",
          customer_name: "مشتري بعيد",
          customer_email: "far-ar@example.test",
          customer_phone: "96550000003",
          subtotal: 20,
          discount_amount: 0,
          delivery_fee: 1.25,
          delivery_speed: "next_day",
          shipping_policy_snapshot: { version: 1, far: true },
          total: 21.25,
          payment_method: "pay_by_link",
          payment_status: "paid",
          order_status: "processing",
          created_at: "2026-12-23T09:00:00Z",
        },
      ],
      "ar",
    );
    expect(await screen.findByText("CM-V2-FAR-AR")).toBeInTheDocument();
    expect(screen.getByText(/توصيل.*عادي|التوصيل العادي/)).toBeInTheDocument();
    expect(screen.getByText(/وقتًا إضافيًا|وقت إضافي/)).toBeInTheDocument();
  });

  it("displays KD 0.000 (three decimals) for v2 free orders in list and detail (P2-5)", async () => {
    renderOrders([
      {
        id: "v2-free-1",
        order_number: "CM-V2-FREE",
        customer_name: "Free Buyer",
        customer_email: "free@example.test",
        customer_phone: "96550000004",
        subtotal: 25,
        discount_amount: 0,
        delivery_fee: 0,
        delivery_speed: "next_day",
        shipping_policy_snapshot: { version: 1, far: false },
        total: 25,
        payment_method: "pay_by_link",
        payment_status: "paid",
        order_status: "processing",
        created_at: "2026-12-23T09:00:00Z",
      },
    ]);
    expect(await screen.findByText("CM-V2-FREE")).toBeInTheDocument();
    expect(screen.getByText(/KD 0\.000/)).toBeInTheDocument();

    fireEvent.click(screen.getByText("CM-V2-FREE"));
    await waitFor(() => expect(screen.getAllByText(/KD 0\.000/).length).toBeGreaterThanOrEqual(2));
  });

  it("omits delivery rows for legacy orders with null delivery_speed (P2-5)", async () => {
    renderOrders([
      {
        id: "legacy-1",
        order_number: "CM-LEGACY",
        customer_name: "Legacy Buyer",
        customer_email: "legacy@example.test",
        customer_phone: "96550000005",
        subtotal: 18,
        discount_amount: 0,
        delivery_fee: 0,
        delivery_speed: null,
        shipping_policy_snapshot: null,
        total: 18,
        payment_method: "pay_by_link",
        payment_status: "paid",
        order_status: "processing",
        created_at: "2026-12-23T09:00:00Z",
      },
    ]);
    expect(await screen.findByText("CM-LEGACY")).toBeInTheDocument();
    expect(screen.queryByText(/Next Day/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Same Day/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Standard delivery/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/KD 0\.000/)).not.toBeInTheDocument();
  });
});
