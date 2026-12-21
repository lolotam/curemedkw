import { describe, expect, it } from "vitest";
import { storefrontGallery, storefrontIdentity, storefrontProduct } from "./storefrontProduct";
import { lafesCampaigns } from "./lafesCampaigns";
import { findProductLandingTheme } from "./landingThemes";
import { productLandingAssets } from "./productLandingAssets";
import type { Product } from "./db";

describe("public product display", () => {
  it("keeps the HL-90B retail pack separate from the imported pouch and wholesale listing", () => {
    const pouch = "/aab34e72-427d-460b-9f9d-af9151090c1e.png";
    const original = {
      brand: "hualunhongli", slug: "hualun-self-heating-fir-theraplast-last-12-hours-4pcs",
      name: "HUALUN SELF HEATING FIR THERAPLAST LAST 12 HOURS 4PCS", size: "19x7cm",
      nameAr: "اسم جديد", gallery: [pouch, "/new.png"],
      longDescriptionAr: "- يجب وضع لاصقة Gynecologic Moxa Plaster فوق الملابس.\n- **شروط الدفع**: L/C\n- نص جديد",
      usage: "1. Open. 2. Follow the leaflet.", usageAr: "1. افتح. 2. راجع النشرة.",
      benefits: ["Dispels toxins", "Custom"], benefitsAr: ["طرد السموم", "نص جديد"],
      ingredients: ["Activated carbon"], ingredientsAr: [],
    } as Product;
    expect(storefrontProduct(original)).toMatchObject({
      name: "Hualun Self-Heating FIR Theraplast (4 Patches)", nameAr: "اسم جديد", size: "19 × 7 cm",
      gallery: ["/new.png"], longDescriptionAr: "- نص جديد",
      usage: "1. Open.\n2. Follow the leaflet.", usageAr: "1. افتح.\n2. راجع النشرة.",
      benefits: ["Custom"], benefitsAr: ["نص جديد"], ingredientsAr: ["الكربون المنشّط"],
    });
    expect(original.gallery).toHaveLength(2);
    expect(storefrontProduct({ ...original, slug: "different-pack" }).gallery).toEqual(original.gallery);
    expect(storefrontProduct({ ...original, brand: "abc" }).longDescriptionAr).toBe(original.longDescriptionAr);
  });

  it("uses the verified Citrus pack only for the incorrect imported image", () => {
    const slug = "lafe-s-deodorant-stick-citrus-bergamot-active";
    const old = "/3f84ea3a-735b-4d4c-8d28-29fe3f0d0680.png";
    const identity = (brand: string, url: string) => storefrontIdentity(brand, slug, "Citrus", "اسم", "", url);
    expect(identity("lafes", old).mainImage).toBe(`/landing/lafes/${slug}/pack.webp`);
    expect(identity("lafes", "/replacement.jpg").mainImage).toBe("/replacement.jpg");
    expect(identity("abc", old).mainImage).toBe(old);
  });

  it("repairs the placeholder and localizes exact ingredients without mutating editor data", () => {
    const saved = {
      slug: "lafe-s-deodorant-stick-lavender-aloe-soothe", brand: "lafes",
      nameAr: '"', size: "2.25 OZ/6G", ingredientsAr: ["Lavender essential oil", "Custom"],
    } as Product;
    expect(storefrontProduct(saved)).toMatchObject({
      nameAr: "مزيل عرق لافز ستيك باللافندر والألوفيرا", size: "2.25 oz",
      ingredientsAr: ["زيت اللافندر العطري", "Custom"],
    });
    expect(saved.nameAr).toBe('"');
    expect(storefrontProduct({ ...saved, nameAr: "عنوان جديد" }).nameAr).toBe("عنوان جديد");
  });

  it("excludes share buttons and retains product photos", () => {
    expect(storefrontGallery(["https://pinterest.com/pin/create/button/?media=test", "http://lafes.com/p.jpg", "/a.jpg"]))
      .toEqual(["https://lafes.com/p.jpg", "/a.jpg"]);
  });

  it("has a distinct campaign for each pack and respects removed Gold artwork", () => {
    expect(new Set(lafesCampaigns.map(item => item.slug)).size).toBe(20);
    const theme = findProductLandingTheme("gold_landing", "lafes");
    const { slug } = lafesCampaigns[0];
    const art = productLandingAssets(theme, "lafes", slug, { ingredients: [] });
    expect(art.highlights).toEqual([`/landing/lafes/${slug}/highlights.webp`]);
    expect(art.ingredients).toEqual([]);
  });
});
