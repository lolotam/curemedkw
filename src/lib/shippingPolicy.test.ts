import { describe, expect, it } from "vitest";
import {
  DEFAULT_SHIPPING_POLICY,
  SHIPPING_POLICY_KEY,
  canonicalizeShippingPolicy,
  parseShippingPolicy,
  parseThresholdKwdDraft,
  resolveShippingPolicyRow,
  type ShippingPolicy,
} from "./shippingPolicy";

describe("shippingPolicy (T009)", () => {
  it("exposes exact canonical key and defaults", () => {
    expect(SHIPPING_POLICY_KEY).toBe("shipping_policy");
    expect(DEFAULT_SHIPPING_POLICY).toEqual({
      mode: "free_all",
      freeThresholdKwd: 0,
      sameDayEnabled: false,
      sameDayCutoffTime: "13:00",
      sameDayDays: [0, 1, 2, 3, 4, 5, 6],
    });
  });

  it("distinguishes absent row (null) from corrupt or JSON-null row value (OBJ-10)", () => {
    expect(resolveShippingPolicyRow(null)).toEqual({
      ok: true,
      absent: true,
      policy: DEFAULT_SHIPPING_POLICY,
    });
    expect(resolveShippingPolicyRow({ value: null }).ok).toBe(false);
    expect(resolveShippingPolicyRow({ value: "not-an-object" }).ok).toBe(false);
    expect(resolveShippingPolicyRow({ value: [] }).ok).toBe(false);
    expect(resolveShippingPolicyRow({ value: { mode: "paid", extra: true } }).ok).toBe(false);
  });

  it("validates and sorts weekdays ascending on canonicalize", () => {
    const input: ShippingPolicy = {
      mode: "free_above_threshold",
      freeThresholdKwd: 20,
      sameDayEnabled: true,
      sameDayCutoffTime: "12:00",
      sameDayDays: [6, 0, 3, 1],
    };
    const canonical = canonicalizeShippingPolicy(input);
    expect(canonical.sameDayDays).toEqual([0, 1, 3, 6]);
    expect(parseShippingPolicy(canonical)).toEqual(canonical);
  });

  it("rejects invalid modes, thresholds, cutoff times, duplicates and out-of-range days", () => {
    const bad: unknown[] = [
      null,
      {},
      { mode: "express" },
      { ...DEFAULT_SHIPPING_POLICY, mode: "free_above_threshold", freeThresholdKwd: 0 },
      { ...DEFAULT_SHIPPING_POLICY, mode: "free_above_threshold", freeThresholdKwd: -5 },
      { ...DEFAULT_SHIPPING_POLICY, mode: "free_above_threshold", freeThresholdKwd: 12.3456 },
      { ...DEFAULT_SHIPPING_POLICY, sameDayCutoffTime: "24:00" },
      { ...DEFAULT_SHIPPING_POLICY, sameDayCutoffTime: "13:60" },
      { ...DEFAULT_SHIPPING_POLICY, sameDayCutoffTime: "9:00" },
      { ...DEFAULT_SHIPPING_POLICY, sameDayDays: [0, 0] },
      { ...DEFAULT_SHIPPING_POLICY, sameDayDays: [-1] },
      { ...DEFAULT_SHIPPING_POLICY, sameDayDays: [7] },
      { ...DEFAULT_SHIPPING_POLICY, extra: 1 },
    ];
    for (const value of bad) {
      expect(() => parseShippingPolicy(value)).toThrow();
    }
  });

  it("parses exact decimal KWD drafts with up to 3 places and rejects invalid drafts", () => {
    expect(parseThresholdKwdDraft("20")).toBe(20);
    expect(parseThresholdKwdDraft("20.5")).toBe(20.5);
    expect(parseThresholdKwdDraft("20.125")).toBe(20.125);
    for (const raw of ["", "  ", "-1", "+5", "1e2", "1,000", "1.2345", "abc", "0"]) {
      expect(parseThresholdKwdDraft(raw)).toBeNull();
    }
  });
});
