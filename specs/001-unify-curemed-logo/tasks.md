# Tasks: Unified CureMed storefront logo

**Input** [Specification](spec.md), [plan](plan.md), [audit](research.md), [UI contract](contracts/storefront.md), [verification](quickstart.md). Medium, Stage 3. Paths are repository-relative.

## Ownership

Read [the constitution](../../.specify/memory/constitution.md) and [delivery policy](../../docs/delivery-pipeline.md) on each handoff. Include their paths, holds and Principles III, IV and VI in both briefs. Manager verifies access, assignments, evidence and checklist status outside author edits.

- `[IMPLEMENTER]` — `claudeAgent_zai_glm` / `glm-5.3-flash`, `effort: high`. Only named production files in `src/**`. Zero test edits.
- `[TEST-AUTHOR]` — independent `antigravity` / `gemini-helium`, `thought_level: medium`. Only `*.test.ts` and `*.test.tsx` changes. Own all test fixes and regressions. No production changes.
- Preserve these boundaries on retries, escalation and review fixes. Both roles may read required context and run checks. No database, configuration, CI, deployment or hold changes. `[P]` denotes independent files after prerequisites. Run bilingual cases throughout.

## Phase 1 — Setup

- [ ] T001 [P] [IMPLEMENTER] Check the audited consumers against `src/components/site/SiteHeader.tsx`, `src/components/site/SiteFooter.tsx`, `src/components/site/ProductLanding.tsx` and `src/lib/db.ts`. Confirm the branch and scope before editing (US1–US3).
- [ ] T002 [P] [TEST-AUTHOR] Establish baseline results for existing files in `specs/001-unify-curemed-logo/quickstart.md` using local mocks. Record current revision and missing coverage separately from failures (US1–US3).

## Phase 2 — Foundational prerequisites

- [ ] T003 [TEST-AUTHOR] Prepare a real SiteLayout render in new `src/components/site/SiteLayout.test.tsx` with memory routes, language and direction, isolated auth/cart/notification data and distinct site, legacy and partner images. Keep all test helpers inside test files (FR-001, FR-008).

Checkpoint after T001–T003. Both authors use the [UI contract](contracts/storefront.md). Capture failing behavior where reproducible before the corresponding application edit. Existing preservation cases can pass initially.

## Phase 3 — US1 Recognize the store and return home (P1)

**Goal and independent test** Verify SC-001 and SC-002 by activating each live mark and comparing the landing image/text matrix against inert previews.

- [ ] T004 [P] [US1] [TEST-AUTHOR] Extend `src/components/site/SiteLayout.test.tsx` for default and partner themes, active slug, pending/failed/blank/custom/updated values, both blend states, exact names (including after an image load error), source and actual home navigation per position. Retain social, description and legal content (FR-001, FR-002, FR-005, FR-008, SC-001).
- [ ] T005 [P] [US1] [TEST-AUTHOR] Add `src/pages/storefrontIdentity.test.tsx` with real shared shells on home, brand, category, information/legal, classic and campaign product routes, account, auth, reset, confirmation and payment return. Exercise Cart/Checkout pending, default redirects, empty/populated, restricted and all three OrderLayout designs using fixtures. Verify home links, unchanged gates and payment badges without submitting (FR-002, FR-008, SC-001).
- [ ] T006 [P] [US1] [TEST-AUTHOR] Update `src/components/landing/LandingPage.test.tsx` mocks and test all switch pairs, missing flags and layout variants live and in preview. Assert actual alt/text, fallback, direction, links or disabled anchors, unchanged route, and no resolution of legacy URL/asset references while section media works (FR-001, FR-002, FR-003, FR-008, SC-002).
- [ ] T007 [P] [US1] [TEST-AUTHOR] Extend `src/pages/storefrontSeo.test.tsx` with global branding mocks and assertions scoped to the gold_landing sticky logo, configured/default source, background option, exact name, home destination, section links and retained partner link with a nonempty related-products fixture (FR-001, FR-002, FR-008, SC-001).
- [ ] T008 [P] [US1] [TEST-AUTHOR] Extend `src/components/site/FlexitolProductLanding.test.tsx` for section-only navigation and Peaks imagery without an extra store mark. Preserve gallery, hold and price visibility assertions (FR-002, FR-005, FR-008, SC-001).
- [ ] T009 [US1] [IMPLEMENTER] Add `src/components/site/StoreLogo.tsx` per the UI contract. Resolve useBrandingLogo with trimmed fallback to defaultLogo, useBrandingLogoRemoveBg and LandingAnchor. Restrict props to presentation, preview and image visibility. Preserve exact CureMed alt/text and home destination (FR-001, FR-002, FR-003, FR-008).
- [ ] T010 [P] [US1] [IMPLEMENTER] Integrate StoreLogo in `src/components/site/SiteHeader.tsx` and `src/components/site/SiteFooter.tsx`. Remove landingLogo and route/brand logo reads for store marks. Keep active navigation, sizing, theme and non-logo footer content. Remove both legacy media lookups and props together in `src/components/landing/LandingPage.tsx`, retaining preview, switches, search and section media (FR-001, FR-002, FR-003, FR-005, FR-008).
- [ ] T011 [P] [US1] [IMPLEMENTER] Replace only the sticky brand image/link in `src/components/site/ProductLanding.tsx` with StoreLogo, retaining compact eager sizing, section anchors and partner content (FR-001, FR-002, FR-005, FR-008).

## Phase 4 — US2 Identify the actual partner (P1)

**Goal and independent test** Verify SC-003 with differing site, card and legacy values. Compare menu and carousel selections against catalog and search attribution.

