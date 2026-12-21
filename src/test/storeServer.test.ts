// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";
import { catalog, type Product, publicStore } from "../../server/catalog";
import { render } from "../../server/render";
import { storefrontHref } from "@/lib/siteSeo";

const shell = '<html><head><title>Default</title></head><body><div id="root"></div></body></html>';
const item: Product = {
  id: "0b1c2d3e-0000-4000-8000-000000000001", slug: "tea-tree", brand: "abc",
  name: "Oil </script><b>", size: "20 ml", price: 12.345,
  short_description: "Skin care & more", long_description: "Detailed information",
  main_image: "/oil.webp", stock_status: "low_stock",
};
const current = "/australian-bodycare/product/tea-tree";
const site = "https://curemedkw.com";
function fixture(products = [item]) {
  return {
    catalog: async () => catalog(products, [
      { id: "a", slug: "hand-care", name_en: "Hand Care", is_active: true },
      { id: "b", slug: "private", name_en: "Hidden", is_active: false },
      { id: "c", slug: "empty", name_en: "Empty", is_active: true },
    ], [{ product_id: item.id, category_id: "a" }]),
    settings: async (): Promise<{key: string; value: unknown}[]> => [],
    loaderEnabled: async () => false,
  };
}
afterEach(() => vi.unstubAllGlobals());

