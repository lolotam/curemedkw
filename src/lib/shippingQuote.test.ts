import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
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

interface GeoTuple {
  code: string;
  governorateEn: string;
  governorateAr: string;
  areaEn: string;
  areaAr: string;
  far?: boolean;
}

function flattenCountries(): GeoTuple[] {
  const tuples: GeoTuple[] = [];
  for (const c of COUNTRIES) {
    for (const g of c.governorates) {
      for (const a of g.areas) {
        tuples.push({
          code: c.code,
          governorateEn: g.en,
          governorateAr: g.ar,
          areaEn: a.en,
          areaAr: a.ar,
        });
      }
    }
  }
  return tuples;
}

function splitSqlTupleFields(tupleBody: string): string[] {
  const fields: string[] = [];
  let i = 0;
  const len = tupleBody.length;
  while (i < len) {
    while (i < len && /\s/.test(tupleBody[i])) i++;
    if (i >= len) break;
    if (tupleBody[i] === "'") {
      i++;
      let val = "";
      while (i < len) {
        if (tupleBody[i] === "'" && tupleBody[i + 1] === "'") {
          val += "'";
          i += 2;
        } else if (tupleBody[i] === "'") {
          i++;
          break;
        } else {
          val += tupleBody[i++];
        }
      }
      fields.push(val);
    } else if (tupleBody[i] === "$") {
      const endTag = tupleBody.indexOf("$", i + 1);
      const tag = tupleBody.slice(i, endTag + 1);
      const startContent = endTag + 1;
      const closeIdx = tupleBody.indexOf(tag, startContent);
      fields.push(tupleBody.slice(startContent, closeIdx));
      i = closeIdx + tag.length;
    } else {
      const comma = tupleBody.indexOf(",", i);
      const end = comma === -1 ? len : comma;
      fields.push(tupleBody.slice(i, end).trim());
      i = end;
    }
    while (i < len && /\s/.test(tupleBody[i])) i++;
    if (tupleBody[i] === ",") i++;
  }
  return fields;
}

function parseSqlAreaLookupTuples(sql: string): GeoTuple[] {
  const marker = "INSERT INTO private.shipping_area_lookup";
  const startIdx = sql.indexOf(marker);
  if (startIdx === -1) {
    throw new Error("Could not find INSERT INTO private.shipping_area_lookup in migration SQL");
  }
  const valuesIdx = sql.indexOf("VALUES", startIdx);
  if (valuesIdx === -1) {
    throw new Error("Could not find VALUES for private.shipping_area_lookup");
  }
  const endIdx = sql.indexOf("ON CONFLICT", valuesIdx);
  const block = endIdx === -1 ? sql.slice(valuesIdx) : sql.slice(valuesIdx, endIdx);

  const rows: GeoTuple[] = [];
  for (const rawLine of block.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("(")) continue;
    const closeIdx = line.lastIndexOf(")");
    if (closeIdx === -1) continue;
    const fields = splitSqlTupleFields(line.slice(1, closeIdx));
    if (fields.length !== 15) {
      throw new Error(`Expected 15 fields in shipping_area_lookup row, got ${fields.length}: ${line}`);
    }
    rows.push({
      code: fields[1],
      governorateEn: fields[4],
      governorateAr: fields[5],
      areaEn: fields[6],
      areaAr: fields[7],
      far: fields[14] === "true",
    });
  }
  return rows;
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

  it("resolves Kuwait/Capital/Sharq and Bahrain/Capital/Manama in both orders without cross-country cache pollution (P1-7)", async () => {
    // Order 1: KW -> BH
    vi.resetModules();
    const mod1 = await import("./shippingQuote");
    expect(mod1.resolveShippingDestination("Kuwait", "Capital", "Sharq", "Sharq")).toMatchObject({
      ok: true,
      country: "Kuwait",
      governorate: "Capital",
      city: "Sharq",
      area: "Sharq",
      far: false,
    });
    expect(mod1.resolveShippingDestination("Bahrain", "Capital", "Capital", "Manama")).toMatchObject({
      ok: true,
      country: "Bahrain",
      governorate: "Capital",
      city: "Capital",
      area: "Manama",
      far: false,
    });
    expect(mod1.resolveShippingDestination("Bahrain", "Capital", "Capital", "Sharq").ok).toBe(false);
    expect(mod1.resolveShippingDestination("Kuwait", "Capital", "Manama", "Manama").ok).toBe(false);

    // Order 2: BH -> KW
    vi.resetModules();
    const mod2 = await import("./shippingQuote");
    expect(mod2.resolveShippingDestination("Bahrain", "Capital", "Capital", "Manama")).toMatchObject({
      ok: true,
      country: "Bahrain",
      governorate: "Capital",
      city: "Capital",
      area: "Manama",
      far: false,
    });
    expect(mod2.resolveShippingDestination("Kuwait", "Capital", "Sharq", "Sharq")).toMatchObject({
      ok: true,
      country: "Kuwait",
      governorate: "Capital",
      city: "Sharq",
      area: "Sharq",
      far: false,
    });
    expect(mod2.resolveShippingDestination("Bahrain", "Capital", "Capital", "Sharq").ok).toBe(false);
    expect(mod2.resolveShippingDestination("Kuwait", "Capital", "Manama", "Manama").ok).toBe(false);
  });

  it("verifies flattened regionsData.ts has exact bidirectional set equality with SQL lookup (426 tuples, 15 Far-Areas, EN & AR)", () => {
    const tsTuples = flattenCountries();
    const countryCodes = new Set(tsTuples.map((t) => t.code));
    expect(countryCodes).toEqual(new Set(["KW", "AE", "SA", "QA", "BH", "OM", "LB", "JO"]));
    expect(tsTuples.length).toBe(426);

    const keyOf = (t: GeoTuple) => `${t.code}|${t.governorateEn}|${t.governorateAr}|${t.areaEn}|${t.areaAr}`;
    const tsSet = new Set(tsTuples.map(keyOf));
    expect(tsSet.size).toBe(426);

    // Parse actual SQL tuple rows from migration and compare strictly in both directions.
    const migrationPath = resolve(process.cwd(), "supabase/migrations/20261223000200_shipping_fee_modes.sql");
    const sql = readFileSync(migrationPath, "utf8");
    const sqlTuples = parseSqlAreaLookupTuples(sql);
    const sqlSet = new Set(sqlTuples.map(keyOf));

    const missingInSql = tsTuples.filter((t) => !sqlSet.has(keyOf(t)));
    const extraInSql = sqlTuples.filter((t) => !tsSet.has(keyOf(t)));

    expect(sqlTuples.length).toBe(426);
    expect(sqlSet.size).toBe(426);
    expect(missingInSql).toEqual([]);
    expect(extraInSql).toEqual([]);

    const sqlFarAreas = sqlTuples.filter((t) => t.far);
    expect(sqlFarAreas.length).toBe(15);
    expect(new Set(sqlFarAreas.map((t) => t.areaEn))).toEqual(new Set(FAR_AREA_EXPECTATIONS));
  });
});
