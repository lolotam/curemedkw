# Stage 3 validation guide

Use the repository root and a clean local test environment. No production credentials, network writes, real uploads, orders, payment requests, callbacks to external systems, publishing or configuration changes. Mock all data access and side effects. Commands below are acceptance instructions, not results.

## Setup

Use Node 22, Deno 2.9.9, Python 3.12 in an isolated environment, jq and full Git history for the Python fixture checks. Match [CI](../../.github/workflows/ci.yml).

```bash
export VITE_SUPABASE_URL=http://127.0.0.1:54321
export VITE_SUPABASE_PUBLISHABLE_KEY=ci-placeholder
export VITE_SUPABASE_PROJECT_ID=ci
npm ci --no-audit --no-fund
python3 -m pip install cryptography==46.0.5
jq --version
```

## Independent evidence

The test author runs the relevant files before and after each change. Use the full focused list once all files exist. Preserve the failure messages, revision, language, input and observed result. Missing mocks or imports alone are insufficient evidence of a product defect.

```bash
npm test -- --testTimeout=15000 \
  src/components/site/SiteLayout.test.tsx src/pages/storefrontIdentity.test.tsx \
  src/components/site/SiteHeader.test.tsx src/components/landing/LandingPage.test.tsx \
  src/components/site/FlexitolProductLanding.test.tsx src/pages/storefrontSeo.test.tsx \
  src/pages/CuremedHome.test.tsx src/pages/admin/AdminBranding.test.tsx \
  src/components/landing/LandingEditorFields.test.tsx src/pages/admin/AdminHomepageBuilder.test.tsx \
  src/pages/Cart.test.tsx src/pages/Checkout.test.tsx src/pages/OrderConfirmation.test.tsx \
  src/pages/PaymentCallback.test.tsx
```

### Test matrix

Use unique values for site, partner card, historic header and both historic landing images. Include padded URLs, blank strings and missing data. For the legacy landing asset use a valid reference such as `asset:00000000-0000-4000-8000-000000000001` distinct from all section assets. Compare the default image using the real imported asset. Repeat each row in EN/LTR and AR/RTL against the [UI contract](contracts/storefront.md).

| Journey | Exercise | Required result |
| --- | --- | --- |
| US1 shared | Default and themed SiteLayout, pending/failed lookup, refresh, white background on/off, header and footer activation | Exact name, source, classes and one-action return home. Brand descriptions, social and legal details remain. |
| US1 routes | Home, brand, category, informational and legal pages, account, auth, reset, confirmation and payment return with local fixtures | Real shared header and footer wherever rendered. No duplicated store marks within one position. |
| US1 orders | Pending, empty and populated states. Default checkout, default cart redirect, coast/oasis/express cart and checkout, restricted states | Correct shell or existing redirect, unchanged holds and payment badges. Never submit. |
| US1 campaigns | Classic product, Kapiva gold_landing, Flexitol section navigation, botanical, shared shop variants and Kapiva Peaks | Only gold adds a sticky store mark. Gallery, section anchors, product links and existing inquiry behavior survive. |
| US1 landing | Live and preview × both languages × four switch pairs, plus omitted flags. Exercise classic, compact and stacked headers, columns and compact footers. | All 16 explicit combinations match. No legacy media resolution. Live links go home, preview remains inert, unrelated media works. |
| US2 partners | Open menu, alternate focus and hover, inspect all BRAND_LIST entries and non-clone home tiles with custom and fallback data | Correct partner art, alt and slug. No store or historical fallback. Main logo stays CureMed. |
| US2 attribution | Inspect automatic and manual landing cards, Brand and Product JSON-LD with distinct store and card images | Catalog logo and actual manufacturer remain, including canonical destination. |
| US3 editors | Exercise retained branding saves and both homepage toggles, save and reload a draft through mocks | Localized guidance, no override fields or obsolete key writes, historical valid values survive. Other section media stays editable. |

For local visual verification with isolated fixtures, check phone and desktop widths (e.g. 375 and 1280 CSS pixels), both themes and directions. Verify no clipping, overlap or lost keyboard focus, especially at the sticky bar and compact header. Record any unavailable visual checks separately. DOM assertions alone cannot verify geometry.

## Required verification commands

Run each independent group as soon as its dependencies are ready. Capture every exit status and the final CI gate. No suppression changes, reduced suites or lock updates.

```bash
# Web checks
npm run lint -- --suppressions-location .github/ci-lint-baseline.json
./node_modules/.bin/tsc -p tsconfig.app.json --noEmit --lib ES2022,DOM,DOM.Iterable
npm test -- --testTimeout=15000

# Independent web and SSR build
npm run build

# Locked Deno suite with the CI dummy value only
SUPABASE_SERVICE_ROLE_KEY=ci-mock-service-role-key deno test --config deno.shipa.json --frozen --allow-env=SUPABASE_SERVICE_ROLE_KEY

# Python suites and fixture safety
python3 -B -m unittest discover -s scripts/tests
(umask 077 && python3 -B -m unittest discover -s scripts/evolution/tests)
python3 -B supabase/tests/whatsapp/fixture_safety_test.py
```

Check the final diff for ownership, unintended legacy reads or writes and scope. Report findings and omitted checks to the manager. Green local tests do not authorize deployment.
