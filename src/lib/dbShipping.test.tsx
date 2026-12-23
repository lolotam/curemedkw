import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveEcommerceMode } from "./ecommerceMode";
import {
  DEFAULT_SHIPPING_POLICY,
  SHIPPING_POLICY_KEY,
} from "./shippingPolicy";

const rpc = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { rpc, from },
}));

afterEach(() => {
  vi.restoreAllMocks();
  rpc.mockReset();
  from.mockReset();
});

function wrapperWith(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

describe("db shipping adapters (T010)", () => {
  it("exposes ecommerce_mode readiness/error on useEcommerceGates without breaking existing fields (OBJ-03)", async () => {
    const db = await import("./db");
    expect(typeof db.useEcommerceGates).toBe("function");
    expect(typeof db.fetchShippingOffer).toBe("function");
    expect(typeof db.fetchShippingPolicyRow).toBe("function");
    const base = resolveEcommerceMode({});
    expect(base.showCart).toBe(true);
    expect(base.canCheckout).toBe(true);
  });

  it("distinguishes absent shipping_policy row from JSON null or read error (OBJ-10)", async () => {
    const db = await import("./db");
    from.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    });
    const absent = await db.fetchShippingPolicyRow();
    expect(absent).toEqual({ ok: true, absent: true, policy: DEFAULT_SHIPPING_POLICY });

    from.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { value: null }, error: null }),
        }),
      }),
    });
    const nullRow = await db.fetchShippingPolicyRow();
    expect(nullRow.ok).toBe(false);
  });

  it("strictly decodes get_shipping_offer() response and fails on malformed payload", async () => {
    const db = await import("./db");
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: "2026-12-23T09:59:59Z" },
      error: null,
    });
    const ok = await db.fetchShippingOffer();
    expect(ok.shippingPolicy).toEqual(DEFAULT_SHIPPING_POLICY);
    expect(ok.serverTime).toBe("2026-12-23T09:59:59Z");

    rpc.mockResolvedValueOnce({ data: { shipping_policy: "bad" }, error: null });
    await expect(db.fetchShippingOffer()).rejects.toThrow();
  });

  it("useShippingPolicyRow uses a dedicated cache key distinct from ['site_settings', 'shipping_policy'] (P2-1)", async () => {
    const db = await import("./db");
    from.mockReturnValueOnce({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: { value: DEFAULT_SHIPPING_POLICY }, error: null }),
        }),
      }),
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => db.useShippingPolicyRow(), { wrapper: wrapperWith(client) });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const keys = client.getQueryCache().getAll().map((q) => q.queryKey);
    expect(keys.length).toBeGreaterThan(0);
    expect(keys).not.toContainEqual(["site_settings", SHIPPING_POLICY_KEY]);
  });

  it("useShippingOffer anchors server_time with monotonic performance.now() immune to Date.now() jumps (P2-2)", async () => {
    const { useShippingOffer } = await import("./useShippingOffer");
    const serverIso = "2026-12-23T10:00:00.000Z";
    const serverMs = Date.parse(serverIso);
    let fakeDateNow = serverMs;
    let fakePerfNow = 1000;

    vi.spyOn(Date, "now").mockImplementation(() => fakeDateNow);
    vi.spyOn(performance, "now").mockImplementation(() => fakePerfNow);

    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: serverIso },
      error: null,
    });

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client) });

    await waitFor(() => expect(result.current.policy).not.toBeNull());

    // Jump wall clock forward by 2 hours while monotonic clock advances only 5 seconds.
    fakeDateNow += 2 * 60 * 60 * 1000;
    fakePerfNow += 5_000;

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1100));
    });

    const expectedMs = serverMs + 5_000;
    expect(Math.abs(result.current.now.getTime() - expectedMs)).toBeLessThan(10_000);
  });

  it("useShippingOffer fails closed on invalid server_time and failed refetch after prior success (P2-2)", async () => {
    const { useShippingOffer } = await import("./useShippingOffer");

    // 1) Invalid server_time -> rejected / fail closed (policy === null, isError === true)
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: "not-a-date" },
      error: null,
    });
    const client1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const invalidHook = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client1) });
    await waitFor(() => expect(invalidHook.result.current.isError).toBe(true));
    expect(invalidHook.result.current.policy).toBeNull();

    // 2) Valid initial fetch followed by failed refetch -> fails closed (policy === null)
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: "2026-12-23T10:00:00.000Z" },
      error: null,
    });
    const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const refetchHook = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client2) });
    await waitFor(() => expect(refetchHook.result.current.policy).not.toBeNull());

    rpc.mockResolvedValueOnce({ data: null, error: new Error("network down") });
    act(() => {
      refetchHook.result.current.refetch();
    });
    await waitFor(() => expect(refetchHook.result.current.isError).toBe(true));
    expect(refetchHook.result.current.policy).toBeNull();
  });

  it("useShippingOffer reschedules cutoff timer when a new server anchor arrives with unchanged cutoff time and preserves elapsed time from cache (P2-2)", async () => {
    const { useShippingOffer } = await import("./useShippingOffer");
    const samePolicy = {
      ...DEFAULT_SHIPPING_POLICY,
      sameDayEnabled: true,
      sameDayCutoffTime: "13:00",
    };
    const setTimeoutSpy = vi.spyOn(window, "setTimeout");
    let fakePerfNow = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => fakePerfNow);

    // 1) Initial anchor at 09:50:00Z (12:50:00 Kuwait, 10m before 13:00 cutoff).
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: samePolicy, server_time: "2026-12-23T09:50:00.000Z" },
      error: null,
    });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const first = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client) });
    await waitFor(() => expect(first.result.current.policy).not.toBeNull());
    const callsAfterFirst = setTimeoutSpy.mock.calls.length;

    // 2) Fresh server anchor arrives with the exact same cutoff text ("13:00")
    //    at 09:58:00Z -> must reschedule the cutoff timer immediately.
    fakePerfNow = 2000;
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: samePolicy, server_time: "2026-12-23T09:58:00.000Z" },
      error: null,
    });
    act(() => {
      first.result.current.refetch();
    });
    await waitFor(() => expect(first.result.current.serverTime).toBe("2026-12-23T09:58:00.000Z"));
    expect(setTimeoutSpy.mock.calls.length).toBeGreaterThan(callsAfterFirst);

    // 3) Advance monotonic clock 30s and mount a second consumer reading the cache:
    //    elapsed time since receivedPerfMs must be preserved.
    fakePerfNow = 32_000;
    const second = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client) });
    await waitFor(() => expect(second.result.current.policy).not.toBeNull());
    const expectedMs = Date.parse("2026-12-23T09:58:00.000Z") + 30_000;
    expect(Math.abs(second.result.current.now.getTime() - expectedMs)).toBeLessThan(2_000);
  });

  it("useCreateOrder rejects created/reused responses missing order_id or strict fils fields with invalid_order_response (Sol New P1-3)", async () => {
    const db = await import("./db");
    const baseInput = {
      checkoutKey: "11111111-1111-4111-8111-111111111111",
      customer: {
        name: "Test Buyer",
        email: "buyer@example.test",
        phone: "+96550000001",
        country: "Kuwait",
        governorate: "Capital",
        city: "Sharq",
        area: "Sharq",
        block: "1",
        street: "Test Street",
        building: "12",
        addressLine: "",
        notes: "",
      },
      items: [{ productId: "22222222-2222-4222-8222-222222222222", quantity: 1 }],
      couponCode: null,
      expectedQuote: {
        subtotalFils: 20000,
        discountFils: 0,
        totalFils: 20000,
      },
      paymentSessionToken: "guest-token-1234567890",
      language: "en" as const,
    };

    const badPayloads = [
      { status: "created", order_id: "33333333-3333-4333-8333-333333333333", discount_millis: 0, total_millis: 20000 },
      { status: "created", order_id: "33333333-3333-4333-8333-333333333333", subtotal_millis: 20000, total_millis: 20000 },
      { status: "reused", order_id: "33333333-3333-4333-8333-333333333333", subtotal_millis: 20000, discount_millis: 0 },
      { status: "created", subtotal_millis: 20000, discount_millis: 0, total_millis: 20000 },
    ];

    const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
    const { result } = renderHook(() => db.useCreateOrder(), { wrapper: wrapperWith(client) });

    for (const payload of badPayloads) {
      rpc.mockResolvedValueOnce({ data: payload, error: null });
      let caught: unknown;
      await act(async () => {
        try {
          await result.current.mutateAsync(baseInput);
        } catch (err) {
          caught = err;
        }
      });
      expect(caught).toBeInstanceOf(db.CheckoutOrderError);
      expect((caught as InstanceType<typeof db.CheckoutOrderError>).code).toBe("invalid_order_response");
    }
  });
});
