# Public storefront indexing

**Tier** Medium, no exception. Scope covers the storefront, a read-only public catalog check, Search Console evidence and local verification. Production operations, Search Console submissions and changes to the partnerships site are outside this task.

## Serving model

Run `npm run build` for both the Vite client and the server bundle. Use the repository Docker image for integration checks. Vite dev and preview serve the SPA alone. Publishing only `dist/` loses the public HTML and dynamic sitemap. The image runs nginx on port 80 and the public renderer on loopback port 4174. If the renderer exits, the supervisor restarts it after three seconds and nginx continues serving the SPA and static assets. A failed nginx process still stops the container.

The container health check verifies the local `/curemed` rendering path. It can pass during a catalog outage. Before accepting a release, also run `docker exec curemed-web node /opt/curemed/check-storefront-ready.mjs` in the authorized environment, substituting the actual container name. Require exit code 0. This checks the local sitemap and the first listed product's initial HTML and canonical without following redirects. On failure, hold the rollout. Recheck after the catalog cache expires when verifying a configuration change.

The public renderer uses the same runtime Supabase URL and anonymous key as the storefront, with the Vite public values as fallback. It needs read access to the public products, active categories, product associations and storefront settings already consumed by the client. Never supply a service role. Public product rows are shared in memory for 30 seconds. Visibility and checkout settings are requested separately. Failed catalog reads produce HTTP 503 and no partial XML. The server and browser both suppress prices and offers unless the global visibility flag explicitly allows prices. Absent, hidden or closed sales settings must never be interpreted as proof of a purchasable offer.

Product edits retain unchanged category links and add new links before removing obsolete ones. During an edit the catalog can briefly show both the old and new categories. The separate reads and writes do not provide a transactional snapshot across concurrent edits.

The homepage canonical is `/curemed`. The optional root loader is retained. Real product UUIDs continue to load at their existing paths. The canonical, links and sitemap consistently prefer the current slug. A UUID under a previous brand redirects to its current brand and slug only if nginx proxies the previous brand path and the renderer recognizes that brand. Paths outside the nginx list fall through to the SPA. Filter parameters do not create additional canonicals. Empty active categories remain accessible with noindex. Missing products and unknown category slugs return 404. Validate each historical alias against a current product or category before adding it.

## Local checks

- Run `npm test`, `npx tsc -p tsconfig.app.json --noEmit` and `npm run build`. Run ESLint on changed TypeScript files.
- Build the image locally and use an isolated mock of the public catalog. Fetch `/sitemap.xml` from that image. For each production URL in the XML, request its path on the same local image (for example, `http://localhost:3000/kapiva`). Check for a direct 200, a single canonical equal to the original production URL, and one title, H1 and description before JavaScript. Inspect the rendered page after the SPA mounts as well.
- Delay the first product-list response on a brand and a category. The server links should stay visible until products, an empty result or a load error replace them. Stop the container normally and verify the process exits cleanly on the inherited `SIGQUIT`.
- Check a legacy UUID, a slug, a filtered brand, an empty category, a missing product and private routes. Inspect price visibility and checkout holds, including fetch failure. Check redirect destinations with and without campaign parameters.

## After an independently authorized release

Inspect the live HTTPS sitemap, actual edge redirects for HTTP and www, and both initial HTML and rendered HTML for representative brands, UUIDs, slug pages, categories and policies. Check Search Console URL Inspection for declared and selected canonicals separately. Resubmit the sitemap and request validation only after the live checks pass and the owner authorizes those actions. Review the groups again after 7–14 days. Redirect aliases are expected exclusions. Indexing and Google's canonical selection cannot be guaranteed by the local checks.