- [ ] T012 [P] [US2] [TEST-AUTHOR] Add `src/components/site/SiteHeader.test.tsx` covering the real PartnersMenu, hover and keyboard focus across BRAND_LIST, padded and absent/blank card data, correct alt/slug, no stale, store or historical substitutions and stable main mark (FR-004, FR-008, SC-003).
- [ ] T013 [P] [US2] [TEST-AUTHOR] In `src/pages/CuremedHome.test.tsx` expose marquee children and verify all eight original BrandTile images, partner links, card overrides, built-in fallbacks and hidden clones in both languages (FR-004, FR-008, SC-003).
- [ ] T014 [P] [US2] [TEST-AUTHOR] In `src/pages/storefrontSeo.test.tsx` render BrandPage with actual SEO output, assert Brand absolute catalog logo/name/URL and Product.brand.name and images. Preserve canonical and offer checks (FR-005, FR-008, SC-003).
- [ ] T015 [P] [US2] [TEST-AUTHOR] In `src/components/landing/LandingPage.test.tsx` verify automatic and manual brand card artwork, localized labels, destinations and preview safety remain independent of the store source (FR-005, FR-008, SC-003).
- [ ] T016 [US2] [IMPLEMENTER] In `src/components/site/SiteHeader.tsx` make BrandLogoPreview use `useBrandingBrandCardLogo(brand.key)` trimmed then `brand.logo` only. Preserve label, link, hover, focus and styling. Update only the legacy header and card documentation in `src/lib/db.ts`, leaving keys, hooks and data untouched (FR-004, FR-005, FR-008).

## Phase 5 — US3 Edit only effective settings (P2)

**Goal and independent test** Verify SC-004 using both admin languages, mocked saves and a restored draft with two valid historical images.

- [ ] T017 [P] [US3] [TEST-AUTHOR] Add `src/pages/admin/AdminBranding.test.tsx` checking localized guidance, absence of per-brand Header logo controls and old key reads/writes, and mocked successful Site logo, white background, Favicon and Card logo changes to the right keys (FR-006, FR-007, FR-008, SC-004).
- [ ] T018 [P] [US3] [TEST-AUTHOR] Add `src/components/landing/LandingEditorFields.test.tsx` covering HeaderFields and FooterFields in both switch states. Verify localized text explanation, independent patches, no logo upload/URL fields and retained ordinary media controls (FR-003, FR-007, FR-008, SC-004).
- [ ] T019 [P] [US3] [TEST-AUTHOR] Extend `src/pages/admin/AdminHomepageBuilder.test.tsx` to load, toggle, mock-save and reopen a draft. Inspect preview inputs and saved values for independent flags and both valid legacy references. Use T006 for real preview rendering (FR-003, FR-007, FR-008, SC-004).
- [ ] T020 [P] [US3] [IMPLEMENTER] Remove per-brand header control, upload binding and obsolete copy/imports from `src/pages/admin/AdminBranding.tsx`. Update `src/lib/adminText.ts` for store coverage, Card logo menu/carousel use and built-in fallback. Preserve other controls (FR-006, FR-007, FR-008).
- [ ] T021 [P] [US3] [IMPLEMENTER] Remove header/footer logo MediaFields in `src/components/landing/LandingEditorFields.tsx`. Retain showLogo toggles and explain image versus CureMed text in both languages. Patch only the selected flag, preserving valid historic fields and unrelated editors (FR-003, FR-007, FR-008).

## Phase 6 — Cross-cutting verification

- [ ] T022 [P] [IMPLEMENTER] Inspect the production diff against `specs/001-unify-curemed-logo/research.md`. Check logo sizing, theme and keyboard behavior with available local fixtures. Report gaps and run baseline lint, typecheck and independent build per the commands below (FR-001–FR-008).
- [ ] T023 [P] [TEST-AUTHOR] Rerun focused and full Vitest, frozen Deno and Python checks per `specs/001-unify-curemed-logo/quickstart.md`. Record bilingual evidence, baseline failures, fixes, remaining gaps and outcomes for SC-001–SC-004. Change test files only.

## Dependencies and execution order

T001 and T002 → T003 → US1 tests T004–T008 → T009 → T010 and T011. US1 is the first demonstrable increment. All stories are required before delivery.

- US1 parallel example — T006 and T007 cover separate renderers. T010 and T011 can proceed independently after T009.
- US2 parallel example — T012 and T013 can start after T003. T014 follows T007 and T015 follows T006 to avoid overlapping test edits. T016 follows T010 and T012–T015.
- US3 parallel example — T017, T018 and T019 can start after T003. Then T020 and T021 use distinct files. The full editor-to-store check needs T010 and T016 as well.
- T022 and T023 follow all three increments. The manager verifies evidence, checks, same-revision reviews and remaining gates in [the plan](plan.md). Never mark another author's work complete based on a mocked layout.

## Acceptance commands

Use the [environment and focused run](quickstart.md) first. The independent build, Deno and Python groups do not depend on web suite completion.

```bash
npm run lint -- --suppressions-location .github/ci-lint-baseline.json
./node_modules/.bin/tsc -p tsconfig.app.json --noEmit --lib ES2022,DOM,DOM.Iterable
npm test -- --testTimeout=15000
npm run build
SUPABASE_SERVICE_ROLE_KEY=ci-mock-service-role-key deno test --config deno.shipa.json --frozen --allow-env=SUPABASE_SERVICE_ROLE_KEY
python3 -B -m unittest discover -s scripts/tests
(umask 077 && python3 -B -m unittest discover -s scripts/evolution/tests)
python3 -B supabase/tests/whatsapp/fixture_safety_test.py
```
