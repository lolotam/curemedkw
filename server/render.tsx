import type { ComponentProps, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HelmetProvider, type HelmetServerState } from "react-helmet-async";
import { Seo } from "../src/components/site/Seo";
import { BRANDS, BRAND_LIST, slugToBrand } from "../src/lib/brands";
import {
  RELEASES_SALES_IMAGE,
  RELEASES_SALES_PATH,
  absoluteUrl,
  absoluteImageUrl,
  buildProductJsonLd,
  productTitle,
  releasesSalesInitialDescription,
  releasesSalesInitialTitle,
} from "../src/lib/siteSeo";
import { displayPolicy, pathFor, type Product, type Catalog, type publicStore } from "./catalog";
import { storefrontIdentity } from "../src/lib/storefrontProduct";
import { descriptionSnippet } from "../src/components/site/FlexitolLandingContent";
import { ProductDescription } from "../src/components/site/ProductDescription";

const pages = {
  "/curemed": ["Curemed — Pharmaceuticals & Medical Supplies in Kuwait",
    "Discover Curemed’s pharmaceutical, skin care, personal care and wellness brands in Kuwait."],
  "/about": ["About Curemed — Pharmaceuticals & Medical Supplies in Kuwait",
    "Learn about Curemed, a Kuwait-based pharmaceuticals and medical supplies company partnering with global brands across skin, body and wellness."],
  "/contact": ["Contact Curemed — Pharmacies & Customer Support in Kuwait",
    "Get in touch with Curemed in Kuwait for partnerships and product enquiries."],
  "/privacy-policy": ["Privacy Policy — Curemed Kuwait",
    "How Curemed collects, uses and protects your personal information when you use our website and services in Kuwait."],
  "/terms-of-service": ["Terms of Service — Curemed Kuwait",
    "The terms that apply when you browse, order from and use the Curemed website and services in Kuwait."],
};

type Store = ReturnType<typeof publicStore>;
type Result = { status: number; body: string; location?: string; xml?: boolean };
const redirect = (path: string): Result => ({ status: 301, location: absoluteUrl(path), body: "" });
const categoryPath = (slug: string) => "/categories/" + encodeURIComponent(slug);

