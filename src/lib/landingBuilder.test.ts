import { describe, expect, it } from "vitest";
import {
  copy, createLandingDocument, findLandingProduct, instagramReelLink, isLandingPlainText, readLandingDocument,
  safeLandingLink, safeLandingMedia, SECTION_TYPES,
} from "./landingBuilder";
import type { Product } from "./db";
import type { HeroSlide } from "./heroSlides";

describe("landing document", () => {
  it("applies text constraints to each locale of legacy hero slides", () => {
    const asset = "asset:01234567-89ab-cdef-0123-456789abcdef";
    expect(isLandingPlainText("عناية يومية < 3")).toBe(true);
    expect(isLandingPlainText("https://example.com/learn")).toBe(true);
    for (const invalid of [asset, "http://example.com/learn", "<b>Title</b>", "https://example.com/a?token=private", "a\0b"]) {
      expect(isLandingPlainText(invalid)).toBe(false);
    }
    const slide = {
      id: "imported", is_active: true, media_type: "image", media_url: "https://example.com/hero.webp",
      title_en: asset, title_ar: "عناية يومية", subtitle_en: "  Everyday care  ", subtitle_ar: "<b>عناية</b>",
      cta_label_en: "Explore", cta_label_ar: "http://example.com/learn", cta_href: "/contact",
    } as HeroSlide;
    expect(createLandingDocument([slide]).sections[0].items[0]).toMatchObject({
      title: copy("", "عناية يومية"), description: copy("Everyday care", ""), label: copy("Explore", ""), href: "/contact",
    });
  });
  it("creates twenty ordered bilingual sections and keeps reels directly after films", () => {
    const draft = createLandingDocument();
    expect(draft.sections.map(({ type }) => type)).toEqual(SECTION_TYPES);
    expect(draft.sections).toHaveLength(20);
    expect(SECTION_TYPES.indexOf("reels")).toBe(SECTION_TYPES.indexOf("films") + 1);
    expect(readLandingDocument(JSON.parse(JSON.stringify(draft)))?.sections).toHaveLength(20);
  });

  it("rejects malformed documents and accepts a published subset", () => {
    const draft = createLandingDocument();
    expect(readLandingDocument({ ...draft, schemaVersion: 2 })).toBeNull();
    expect(readLandingDocument({ ...draft, pageKey: "flexitol" })).toBeNull();
    expect(readLandingDocument({ ...draft, sections: [draft.sections[0], draft.sections[0]] })).toBeNull();
    expect(readLandingDocument({ ...draft, sections: [] })?.sections).toEqual([]);
    expect(readLandingDocument({ ...draft, sections: [draft.sections[0]] })?.sections).toHaveLength(1);
  });

  it("removes unsafe fields from otherwise valid content", () => {
    const draft = createLandingDocument();
    draft.sections[0].items = [{
      id: "slide",
      title: copy("Hello", "أهلًا"),
      image: "https://media.example/storage/v1/object/sign/private/image.jpg",
      video: "data:video/mp4,private",
      href: "//evil.example",
    }];
    const result = readLandingDocument(draft);
    expect(result?.sections[0].items[0]).toEqual(expect.objectContaining({
      title: copy("Hello", "أهلًا"), image: undefined, video: undefined, href: undefined,
    }));
  });

  it("round-trips safe hero image pairs and discards invalid or non-hero mobile images", () => {
    const draft = createLandingDocument();
    const hero = draft.sections.find(({ type }) => type === "hero")!;
    const films = draft.sections.find(({ type }) => type === "films")!;
    const image = "https://example.com/desktop.webp";
    const mobile = { image: "asset:01234567-89ab-cdef-0123-456789abcdef" };
    const sections = [
      { ...hero, items: [
        { id: "responsive", image, mobile },
        { id: "public", image, mobile: { image: "https://example.com/mobile.webp" } },
        { id: "unsafe", image, mobile: { image: "https://example.com/mobile.webp?%74oken=placeholder" } },
        { id: "malformed", image, mobile: { image: 42 } },
        { id: "legacy", image },
      ] },
      { ...films, items: [{ id: "non-hero", image, mobile }] },
    ];
    const parsed = readLandingDocument(JSON.parse(JSON.stringify({ ...draft, sections })));
    expect(parsed?.sections[0].items[0]).toMatchObject({ image, mobile });
    expect(parsed?.sections[0].items[1]).toMatchObject({ image, mobile: { image: "https://example.com/mobile.webp" } });
    for (const item of [...parsed!.sections[0].items.slice(2), ...parsed!.sections[1].items]) {
      expect(item.image).toBe(image);
      expect(item).not.toHaveProperty("mobile.image", expect.anything());
    }
  });

  it("accepts supported asset refs, HTTPS and site links without accepting credential or signed URLs", () => {
    expect(safeLandingMedia("asset:01234567-89ab-cdef-0123-456789abcdef")).toBeTruthy();
    expect(safeLandingMedia("https://example.com/test.webp")).toBeTruthy();
    expect(safeLandingMedia("https://example.com/test.webp?%74oken=private")).toBeUndefined();
    expect(safeLandingLink("https://user:password@example.com")).toBeUndefined();
    expect(safeLandingLink("/%5cexample.com")).toBeUndefined();
    expect(safeLandingLink("#films")).toBe("#films");
    expect(safeLandingLink("/categories/skin-care")).toBe("/categories/skin-care");
  });

  it("normalizes only direct public Instagram reel URLs", () => {
    expect(instagramReelLink("https://instagram.com/reel/ABC_123/?igsh=123")).toBe("https://www.instagram.com/reel/ABC_123/");
    expect(instagramReelLink("https://example.com/reel/ABC_123/")).toBeUndefined();
    expect(instagramReelLink("https://www.instagram.com/p/ABC_123/")).toBeUndefined();
    expect(instagramReelLink("https://www.instagram.com/reel/ABC_123/embed/")).toBeUndefined();
  });

  it("resolves product links only against the current CureMed catalog", () => {
    const product = { id: "123", slug: "heel-balm", brand: "flexitol" } as Product;
    expect(findLandingProduct("/flexitol/product/heel-balm", [product])).toBe(product);
    expect(findLandingProduct("https://www.curemedkw.com/flexitol/product/123/", [product])).toBe(product);
    expect(findLandingProduct("https://example.com/flexitol/product/heel-balm", [product])).toBeUndefined();
    expect(findLandingProduct("/kapiva/product/heel-balm", [product])).toBeUndefined();
  });

  it("omits /about and /contact from createLandingDocument() default header links while preserving persisted documents", () => {
    const draft = createLandingDocument();
    const headerHrefs = draft.header.links.map((l) => l.href);
    expect(headerHrefs).not.toContain("/about");
    expect(headerHrefs).not.toContain("/contact");

    // Legacy published document remains unmutated when parsed
    const legacy = {
      ...draft,
      header: {
        ...draft.header,
        links: [
          { id: "old-about", enabled: true, title: copy("About", "من نحن"), href: "https://curemedkw.com/about/" },
          { id: "old-contact", enabled: true, title: copy("Contact", "تواصل"), href: "/contact?ref=nav#top" },
          { id: "custom", enabled: true, title: copy("Tips", "نصائح"), href: "/categories/skin-care" },
        ],
      },
    };
    const parsed = readLandingDocument(JSON.parse(JSON.stringify(legacy)));
    expect(parsed?.header.links.map((l) => l.href)).toEqual([
      "https://curemedkw.com/about/",
      "/contact?ref=nav#top",
      "/categories/skin-care",
    ]);
  });
});
