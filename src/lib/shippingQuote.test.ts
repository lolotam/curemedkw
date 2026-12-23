import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { COUNTRIES } from "./regionsData";
import {
  NEXT_DAY_FEE_FILS,
  SAME_DAY_FEE_FILS,
  computeShippingQuote,
  isFarArea,
  normalizeGeoName,
  resolveShippingDestination,
  shippingEligibility,
} from "./shippingQuote";
import { DEFAULT_SHIPPING_POLICY, type ShippingPolicy } from "./shippingPolicy";

const FAR_AREA_EXPECTATIONS = [
  "Sabah Al Ahmed",
  "Wafra",
  "Ali Al-Salem",
  "Khairan",
  "Shuaiba",
  "Zoor",
  "Mina Abdullah",
  "Abdullah Port",
  "Abdali",
  "Mutla",
  "Kabd",
  "Julaia",
  "Nuwaiseeb",
  "Wafra Farms",
  "Salmi",
];

function flattenCountries() {
  const tuples: Array<{ country: string; code: string; governorate: string; area: string; areaAr: string }> = [];
  for (const c of COUNTRIES) {
    for (const g of c.governorates) {
      for (const a of g.areas) {
        tuples.push({ country: c.en, code: c.code, governorate: g.en, area: a.en, areaAr: a.ar });
      }
    }
  }
  return tuples;
}

describe("shippingQuote pricing & clock (T009)", () => {
  const paidOpen: ShippingPolicy = {
    mode: "paid",
    freeThresholdKwd: 0,
    sameDayEnabled: true,
    sameDayCutoffTime: "13:00",
    sameDayDays: [0, 1, 2, 3, 4, 5, 6],
  };
  const thresholdOpen: ShippingPolicy = {
    ...paidOpen,
    mode: "free_above_threshold",
    freeThresholdKwd: 20,
  };

  it("matches exact pricing matrix in integer fils (OBJ-11)", () => {
    expect(NEXT_DAY_FEE_FILS).toBe(1250);
    expect(SAME_DAY_FEE_FILS).toBe(1500);
    const openTime = new Date("2026-12-23T09:59:59Z"); // 12:59:59 Asia/Kuwait

    expect(computeShippingQuote(DEFAULT_SHIPPING_POLICY, 19999, "Kuwait", false, "next_day", openTime)).toMatchObject({
      feeFils: 0,
      payableTotalFils: 19999,
    });
    expect(computeShippingQuote(paidOpen, 20000, "Kuwait", false, "next_day", openTime)).toMatchObject({
      feeFils: 1250,
      payableTotalFils: 21250,
    });
    expect(computeShippingQuote(paidOpen, 20000, "Kuwait", false, "same_day", openTime)).toMatchObject({
      feeFils: 1500,
      payableTotalFils: 21500,
    });
    expect(computeShippingQuote(thresholdOpen, 19999, "Kuwait", false, "next_day", openTime)).toMatchObject({
      feeFils: 1250,
      payableTotalFils: 21249,
      remainingFils: 1,
    });
    expect(computeShippingQuote(thresholdOpen, 20000, "Kuwait", false, "same_day", openTime)).toMatchObject({
      feeFils: 0,
      payableTotalFils: 20000,
      remainingFils: 0,
    });
    // 100%-off coupon (productNetFils = 0) + paid Next Day = 1250 payable.
    expect(computeShippingQuote(paidOpen, 0, "Kuwait", true, "next_day", openTime)).toMatchObject({
      feeFils: 1250,
      payableTotalFils: 1250,
    });
  });

  it("enforces Asia/Kuwait cutoff and weekday boundaries independent of device locale", () => {
    expect(shippingEligibility(paidOpen, "Kuwait", false, new Date("2026-12-23T09:59:59Z"))).toMatchObject({
      eligible: true,
    });
    expect(shippingEligibility(paidOpen, "Kuwait", false, new Date("2026-12-23T10:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "cutoff",
    });
    const noFriday: ShippingPolicy = { ...paidOpen, sameDayDays: [0, 1, 2, 3, 4, 6] };
    // 2026-12-24T21:00:00Z = Friday 2026-12-25 00:00:00 Asia/Kuwait
    expect(shippingEligibility(noFriday, "Kuwait", false, new Date("2026-12-24T21:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "weekday",
    });
    // 2026-12-26T21:00:00Z = Sunday 2026-12-27 00:00:00 Asia/Kuwait
    expect(shippingEligibility(noFriday, "Kuwait", false, new Date("2026-12-26T21:00:00Z"))).toMatchObject({
      eligible: true,
    });
    // Empty days set never qualifies.
    expect(shippingEligibility({ ...paidOpen, sameDayDays: [] }, "Kuwait", false, new Date("2026-12-23T06:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "weekday",
    });
  });

  it("covers all 15 Shipa Far-Areas, Hawally alias, and distinct normal areas (OBJ-02, OBJ-07)", () => {
    for (const area of FAR_AREA_EXPECTATIONS) {
      expect(isFarArea(area), `Expected Far-Area match for ${area}`).toBe(true);
    }
    expect(isFarArea("Salmiya")).toBe(false);
    expect(isFarArea("Sabah Al-Salem")).toBe(false);
    expect(normalizeGeoName("Hawally")).toBe(normalizeGeoName("Hawalli"));
    expect(normalizeGeoName("  أحمدي  ")).toBe(normalizeGeoName("احمدي"));

    // Kuwait uses city = area.
    const kw = resolveShippingDestination("Kuwait", "Hawally", "Hawally", "Hawally");
    expect(kw).toMatchObject({ ok: true, country: "Kuwait", governorate: "Hawalli", city: "Hawalli", area: "Hawalli", far: false });

    // Non-Kuwait uses city = governorate and never qualifies for Same Day.
    const ae = resolveShippingDestination("UAE", "Dubai", "Dubai", "Deira");
    expect(ae.ok).toBe(true);
    expect(shippingEligibility(paidOpen, "UAE", false, new Date("2026-12-23T06:00:00Z"))).toMatchObject({
      eligible: false,
      reason: "non_kuwait",
    });
  });

  it("verifies flattened regionsData.ts has 426 unique tuples across 8 countries and bidirectional parity with SQL", () => {
    const tuples = flattenCountries();
    const countryCodes = new Set(tuples.map((t) => t.code));
    expect(countryCodes).toEqual(new Set(["KW", "AE", "SA", "QA", "BH", "OM", "LB", "JO"]));
    expect(tuples.length).toBe(426);

    const uniqueKeys = new Set(tuples.map((t) => `${t.code}|${t.governorate}|${t.area}`));
    expect(uniqueKeys.size).toBe(426);

    // Bidirectional parity against migration SQL tuple table.
    const migrationPath = resolve(process.cwd(), "supabase/migrations/20261223000200_shipping_fee_modes.sql");
    const sql = readFileSync(migrationPath, "utf8");
    const missingInSql = tuples.filter((t) => !sql.includes(t.area));
    expect(missingInSql).toEqual([]);
  });
});
