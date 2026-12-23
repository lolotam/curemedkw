// T008: Shipa carrier contract tests for v2 Next Day / Same Day drafts,
// zero amountToCollect and destination validation boundaries.
// Uses only import specifiers already present in sibling tests and locked in deno.shipa.lock.

import { assertEquals } from "jsr:@std/assert@1.0.19";
import { buildShipaOrderPayload } from "../../_shared/shipa-contract.ts";
import { validOrderDraft } from "./shipa-fixtures.ts";

Deno.test("accepts Next Day and Same Day v2 categories with zero amountToCollect", () => {
  for (const category of ["Next Day", "Same Day"] as const) {
    const built = buildShipaOrderPayload({ ...validOrderDraft(), category });
    assertEquals(built.ok, true, `Expected ${category} draft to build cleanly`);
    if (built.ok) {
      assertEquals(built.payload.category, category);
      assertEquals(built.payload.destination.options.amountToCollect, 0);
      assertEquals(built.payload.destination.country, "KWT");
    }
  }
});

Deno.test("refuses cross-border and unknown categories for v2 shipping", () => {
  const cross = buildShipaOrderPayload({ ...validOrderDraft(), category: "Cross Border" });
  assertEquals(cross.ok, false);
  if (!cross.ok) {
    assertEquals(cross.code, "cross_border_not_supported");
  }

  const bogus = buildShipaOrderPayload({ ...validOrderDraft(), category: "Express Tomorrow" });
  assertEquals(bogus.ok, false);
});

Deno.test("keeps Hawalli canonical destination intact with zero collection", () => {
  const draft = validOrderDraft();
  const built = buildShipaOrderPayload({
    ...draft,
    category: "Next Day",
    destination: { ...draft.destination, city: "Hawalli" },
  });
  assertEquals(built.ok, true);
  if (built.ok) {
    assertEquals(built.payload.destination.city, "Hawalli");
    assertEquals(built.payload.destination.options.amountToCollect, 0);
  }
});
