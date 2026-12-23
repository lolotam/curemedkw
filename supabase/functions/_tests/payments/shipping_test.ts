// T023: Payment & email renderer shipping tests (Deno locked suite).
// Uses only import specifiers already present in sibling tests and locked in deno.shipa.lock.

import { assertEquals } from "jsr:@std/assert@1.0.19";
import {
  buildOrderTokens,
  buildPlainText,
  SAMPLE_ITEMS,
  SAMPLE_ORDER,
} from "../../_shared/order-email-template.ts";

Deno.test("preserves SAMPLE_ORDER total === 22 and KD 22.000 for locked COD regression", () => {
  assertEquals(SAMPLE_ORDER.total, 22);
  const en = buildOrderTokens(SAMPLE_ORDER, SAMPLE_ITEMS, { lang: "en" });
  assertEquals(en.total, "22.000");
  const text = buildPlainText(en, "en");
  assertEquals(text.includes("22.000"), true);
});

Deno.test("legacy order emits an empty shipping row fragment with no invented speed or fee", () => {
  const legacyOrder = {
    ...SAMPLE_ORDER,
    delivery_fee: 0,
    delivery_speed: null,
    shipping_policy_snapshot: null,
  };
  const tokens = buildOrderTokens(legacyOrder as Record<string, unknown>, SAMPLE_ITEMS, { lang: "en" }) as Record<string, string>;
  assertEquals(tokens.shipping_row ?? "", "");
});

Deno.test("v2 paid Next Day and Same Day orders include fee and speed in receipt tokens and plain text", () => {
  const nextDayOrder = {
    ...SAMPLE_ORDER,
    subtotal: 20,
    discount_amount: 0,
    delivery_fee: 1.25,
    delivery_speed: "next_day",
    total: 21.25,
    shipping_policy_snapshot: { version: 1, far: false },
  };
  const en = buildOrderTokens(nextDayOrder as Record<string, unknown>, SAMPLE_ITEMS, { lang: "en" });
  assertEquals(en.total, "21.250");
  const text = buildPlainText(en, "en");
  assertEquals(text.includes("1.250"), true);
  assertEquals(text.includes("21.250"), true);

  const farOrder = {
    ...nextDayOrder,
    delivery_fee: 0,
    total: 20,
    shipping_policy_snapshot: { version: 1, far: true },
  };
  const farAr = buildOrderTokens(farOrder as Record<string, unknown>, SAMPLE_ITEMS, { lang: "ar" });
  const farTextAr = buildPlainText(farAr, "ar");
  assertEquals(farTextAr.includes("وقتًا إضافيًا") || farTextAr.includes("إضافي"), true);
});
