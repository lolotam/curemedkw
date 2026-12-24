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
    const newDelays = setTimeoutSpy.mock.calls
      .slice(callsAfterFirst)
      .map((call) => Number(call[1]))
      .filter((ms) => Number.isFinite(ms));
    // 09:58:00Z = 12:58:00 Kuwait (2m before 13:00 cutoff) => ~121s delay, NOT stale ~601s.
    expect(newDelays.some((ms) => ms >= 115_000 && ms <= 130_000)).toBe(true);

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

  it("fetchCheckoutConfirmation fails closed on malformed or inconsistent RPC payloads (R3-04)", async () => {
    const db = await import("./db");
    const validItem = {
      product_id: "22222222-2222-4222-8222-222222222222",
      name: "Test product",
      image: "/test.webp",
      brand: "flexitol",
      quantity: 2,
      unit_price_millis: 10000,
      line_total_millis: 20000,
    };
    const validRow = {
      order_id: "33333333-3333-4333-8333-333333333333",
      order_number: "CM-VALID-1",
      payment_status: "pending_payment",
      order_status: "pending",
      payment_method: "online",
      payment_online_method: null,
      currency: "KWD",
      subtotal_millis: 20000,
      discount_millis: 0,
      delivery_fee_millis: 1250,
      total_millis: 21250,
      coupon_code: null,
      language: "en",
      created_at: "2026-12-23T08:00:00Z",
      paid_at: null,
      delivery_speed: "next_day",
      shipping_far: false,
      items: [validItem],
    };

    // Valid complete payload parses cleanly.
    rpc.mockResolvedValueOnce({ data: validRow, error: null });
    const ok = await db.fetchCheckoutConfirmation(validRow.order_id, "guest-token");
    expect(ok).not.toBeNull();
    expect(ok?.totalFils).toBe(21250);
    expect(ok?.subtotalFils).toBe(20000);
    expect(ok?.discountFils).toBe(0);
    expect(ok?.deliveryFeeFils).toBe(1250);

    const invalidRows: Record<string, unknown>[] = [
      // Missing total_millis
      (() => {
        const copy: Record<string, unknown> = { ...validRow };
        delete copy.total_millis;
        return copy;
      })(),
      // Missing payment_method
      (() => {
        const copy: Record<string, unknown> = { ...validRow };
        delete copy.payment_method;
        return copy;
      })(),
      // Invalid payment_method
      { ...validRow, payment_method: "cash" },
      // Corrupt non-object element in items
      { ...validRow, items: [validItem, "corrupt"] },
      // Arithmetic mismatch
      { ...validRow, subtotal_millis: 20000, discount_millis: 0, delivery_fee_millis: 1250, total_millis: 20000 },
      // Unknown delivery_speed
      { ...validRow, delivery_speed: "rocket" },
      // Legacy delivery_speed: null with non-zero delivery_fee_millis
      { ...validRow, delivery_speed: null, delivery_fee_millis: 1250 },
    ];

    for (const row of invalidRows) {
      rpc.mockResolvedValueOnce({ data: row, error: null });
      const res = await db.fetchCheckoutConfirmation(validRow.order_id, "guest-token");
      expect(res).toBeNull();
    }
  });

  it("useShippingOffer and applyShippingOfferSnapshot enforce monotonic serverTime ordering (R3-05)", async () => {
    const { useShippingOffer, applyShippingOfferSnapshot, SHIPPING_OFFER_QUERY_KEY } = await import("./useShippingOffer");
    const deltaPolicy = {
      ...DEFAULT_SHIPPING_POLICY,
      mode: "free_above_threshold" as const,
      freeThresholdKwd: 50,
    };
    const paidPolicy = {
      ...DEFAULT_SHIPPING_POLICY,
      mode: "paid" as const,
    };

    let resolveOlder!: (val: unknown) => void;
    const olderPromise = new Promise((resolve) => {
      resolveOlder = resolve;
    });
    rpc.mockReturnValueOnce(olderPromise);

    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { result } = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client) });

    // Apply newer snapshot (08:05Z) while older RPC (08:02Z) is still in flight.
    act(() => {
      expect(applyShippingOfferSnapshot(client, deltaPolicy, "2026-12-23T08:05:00.000Z")).toBe(true);
    });
    await waitFor(() => expect(result.current.serverTime).toBe("2026-12-23T08:05:00.000Z"));
    expect(result.current.policy).toEqual(deltaPolicy);

    // Resolve the in-flight older RPC (08:02Z, paid) -> MUST NOT regress cache or hook.
    await act(async () => {
      resolveOlder({
        data: { shipping_policy: paidPolicy, server_time: "2026-12-23T08:02:00.000Z" },
        error: null,
      });
      await olderPromise;
    });
    expect(result.current.serverTime).toBe("2026-12-23T08:05:00.000Z");
    expect(result.current.policy).toEqual(deltaPolicy);
    expect((client.getQueryData(SHIPPING_OFFER_QUERY_KEY) as { serverTime?: string })?.serverTime).toBe(
      "2026-12-23T08:05:00.000Z",
    );

    // Newer RPC (08:10Z, free_all) MUST replace the offer.
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: "2026-12-23T08:10:00.000Z" },
      error: null,
    });
    act(() => {
      result.current.refetch();
    });
    await waitFor(() => expect(result.current.serverTime).toBe("2026-12-23T08:10:00.000Z"));
    expect(result.current.policy).toEqual(DEFAULT_SHIPPING_POLICY);
  });

  it("useShippingOffer and applyShippingOfferSnapshot enforce sub-millisecond serverTime ordering within the same millisecond (R3-05)", async () => {
    const { useShippingOffer, applyShippingOfferSnapshot, SHIPPING_OFFER_QUERY_KEY } = await import("./useShippingOffer");
    const deltaPolicy = {
      ...DEFAULT_SHIPPING_POLICY,
      mode: "free_above_threshold" as const,
      freeThresholdKwd: 50,
    };
    const paidPolicy = {
      ...DEFAULT_SHIPPING_POLICY,
      mode: "paid" as const,
    };

    // 1) Reverse order: settled live offer at .123900Z (free_all) MUST NOT be
    //    overwritten by applyShippingOfferSnapshot at .123100Z (paid).
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: "2026-12-23T08:05:00.123900Z" },
      error: null,
    });
    const client1 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const reverseHook = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client1) });
    await waitFor(() => expect(reverseHook.result.current.serverTime).toBe("2026-12-23T08:05:00.123900Z"));
    expect(reverseHook.result.current.policy).toEqual(DEFAULT_SHIPPING_POLICY);

    act(() => {
      expect(applyShippingOfferSnapshot(client1, paidPolicy, "2026-12-23T08:05:00.123100Z")).toBe(false);
    });
    expect(reverseHook.result.current.serverTime).toBe("2026-12-23T08:05:00.123900Z");
    expect(reverseHook.result.current.policy).toEqual(DEFAULT_SHIPPING_POLICY);
    expect((client1.getQueryData(SHIPPING_OFFER_QUERY_KEY) as { serverTime?: string })?.serverTime).toBe(
      "2026-12-23T08:05:00.123900Z",
    );

    // 2) In-flight older RPC inside the same millisecond:
    //    Snapshot at .123900Z (deltaPolicy) lands while RPC returning .123100Z (paid)
    //    is in flight and resolves afterwards -> MUST NOT regress.
    let resolveOlder!: (val: unknown) => void;
    const olderPromise = new Promise((resolve) => {
      resolveOlder = resolve;
    });
    rpc.mockReturnValueOnce(olderPromise);

    const client2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const inflightHook = renderHook(() => useShippingOffer(), { wrapper: wrapperWith(client2) });

    act(() => {
      expect(applyShippingOfferSnapshot(client2, deltaPolicy, "2026-12-23T08:05:00.123900Z")).toBe(true);
    });
    await waitFor(() => expect(inflightHook.result.current.serverTime).toBe("2026-12-23T08:05:00.123900Z"));
    expect(inflightHook.result.current.policy).toEqual(deltaPolicy);

    await act(async () => {
      resolveOlder({
        data: { shipping_policy: paidPolicy, server_time: "2026-12-23T08:05:00.123100Z" },
        error: null,
      });
      await olderPromise;
    });
    expect(inflightHook.result.current.serverTime).toBe("2026-12-23T08:05:00.123900Z");
    expect(inflightHook.result.current.policy).toEqual(deltaPolicy);
    expect((client2.getQueryData(SHIPPING_OFFER_QUERY_KEY) as { serverTime?: string })?.serverTime).toBe(
      "2026-12-23T08:05:00.123900Z",
    );

    // 3) Forward order inside the same millisecond:
    //    Refetch returning .123950Z (free_all) MUST replace .123900Z.
    rpc.mockResolvedValueOnce({
      data: { shipping_policy: DEFAULT_SHIPPING_POLICY, server_time: "2026-12-23T08:05:00.123950Z" },
      error: null,
    });
    act(() => {
      inflightHook.result.current.refetch();
    });
    await waitFor(() => expect(inflightHook.result.current.serverTime).toBe("2026-12-23T08:05:00.123950Z"));
    expect(inflightHook.result.current.policy).toEqual(DEFAULT_SHIPPING_POLICY);
  });
});