describe("Public HTML before JavaScript", () => {
  it.each([
    ["زيت الشاي", " ", "<h2>زيت الشاي</h2>"],
    [" ", "**عناية يومية**", "<p>عناية يومية</p>"],
    [" ", "---", ""],
  ])("renders available Arabic product fields independently (%s, %s)", async (name_ar, short_description_ar, content) => {
    const { body } = await render(shell, current, fixture([{ ...item, name_ar, short_description_ar }]));
    const section = '<section lang="ar" dir="rtl">';
    if (content) expect(body).toContain(section + content + "</section>");
    else expect(body).not.toContain(section);
  });

  it("exposes both product names and the public SKU without inventing an offer", async () => {
    const product = { ...item, name_ar: "زيت شجرة الشاي", short_description_ar: "وصف بالعربية", sku: "ABC-2" };
    const { body } = await render(shell, current, fixture([product]));
    expect(body).toContain('lang="ar" dir="rtl"');
    expect(body).toContain("وصف بالعربية");
    const ld = JSON.parse(body.match(/application\/ld\+json"[^>]*>(.*?)<\/script>/s)![1]);
    expect(ld).toMatchObject({ url: site + current, alternateName: product.name_ar, sku: product.sku });
    expect(ld).not.toHaveProperty("offers");
  });
  it("keeps the accessible startup indicator and crawlable links in the same removable preview", async () => {
    const { body } = await render(shell, "/curemed", fixture());
    expect(body).toMatch(/<main id="store-preview"[^>]*><div id="store-start" role="status">Curemed<\/div>/);
    expect(body).toContain('href="/kapiva"');
    expect(body).toContain('application/ld+json');
  });
  it("renders every sitemap entry with a single canonical, H1 and real content", async () => {
    const store = fixture();
    const xml = (await render(shell, "/sitemap.xml", store)).body;
    expect(xml).toContain(site + current);
    expect(xml).toContain("/categories/hand-care");
    expect(xml).not.toMatch(/private|empty|lovable|\/home|<loc>[^<]*\?/);
    const urls = Array.from(xml.matchAll(/<loc>(.*?)<\/loc>/g), m => m[1]);
    expect(new Set(urls).size).toBe(15);
    for (const url of urls) {
      const result = await render(shell, new URL(url).pathname, store);
      expect(result.status).toBe(200);
      expect(result.body.match(/rel="canonical"/g)).toHaveLength(1);
      expect(result.body).toContain('href="' + url + '"');
      expect(result.body.match(/<h1\b/g)).toHaveLength(1);
      expect(result.body).not.toMatch(/noindex|lovable/);
    }
  });
  it("keeps UUID access, escapes dynamic text and withholds unknown prices", async () => {
    const r = await render(shell, "/australian-bodycare/product/" + item.id, fixture());
    expect(r.status).toBe(200);
    expect(r.body).toContain(site + current);
    expect(r.body).toContain("Detailed information");
    expect(r.body).toContain("Low stock");
    expect(r.body).not.toMatch(/12\.345|offers|<\/script><b>/);
    expect(JSON.parse(r.body.match(/application\/ld\+json"[^>]*>(.*?)<\/script>/s)![1]).name).toBe(item.name);
  });
  it.each([[false, true, true], [false, false, false], [true, true, false]])(
    "honors hidden=%s and shopping=%s", async (hidden, shoppingEnabled, offer) => {
      const store = fixture();
      store.settings = async () => [
        { key: "price_visibility", value: { global: false, brands: { abc: hidden } } },
        { key: "ecommerce_mode", value: { shoppingEnabled } },
      ];
      const { body } = await render(shell, current, store);
      expect(body.includes("12.345")).toBe(!hidden);
      expect(body.includes('"offers"')).toBe(offer);
    },
  );
  it.each([null, {}, { shoppingEnabled: "true" }])("omits offers with an unconfirmed sales mode %j", async mode => {
    const store = fixture();
    store.settings = async () => [
      { key: "price_visibility", value: { global: false, brands: { abc: false } } },
      { key: "ecommerce_mode", value: mode },
    ];
    const { body } = await render(shell, current, store);
    expect(body).not.toContain('"offers"');
  });
  it("distinguishes inactive, missing, and empty categories", async () => {
    const store = fixture();
    for (const path of ["/categories/private", "/categories/missing", current + "-absent"]) {
      expect((await render(shell, path, store)).status).toBe(404);
    }
    const empty = await render(shell, "/categories/empty", store);
    expect(empty.status).toBe(200);
    expect(empty.body).toContain("noindex");
  });
  it("redirects known aliases once and keeps the optional root loader", async () => {
    const store = fixture();
    for (const path of ["/category/hands/", "/product-category/hand-care/"]) {
      expect((await render(shell, path, store)).location).toBe(site + "/categories/hand-care");
    }
    expect((await render(shell, "/", store)).location).toBe(site + "/curemed");
    expect((await render(shell, "/lafes/product/" + item.id, store)).location).toBe(site + current);
    store.loaderEnabled = async () => true;
    const loader = await render(shell, "/", store);
    const home = await render(shell, "/curemed", store);
    expect(loader.status).toBe(200);
    expect(loader.location).toBeUndefined();
    expect(loader.body.split("</head>")[0]).toBe(home.body.split("</head>")[0]);
    expect(loader.body).toContain('rel="canonical" href="' + site + '/curemed"');
    expect(loader.body).toContain('property="og:url" content="' + site + '/curemed"');
    expect(loader.body).toContain('name="twitter:description"');
    expect(loader.body.split("</head>")[1]).toBe(shell.split("</head>")[1]);
    expect(loader.body).not.toContain("store-preview");
  });
  it("does not retain failed reads, paginates under API limits, shares successful reads", async () => {
    let attempts = 0;
    const fetcher = vi.fn(async (url: URL) => {
      if (!url.pathname.endsWith("/products")) return Response.json([]);
      attempts++;
      if (attempts === 1) return new Response("unavailable", {status: 503});
      const second = url.searchParams.get("offset") === "1";
      return Response.json([second ? { ...item, id: "second", slug: "second" } : item],
        { headers: { "Content-Range": second ? "1-1/2" : "0-0/2" } });
    });
    vi.stubGlobal("fetch", fetcher);
    const store = publicStore("https://catalog.example", "test");
    await expect(store.catalog()).rejects.toThrow();
    expect((await store.catalog()).products).toHaveLength(2);
    await store.catalog();
    expect(attempts).toBe(3);
  });
  it("rewrites legacy store buttons only", () => {
    expect(storefrontHref("https://curemedkw.lovable.app/home?source=ad#top")).toBe("/curemed?source=ad#top");
    expect(storefrontHref("https://example.com/home")).toBe("https://example.com/home");
  });
});
