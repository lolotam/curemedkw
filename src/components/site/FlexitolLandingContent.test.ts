import { describe, expect, it } from "vitest";
import {
  FLEXITOL_THEME_VARIANTS,
  descriptionSnippet,
  galleryImages,
  isFlexitolThemeId,
  resolveFlexitolVariant,
  splitLead,
  usageSteps,
} from "./FlexitolLandingContent";

const FLEXITOL_IDS = Object.keys(FLEXITOL_THEME_VARIANTS);

describe("resolveFlexitolVariant", () => {
  it.each([
    ["flexitol_aqua", "aqua"],
    ["flexitol_routine", "routine"],
    ["flexitol_quick", "quick"],
  ])("resolves %s for the Flexitol brand", (id, variant) => {
    expect(resolveFlexitolVariant(id, "flexitol")).toBe(variant);
  });

  // The brand guard: however a Flexitol style ended up on another brand's
  // product, that product must not render it.
  it.each(["kapiva", "nada", "abc", "Flexitol", "", null, undefined, 7])(
    "refuses every Flexitol style for brand %s",
    (brand) => {
      for (const id of FLEXITOL_IDS) {
        expect(resolveFlexitolVariant(id, brand)).toBeNull();
      }
    },
  );

  it.each([
    "gold_landing",
    "",
    "not_a_theme",
    "toString",
    "__proto__",
    null,
    undefined,
    7,
    { id: "flexitol_aqua" },
  ])("returns null for the non-Flexitol theme %s", (id) => {
    expect(resolveFlexitolVariant(id, "flexitol")).toBeNull();
    expect(isFlexitolThemeId(id)).toBe(false);
  });

  it("knows exactly the three Flexitol theme ids", () => {
    expect(FLEXITOL_IDS.sort()).toEqual([
      "flexitol_aqua",
      "flexitol_quick",
      "flexitol_routine",
    ]);
  });
});

describe("splitLead", () => {
  it("splits a benefit at its first sentence", () => {
    expect(splitLead("Intense hydration. Keeps heels soft all day.")).toEqual({
      lead: "Intense hydration",
      body: "Keeps heels soft all day.",
    });
  });

  it("splits Arabic copy at its first sentence", () => {
    expect(splitLead("ترطيب مكثّف. يجمع بين اليوريا وزبدة الشيا.")).toEqual({
      lead: "ترطيب مكثّف",
      body: "يجمع بين اليوريا وزبدة الشيا.",
    });
  });

  it("splits a labelled benefit", () => {
    expect(splitLead("Non-greasy: absorbs quickly")).toEqual({
      lead: "Non-greasy",
      body: "absorbs quickly",
    });
  });

  it("keeps a single phrase whole", () => {
    expect(splitLead("Suitable for diabetic foot care")).toEqual({
      lead: "Suitable for diabetic foot care",
      body: "",
    });
  });

  it("does not split inside a decimal", () => {
    expect(splitLead("Contains 2.5% urea. Clinically tested.")).toEqual({
      lead: "Contains 2.5% urea",
      body: "Clinically tested.",
    });
  });

  it("returns nothing for empty copy", () => {
    expect(splitLead("   ")).toEqual({ lead: "", body: "" });
  });

  it("only divides the text, never adds or drops words", () => {
    const text = "Helps soften rough skin! Use daily.";
    const { lead, body } = splitLead(text);
    expect(`${lead} ${body}`).toBe(text);
  });
});

describe("usageSteps", () => {
  it("reads one step per line and drops list markers", () => {
    expect(
      usageSteps(
        "1. Wash and dry feet\r\n2) Apply a small amount\r\n- Massage in\r\n\r\n• Use twice daily",
      ),
    ).toEqual([
      "Wash and dry feet",
      "Apply a small amount",
      "Massage in",
      "Use twice daily",
    ]);
  });

  it("keeps measurements that only look like markers", () => {
    expect(usageSteps("2oz, 3oz, 4oz\nUse 3.5 ml")).toEqual([
      "2oz, 3oz, 4oz",
      "Use 3.5 ml",
    ]);
  });

  it("returns nothing for empty instructions", () => {
    expect(usageSteps("  \n\n ")).toEqual([]);
    expect(usageSteps(undefined as unknown as string)).toEqual([]);
  });
});

describe("galleryImages", () => {
  it("puts the main image first and drops blanks and repeats", () => {
    expect(
      galleryImages("/pack.webp", [
        "/side.webp",
        "",
        "  ",
        "/pack.webp",
        "/side.webp",
        3,
        null,
      ]),
    ).toEqual(["/pack.webp", "/side.webp"]);
  });

  it("survives a missing gallery", () => {
    expect(galleryImages("/pack.webp", undefined)).toEqual(["/pack.webp"]);
    expect(galleryImages("", null)).toEqual([]);
  });
});

describe("descriptionSnippet", () => {
  // The meta description and the JSON-LD copy are plain text, so the
  // description editor's formatting must not reach them.
  it("strips headings, list markers and emphasis", () => {
    expect(descriptionSnippet("## Overview\n- **Softens** rough skin\n- Fragrance free")).toBe(
      "Overview Softens rough skin Fragrance free",
    );
  });

  it("unwraps italic and bold copy", () => {
    expect(descriptionSnippet("*Light* and **rich** texture")).toBe("Light and rich texture");
  });

  it("drops horizontal rules and collapses whitespace", () => {
    expect(descriptionSnippet("First line\n\n---\n\nSecond   line&nbsp;here")).toBe(
      "First line Second line here",
    );
  });

  it("removes numbered markers", () => {
    expect(descriptionSnippet("1. Wash and dry feet\n2) Apply a small amount")).toBe(
      "Wash and dry feet Apply a small amount",
    );
  });

  it("keeps Arabic copy intact", () => {
    expect(descriptionSnippet("## نظرة عامة\n- **ينعّم** البشرة الخشنة")).toBe(
      "نظرة عامة ينعّم البشرة الخشنة",
    );
  });

  it("returns nothing for empty copy", () => {
    expect(descriptionSnippet("")).toBe("");
    expect(descriptionSnippet("  \n\n ")).toBe("");
  });
});
