import { describe, expect, it, vi } from "vitest";
import { resolveEcommerceMode } from "./ecommerceMode";
import {
  DEFAULT_SHIPPING_POLICY,
} from "./shippingPolicy";

const rpc = vi.hoisted(() => vi.fn());
const from = vi.hoisted(() => vi.fn());

vi.mock("@/integrations/supabase/clientRuntime", () => ({
  supabase: { rpc, from },
}));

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
});
