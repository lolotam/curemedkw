import { describe, expect, it } from "vitest";
import {
  SITE_ORIGIN,
  absoluteImageUrl,
  absoluteUrl,
  buildProductJsonLd,
  productCanonicalPath,
  productTitle,
  serializeJsonLd,
} from "./siteSeo";

const base = {
  name: "Cream",
  images: ["https://cdn.example.com/a.jpg"],
  description: "d",
  brandName: "Kapiva",
  url: "https://curemedkw.com/kapiva/product/cream",
  price: 4.5,
  stockStatus: "in_stock",
  includeOffer: true,
};

describe("absoluteUrl", () => {
  it("uses the production origin, including for /curemed", () => {
    expect(SITE_ORIGIN).toBe("https://curemedkw.com");
    expect(absoluteUrl("/curemed")).toBe("https://curemedkw.com/curemed");
    expect(absoluteUrl("about")).toBe("https://curemedkw.com/about");
  });
  it("drops query and hash", () => {
    expect(absoluteUrl("/kapiva?utm=x#top")).toBe("https://curemedkw.com/kapiva");
  });
  it("never contains a preview host", () => {
    expect(absoluteUrl("/x")).not.toContain("lovable");
  });
});

describe("absoluteImageUrl", () => {
  it("accepts http(s), resolves root-relative, rejects unsafe", () => {
    expect(absoluteImageUrl("https://a.b/c.png")).toBe("https://a.b/c.png");
    expect(absoluteImageUrl("/assets/x.png")).toBe("https://curemedkw.com/assets/x.png");
    expect(absoluteImageUrl("javascript:alert(1)")).toBeUndefined();
    expect(absoluteImageUrl("data:image/png;base64,AAAA")).toBeUndefined();
    expect(absoluteImageUrl("//evil.example/x.png")).toBeUndefined();
    expect(absoluteImageUrl("")).toBeUndefined();
    expect(absoluteImageUrl(null)).toBeUndefined();
  });
});

describe("serializeJsonLd", () => {
  it("cannot break out of a script element and round-trips", () => {
    const data = { name: "</script><script>alert(1)</script> & \u2028" };
    const out = serializeJsonLd(data);
    expect(out).not.toMatch(/[<>&\u2028\u2029]/);
    expect(JSON.parse(out)).toEqual(data);
  });
});

describe("productCanonicalPath", () => {
  it("prefers slug, falls back to id", () => {
    expect(productCanonicalPath("kapiva", { slug: "cream", id: "u" })).toBe("/kapiva/product/cream");
    expect(productCanonicalPath("kapiva", { slug: "", id: "0b1c" })).toBe("/kapiva/product/0b1c");
    expect(productCanonicalPath("kapiva", { slug: null, id: "0b1c" })).toBe("/kapiva/product/0b1c");
  });
});

describe("productTitle", () => {
  it("keeps a single brand and size in localized product titles", () => {
    expect(productTitle("Lafe's Spray 4 oz", "Lafe's", "4 oz")).toBe("Lafe's Spray 4 oz | Curemed Kuwait");
    expect(productTitle("بخاخ لافز 4 أونصات", "لافز", "4 أونصات", "ar")).toBe("بخاخ لافز 4 أونصات | كيورميد الكويت");
    expect(productTitle("علاج 100 مل", "ABC", "100 مل", "ar", "55035")).toBe("علاج 100 مل · 55035 — ABC | كيورميد الكويت");
    expect(productTitle("غسول فليكستول", "فليكسيتول", "", "ar")).toBe("غسول فليكستول | كيورميد الكويت");
  });
  it.each([
    ["Facial Wash 100Ml", "100ml"],
    ["Lotion 200 ML (Black)", "200ml"],
    ["Cream 30G", " 30 gm "],
    ["Lip Balm 10gm-Sensitive", "10 g"],
    ["Serum 2.5\u00a0mL", "2.5ml"],
    ["Femigel 5x7ml", "5 × 7 ml"],
    ["لوشن 250 مل", "250 مل"],
    ["Mint 30Cap-Peppermint", "30 capsules"],
    ["مناديل للوجه 24 منديلًا من أستراليان", "24 قطعة"],
    ["Body Wash", "  "],
  ])("keeps the original name for %s", (name, size) => {
    expect(productTitle(name, "Brand", size)).toBe(name + " — Brand | Curemed Kuwait");
  });

  it.each([
    ["Serum", "30ml"],
    ["Wash 150ml", "50ml"],
    ["Oil 2.5ml", "5ml"],
    ["Cream 50mg", "50g"],
    ["Balm 28g", "28g, 56g, 112g"],
  ])("keeps a distinct size for %s", (name, size) => {
    expect(productTitle(name, "Brand", size)).toBe(name + " (" + size + ") — Brand | Curemed Kuwait");
  });
});

describe("buildProductJsonLd", () => {
  it("emits offers only when includeOffer is true", () => {
    expect(buildProductJsonLd(base).offers).toMatchObject({ price: 4.5, priceCurrency: "KWD" });
    expect(buildProductJsonLd({ ...base, includeOffer: false })).not.toHaveProperty("offers");
  });
  it("omits offers for non-positive or non-finite prices", () => {
    expect(buildProductJsonLd({ ...base, price: 0 })).not.toHaveProperty("offers");
    expect(buildProductJsonLd({ ...base, price: Number.NaN })).not.toHaveProperty("offers");
  });
  it("does not advertise unknown stock as available", () => {
    expect(buildProductJsonLd({ ...base, stockStatus: "unknown" })).not.toHaveProperty("offers");
  });
  it("maps out_of_stock availability and filters bad images", () => {
    const ld = buildProductJsonLd({ ...base, stockStatus: "out_of_stock", images: ["", "data:x", "/a.png"] });
    expect((ld.offers as { availability: string }).availability).toBe("https://schema.org/OutOfStock");
    expect(ld.image).toEqual(["https://curemedkw.com/a.png"]);
  });
});
