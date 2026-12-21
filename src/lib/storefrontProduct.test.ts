import { describe, expect, it } from "vitest";
import { storefrontGallery, storefrontIdentity, storefrontProduct } from "./storefrontProduct";
import { lafesCampaigns } from "./lafesCampaigns";
import { findProductLandingTheme } from "./landingThemes";
import { productLandingAssets } from "./productLandingAssets";
import type { Product } from "./db";

describe("public product display", () => {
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
