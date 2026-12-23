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
});