function sitemap(data: Catalog): Result {
  const urls = new Set([
    ...Object.keys(pages),
    RELEASES_SALES_PATH,
    ...BRAND_LIST.map(b => "/" + b.slug),
    ...data.categories.filter(c => data.members.has(c.id)).map(c => categoryPath(c.slug)),
    ...data.products.map(pathFor),
  ]);
  const items = [...urls].map(path => "<url><loc>" + absoluteUrl(path) + "</loc></url>");
  return { status: 200, xml: true, body: '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + items.join("\n") + "\n</urlset>" };
}

// Use the same Helmet component as the SPA. Escaped catalog text is visible to
// everyone until the interactive route has mounted. No database rows in scripts.
function page(shell: string, seo: ComponentProps<typeof Seo>, content: ReactNode, status = 200): Result {
  const context = {} as { helmet: HelmetServerState };
  const html = renderToStaticMarkup(
    <HelmetProvider context={context}>
      <Seo {...seo} />
      {content !== null && <main id="store-preview" className="container py-10 space-y-5">
        <div id="store-start" role="status">Curemed</div>
        <a className="font-bold" href="/curemed">Curemed Kuwait</a>
        {content}
      </main>}
    </HelmetProvider>,
  );
  const { title, meta, link, script } = context.helmet;
  const head = [title, meta, link, script].join("\n");
  const body = shell.replace(/<title>[^<]*<\/title>/, () => head)
    .replace('<div id="root"></div>', match => html + match);
  return { status, body };
}

function list(products: Product[]) {
  return <ul className="grid sm:grid-cols-2 gap-3">{products.map(p =>
    <li key={p.id}><a className="underline" href={pathFor(p)}>{p.name} {p.size}</a></li>)}</ul>;
}

/**
 * Releases & Sales first response: one bilingual h1, both introductions, and
 * escaped canonical product links — or a bilingual empty state linking home.
 * No amount, buying action, raw row payload or purchase schema here: the
 * collection page never advertises prices.
 */
function releasesSalesPage(shell: string, data: Catalog): Result {
  const selected = data.products.filter(p => p.is_offer_release === true);
  return page(shell, {
    path: RELEASES_SALES_PATH,
    title: releasesSalesInitialTitle,
    description: releasesSalesInitialDescription,
    image: RELEASES_SALES_IMAGE,
  }, <>
    <h1 className="text-3xl font-bold">
      <span lang="en" dir="ltr">Releases &amp; Sales</span>
      {" "}
      <span lang="ar" dir="rtl">الجديد والعروض</span>
    </h1>
    <p>Explore new releases and selected offers from CureMed Kuwait.</p>
    <p lang="ar" dir="rtl">اكتشف أحدث المنتجات والعروض المختارة من كيورميد الكويت.</p>
    {selected.length
      ? list(selected)
      : <>
        <p>No releases or offers yet.</p>
        <p><a className="underline" href="/curemed">Back to CureMed</a></p>
        <p lang="ar" dir="rtl">لا توجد منتجات جديدة أو عروض حاليًا. <a className="underline" href="/curemed">العودة إلى كيورميد</a></p>
      </>}
  </>);
}

function productPage(shell: string, p: Product, policy: ReturnType<typeof displayPolicy>) {
  const brand = BRANDS[p.brand];
  const path = pathFor(p);
  const { name, nameAr, size, mainImage } = storefrontIdentity(p.brand, p.slug || "", p.name, p.name_ar || "", p.size, p.main_image);
  const description = descriptionSnippet(p.short_description || p.long_description || "") || name + " at Curemed Kuwait";
  const arabicName = nameAr.trim();
  const arabicDescription = descriptionSnippet(p.short_description_ar || "");
  const image = absoluteImageUrl(mainImage);
  const status = { in_stock: "In stock", low_stock: "Low stock", out_of_stock: "Out of stock" }[p.stock_status];
  const seo = {
    path, title: productTitle(name, brand.name, size), description: description.slice(0, 160), image,
    jsonLd: buildProductJsonLd({
      name, alternateName: nameAr, sku: p.sku, brandName: brand.name, description: description.slice(0, 500),
      images: [image], price: p.price, stockStatus: p.stock_status,
      includeOffer: policy.offer && !!status, url: absoluteUrl(path),
    }),
  };
  return page(shell, { ...seo, ogType: "product" }, <>
    <p><a href={"/" + brand.slug}>{brand.name}</a></p>
    <h1 className="text-3xl font-bold">{name}</h1>
    {image && <img width="256" height="256" className="object-contain" src={image} alt={name} />}
    {size && <p>{size}</p>}
    {p.sku && <p>SKU <bdi>{p.sku}</bdi></p>}
    <p>{description}</p>
    {p.long_description && p.short_description && p.long_description !== p.short_description &&
      <ProductDescription text={p.long_description} />}
    {(arabicName || arabicDescription) && <section lang="ar" dir="rtl">
      {arabicName && <h2>{arabicName}</h2>}
      {arabicDescription && <p>{arabicDescription}</p>}
    </section>}
    {policy.publicPrice && Number.isFinite(p.price) && p.price > 0 && <p>{p.price.toFixed(3)} KWD</p>}
    {status && <p>{status}</p>}
  </>);
}

function missing(shell: string, path: string): Result {
  return page(shell, { path, noindex: true, title: "Page not found | Curemed", description: "Page not found." },
    <h1>Page not found</h1>, 404);
}

const aliases = new Map([
  ["/home", "/curemed"], ["/products", "/curemed"], ["/about-us", "/about"],
  ["/contact-us", "/contact"], ["/terms-and-conditions", "/terms-of-service"],
]);

// Only aliases with an identifiable replacement. Unmapped slugs stay missing.
const categoryAliases = new Map([
  ["feet", "foot-care"], ["hands", "hand-care"], ["hands-rang", "hand-care"],
  ["body", "body-care"], ["kids", "kids-care"],
]);
const productAliases = new Map([
  ["flexitol-sensitive-skin-lotion-250-ml", "sensitive-skin-lotion"],
  ["flexitol-sensitive-skin-wash-250ml", "sensitive-skin-wash"],
  ["nada-breath-belly-freshener-honey-lemon-flavour-30-capsules", "nada-breath-belly-freshener-sugar-free-30cap-honey-lemon"],
]);

function staticMetadata(path: keyof typeof pages): ComponentProps<typeof Seo> {
  const [title, description] = pages[path];
  const jsonLd = path === "/curemed" ? [
    { "@context": "https://schema.org", "@type": "Organization", name: "Curemed",
      url: absoluteUrl(path), logo: absoluteUrl("/favicon.png"), areaServed: "KW" },
    { "@context": "https://schema.org", "@type": "WebSite", name: "Curemed", url: absoluteUrl(path) },
  ] : undefined;
  return { path, title, description, jsonLd };
}

export async function render(shell: string, pathname: string, store: Store): Promise<Result> {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") {
    if (!await store.loaderEnabled()) return redirect("/curemed");
    // Preserve the loader body while sharing the canonical homepage head.
    return page(shell, staticMetadata("/curemed"), null);
  }
  if (aliases.has(path)) return redirect(aliases.get(path)!);
  // Handled explicitly before the generic pages and brand dispatch. The
  // trailing slash falls through to the shared 301 normalization below.
  if (path === RELEASES_SALES_PATH) {
    if (path !== pathname) return redirect(path);
    return releasesSalesPage(shell, await store.catalog());
  }
  if (Object.prototype.hasOwnProperty.call(pages, path)) {
    if (path !== pathname) return redirect(path);
    const seo = staticMetadata(path as keyof typeof pages);
    return page(shell, seo, <>
      <h1 className="text-3xl font-bold">{seo.title}</h1><p>{seo.description}</p>
      <nav className="flex flex-wrap gap-4">{BRAND_LIST.map(b =>
        <a key={b.key} href={"/" + b.slug}>{b.name}</a>)}</nav>
      <nav className="flex flex-wrap gap-4">{Object.entries(pages).map(([url, [label]]) =>
        <a key={url} href={url}>{label.split(" — ")[0]}</a>)}
        <a href={RELEASES_SALES_PATH}>Releases &amp; Sales</a>
      </nav>
    </>);
  }
  if (path === "/sitemap.xml") return sitemap(await store.catalog());
  const parts = path.slice(1).split("/");
  let key: string;
  try { key = decodeURIComponent(parts.at(-1)!); } catch { return missing(shell, path); }
  const brand = slugToBrand(parts[0]);
  if (parts.length === 1 && brand) {
    if (path !== pathname) return redirect(path);
    const meta = BRANDS[brand];
    const products = (await store.catalog()).products.filter(p => p.brand === brand);
    return page(shell, {
      path, title: meta.name + " — Curemed Kuwait", description: meta.seo.en,
      jsonLd: { "@context": "https://schema.org", "@type": "Brand", name: meta.name, url: absoluteUrl(path) },
    }, <>
      <h1 className="text-3xl font-bold">{meta.name}</h1><p>{meta.about.en}</p>
      {list(products)}
    </>);
  }
  if (parts.length === 2 && ["category", "product-category", "categories"].includes(parts[0])) {
    const data = await store.catalog();
    if (parts[0] === "product-category" && slugToBrand(key)) return redirect("/" + key);
    const group = data.categories.find(c => c.slug === key)
      ?? data.categories.find(c => c.slug === categoryAliases.get(key));
    if (!group) return missing(shell, path);
    if (pathname !== categoryPath(group.slug)) return redirect(categoryPath(group.slug));
    const products = data.members.get(group.id) ?? [];
    return page(shell, { path, noindex: products.length === 0, title: group.name_en + " — Curemed Kuwait",
      description: "Browse " + products.length + " " + group.name_en + " products at Curemed Kuwait." },
      <><h1 className="text-3xl font-bold">{group.name_en}</h1>{list(products)}</>);
  }
  const oldProduct = parts.length === 2 && parts[0] === "product";
  if (oldProduct || (brand && parts.length === 3 && parts[1] === "product")) {
    const [data, settings] = await Promise.all([store.catalog(), store.settings()]);
    const p = data.find(key) ?? (oldProduct ? data.find(productAliases.get(key) ?? "") : undefined);
    if (!p) return missing(shell, path);
    if (!oldProduct && p.brand !== brand && p.id !== key) return missing(shell, path);
    if (oldProduct || path !== pathname || p.brand !== brand) return redirect(pathFor(p));
    return productPage(shell, p, displayPolicy(settings, p.brand));
  }
  return missing(shell, path);
}
