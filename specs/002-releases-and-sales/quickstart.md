# Validation guide — isolated environments only

Use after the independent debate. Record revision, baseline failures, red/green evidence, screenshots, gate results and gaps. No production data, endpoints, secrets, real order, shipment, deployment or settings mutation. Use local fixture responses for all visibility and hold variants.

## Local checks

At repository root use Node 22, Deno 2.9.9, Python 3.12 with cryptography 46.0.5, jq and full Git history. Use a clean environment with the CI placeholders and isolated dependencies. The test author runs focused tests against the baseline and again after implementation.

```sh
export VITE_SUPABASE_URL=http://127.0.0.1:54321 VITE_SUPABASE_PUBLISHABLE_KEY=ci-placeholder VITE_SUPABASE_PROJECT_ID=ci
npm ci --no-audit --no-fund
npm test -- --testTimeout=15000 dbOfferRelease AdminProductEditor AdminProductsStyle ReleasesSales storeServer storePreview SiteHeader LandingPage landingBuilder ProductCard CuremedHome FlexitolProductLanding storefrontIdentity storefrontSeo
npm run lint -- --suppressions-location .github/ci-lint-baseline.json
./node_modules/.bin/tsc -p tsconfig.app.json --noEmit --lib ES2022,DOM,DOM.Iterable
npm test -- --testTimeout=15000
```

Run the build independently once dependencies are ready. Deno and Python need only their own prerequisites. Mirror `.github/workflows/ci.yml` without changing workflows or suppressions.

```sh
npm run build
SUPABASE_SERVICE_ROLE_KEY=ci-mock-service-role-key deno test --config deno.shipa.json --frozen --allow-env=SUPABASE_SERVICE_ROLE_KEY
python3 -B -m unittest discover -s scripts/tests
(umask 077 && python3 -B -m unittest discover -s scripts/evolution/tests)
python3 -B supabase/tests/whatsapp/fixture_safety_test.py
git diff --check
```

## Schema and recovery proof (pre-rollout gap — no local `psql`/`postgres`/`docker` in sandbox)

The current development sandbox does not provide `psql`, `postgres`, `initdb`, or `docker`. Static SQL/migration invariants are tested locally via `scripts/tests/test_offer_release_migration.py`. Before production rollout, run the live proof below on an isolated disposable PostgreSQL fixture already at `20261222000100` with synthetic products, roles and admin membership. Use a local service definition named `curemed_disposable` verified to target that fixture. Never pass a live connection. Capture pre-change rows, ACLs, policies and index definitions. Use a rollback-only test that fails clearly before migration. With the new file available, run the following twice on the same local fixture. Preserve one deliberately selected synthetic row across the second application to prove rerun safety.

```sh
psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 --single-transaction -f supabase/migrations/20261223000100_add_product_is_offer_release.sql
psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 -f supabase/tests/products/offer_release_column.sql
```

Check actual type, NOT NULL, default, existing and omitted insert values, null rejection, index definition and validity. Verify `has_column_privilege` and actual reads as anon and ordinary authenticated users, actual inserts/updates as an authenticated admin and denied or zero-row non-admin writes with unchanged data. Confirm no unrelated product changes. Simulate lock contention and DDL/ledger mismatch separately on throwaway copies. Confirm old web on new schema, new web on old schema, then old web again after selection. Reopen with new web and verify flags survived. Follow the [recovery sequence](plan.md#rollout-rollback-and-recovery).

## End-to-end examples

Use synthetic A (selected full price), B (another brand, selected, Featured, original 10 and current 8), C (unselected discounted), D (selected sold out) plus an unrepresented brand. Repeat with hidden global and brand prices, unresolved visibility, equal and zero prices, absent and null flags, held cart, held checkout and both held. Follow [exact labels and layouts](contracts/storefront.md).

1. **US1** Create on and off, edit both ways and reopen by slug and ID. Confirm row pill, unchanged Featured, money, categories and tags. Restore a legacy draft over a selected product, save an unrelated field and check selection. Reject insert and update on a missing column, permission denial and transport failure. Check draft recovery, error language, no success or redirect, partial sync retry and cache refresh.
2. **US2** Against local fixtures run `npm run dev -- --host 127.0.0.1` for interaction. Check All returns A/B/D once, no C or absent brand, correct pills, disappearing filters and canonical detail links. Delay, fail and retry, then empty the fixture. Check skeleton/status, retry, home link and SSR handoff. Exercise two pages under a low API row limit. Assert a lagging schema can still serve unrelated catalog pages and arbitrary failures cannot downgrade to empty.
3. **Direct response** Start the isolated built image with its local REST fixture and nginx mapped to loopback port 8080. Inspect `curl -i http://127.0.0.1:8080/releases-sales`, `curl -I http://127.0.0.1:8080/releases-sales/` and `curl -fsS http://127.0.0.1:8080/sitemap.xml`. Require 200 with one h1, canonical, bilingual metadata, OG and escaped links before JavaScript, 301 to clean path for slash, and one sitemap entry. Check query handling, empty 200, transient 503 with Retry-After, unchanged about/contact, unrelated brand and private SPA routes. No amount or purchase schema on the collection preview.
4. **US3** Check standard and landing classic, compact and stacked headers in both directions and themes. Include custom links, an old published document, menu disabled and draft preview. Compare saved document before/after. Test keyboard focus, active page, mobile close and footer access. Check 320, 375, 768, 1024 and 1440 px, around 62rem container width and 200% zoom. Measure text contrast, header height and clipping. Verify computed animation is none under reduced motion and a two-second shadow otherwise.
5. **US4** Inspect all six placements including carousel clones, landing search and Peaks. Compare all applicable labels and controls for nonintersecting rectangles in real browser layouts. Capture screenshots in both languages. B alone among the selected fixtures on the collection can show 20% where percentage is supported and price visible. Confirm zero hidden values including sticky bars, no sold-out adds, correct notice and independent gates. Verify product JSON-LD still requires public price and open sales. No simulated click may reach a real order endpoint.

CI and the current sandbox do not perform the live SQL, real-browser geometry or built-proxy container rehearsals (`psql`/`postgres`/`initdb`/`docker` are absent locally). Record those separately as pre-rollout gaps. A passing source check is insufficient evidence of rollout.
