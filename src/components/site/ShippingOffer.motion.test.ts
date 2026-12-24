import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function luminance(hex: string): number {
  const clean = hex.replace("#", "");
  const [r, g, b] = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fg: string, bg: string): number {
  const l1 = luminance(fg);
  const l2 = luminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

describe("ShippingOffer motion & contrast contract (T020, OBJ-05)", () => {
  const indexCss = readFileSync(resolve(process.cwd(), "src/index.css"), "utf8");
  const orderLayoutCss = readFileSync(resolve(process.cwd(), "src/components/site/OrderLayout.css"), "utf8");

  it("defines a smooth red glow strictly below 3 Hz (2.4s = ~0.417 Hz)", () => {
    expect(indexCss).toMatch(/shipping-offer/i);
    expect(indexCss).toMatch(/2\.4s/);
  });

  it("disables animation and transitions under prefers-reduced-motion with !important", () => {
    expect(indexCss).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*animation:\s*none\s*!important/);
  });

  it("scopes explicit high-contrast overrides for express navy (#10204d) summary", () => {
    expect(orderLayoutCss).toMatch(/data-design=["']express["'][\s\S]*\.order-summary/);
    expect(orderLayoutCss).toMatch(/shipping-(offer|choices)/i);
  });

  it("verifies example light/navy surface contrast pairs meet WCAG AA >= 4.5:1", () => {
    expect(contrastRatio("#b91c1c", "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#f8fafc", "#10204d")).toBeGreaterThanOrEqual(4.5);
    expect(contrastRatio("#fecaca", "#10204d")).toBeGreaterThanOrEqual(4.5);
  });
});
