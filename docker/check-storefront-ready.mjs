// Release check, separate from process health. Keep all requests on loopback.
const signal = AbortSignal.timeout(15000);
async function localPage(path) {
  const response = await fetch("http://127.0.0.1" + path, { redirect: "error", signal });
  if (response.status !== 200) throw new Error(`Storefront returned HTTP ${response.status}`);
  return response.text();
}

const xml = await localPage("/sitemap.xml");
const product = xml.match(/<loc>https:\/\/curemedkw\.com(\/[^/<]+\/product\/[^/<]+)<\/loc>/);
if (!product) throw new Error("No production product URL in the local sitemap");

const html = await localPage(product[1]);
const canonical = `rel="canonical" href="https://curemedkw.com${product[1]}"`;
if (!html.includes('id="store-preview"') || !html.includes(canonical)) {
  throw new Error("Product HTML or canonical missing from the local storefront");
}
console.log("Storefront catalog ready");
