// @vitest-environment node
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
    expect(new Set(urls).size).toBe(16);
    expect(urls).toContain(site + "/releases-sales");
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

describe("Releases & Sales SSR, catalog projection and nginx allowlist (T014)", () => {
  it("normalizes is_offer_release strictly via === true and deduplicates by id in catalog()", () => {
    const out = catalog(
      [
        { ...item, id: "p1", slug: "s1", is_offer_release: true },
        { ...item, id: "p1", slug: "s1-dup", is_offer_release: false },
        { ...item, id: "p2", slug: "s2", is_offer_release: "true" as unknown as boolean },
        { ...item, id: "p3", slug: "s3" },
      ],
      [],
      [],
    );
    expect(out.products.map((p) => p.id)).toEqual(["p1", "p2", "p3"]);
    expect(out.products.map((p) => p.is_offer_release)).toEqual([true, false, false]);
  });

  it("retries ONCE with previous explicit projection on strict missing is_offer_release column error (HTTP 400)", async () => {
    const urls: URL[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: URL) => {
      urls.push(new URL(url.toString()));
      if (!url.pathname.endsWith("/products")) return Response.json([]);
      if ((url.searchParams.get("select") ?? "").includes("is_offer_release")) {
        return Response.json(
          { code: "42703", message: "column products.is_offer_release does not exist" },
          { status: 400 },
        );
      }
      return Response.json([item], { headers: { "Content-Range": "0-0/1" } });
    }));
    const store = publicStore("https://catalog.example", "test");
    const result = await store.catalog();
    expect(result.products).toHaveLength(1);
    expect(result.products[0].is_offer_release).toBe(false);
    const productUrls = urls.filter((u) => u.pathname.endsWith("/products"));
    expect(productUrls).toHaveLength(2);
    expect(productUrls[0].searchParams.get("select")).toContain("is_offer_release");
    expect(productUrls[1].searchParams.get("select")).not.toContain("is_offer_release");
  });

  it.each([
    [403, { code: "42501", message: "permission denied for table products" }],
    [400, { code: "42703", message: "column products.other_col does not exist" }],
    [400, { code: "PGRST204", message: "Could not find the 'is_offer_release' column of 'orders' in the schema cache" }],
    [500, { status: 400, code: "42703", message: 'column "is_offer_release" does not exist' }],
    [503, { message: "service unavailable" }],
  ])("never downgrades non-matching product read errors (%s %o)", async (status, body) => {
    const fetcher = vi.fn(async (url: URL) => {
      if (!url.pathname.endsWith("/products")) return Response.json([]);
      return Response.json(body, { status });
    });
    vi.stubGlobal("fetch", fetcher);
    const store = publicStore("https://catalog.example", "test");
    await expect(store.catalog()).rejects.toThrow();
    const productCalls = fetcher.mock.calls.filter(([u]) => (u as URL).pathname.endsWith("/products"));
    expect(productCalls).toHaveLength(1);
  });

  it("renders bilingual /releases-sales HTML (populated & empty), redirects trailing slash, and links from /curemed nav", async () => {
    const selected = { ...item, is_offer_release: true };
    const populated = await render(shell, "/releases-sales", fixture([selected]));
    expect(populated.status).toBe(200);
    expect(populated.body.match(/<h1\b/g)).toHaveLength(1);
    expect(populated.body).toContain('lang="en"');
    expect(populated.body).toContain('lang="ar"');
    expect(populated.body).toContain('rel="canonical" href="' + site + '/releases-sales"');
    expect(populated.body).toContain('property="og:image" content="' + site + '/favicon.png"');
    expect(populated.body).toContain(current);
    expect(populated.body).not.toMatch(/12\.345|"offers"|<\/script><b>/);

    const empty = await render(shell, "/releases-sales", fixture([{ ...item, is_offer_release: false }]));
    expect(empty.status).toBe(200);
    expect(empty.body).not.toContain(current);
    expect(empty.body).toContain('href="/curemed"');

    const slash = await render(shell, "/releases-sales/", fixture([selected]));
    expect(slash.location).toBe(site + "/releases-sales");

    const home = await render(shell, "/curemed", fixture([selected]));
    expect(home.body).toMatch(/<nav\b[^>]*>[\s\S]*href="\/releases-sales"[\s\S]*<\/nav>/);
  });

  it("includes releases-sales in nginx.conf public allowlist without exposing private routes", () => {
    const conf = readFileSync(resolve(process.cwd(), "nginx.conf"), "utf-8");
    const match = conf.match(/location\s+~\s+\^\/\(\?:[\s\S]*?\)\s*\{/);
    expect(match).not.toBeNull();
    expect(match![0]).toContain("releases-sales");
    expect(match![0]).not.toMatch(/\b(admin|account|checkout)\b/);
  });
});
