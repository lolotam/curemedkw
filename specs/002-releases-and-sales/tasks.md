# Tasks — Releases & Sales

[Scope](spec.md) · [Plan and gates](plan.md) · [Contract](contracts/storefront.md) · [Validation](quickstart.md)

All paths are repository-relative except feature-document links. `[P]` denotes independent work within the indicated stage once its prerequisites pass. Every test change including fixtures, regressions, SQL proof and fixes belongs exclusively to **[TEST-AUTHOR]** in a separate session, requested `antigravity` / `gemini-helium`, `thought_level: medium`. No production edits. **[IMPLEMENTER]** owns production only, assigned per explicit owner override to `claudeAgent_zai_glm` / `glm-5.3-flash`, `effort: high`. No test edits. **[MANAGER]** coordinates gates and records evidence. Preserve role separation during retries.

## Phase 1 — Setup

- [X] T001 [MANAGER] Checked `.specify/memory/constitution.md` (`v1.1.0`) and `docs/delivery-pipeline.md` (`v1.0`) against `specs/002-releases-and-sales/plan.md`, verified provider access (`codex`, `claudeAgent_zai_glm`, `antigravity` active; `claudeAgent` / `claude-fable-5-2` disabled), recorded owner authorization for **Gemini Neon 4 High** debate + **`glm-5.3-flash` (`effort: "high"`)** implementer, and completed the single independent plan debate (`APPROVE_WITH_REVISIONS`, `OBJ-01`–`OBJ-09` resolved). FR-010 FR-011 FR-012
- [X] T002 [MANAGER] Froze acceptance fixtures and baseline revision (`0094434`) per `specs/002-releases-and-sales/quickstart.md`, confirmed migration order ends at `20261222000100_atomic_checkout_and_coupon_settlement.sql`, confirmed untouched `docs/releases/curemed-schema-20261222.json`, `scripts/check-curemed-schema-prerequisites.py`, `deno.shipa.lock`, `.github/ci-lint-baseline.json`, confirmed `.github/workflows/ci.yml` is read-only (no auto-migration/deploy), recorded green baseline (`Vitest 12/12 382/382`, `tsc`, `lint 0/19`, Python `51/51` + `fixture_safety 8/8` + schema `22/22`), and verified no local `psql`/`postgres`/`initdb`/`docker` binaries (tracked as pre-rollout gaps). SC-001 SC-002 SC-003 SC-004

## Phase 2 — Foundational prerequisites

**Gate** Record failures for T003–T004 before T005–T006. Note: `tsconfig.app.json` includes test files, so clean `tsc --noEmit` is verified after T007 aligns pre-existing typed fixtures (never let `[IMPLEMENTER]` edit tests in T006).

- [X] T003 [P] [TEST-AUTHOR] Create rollback-only `supabase/tests/products/offer_release_column.sql` (for isolated disposable PG pre-rollout rehearsal) proving initial and omitted defaults, null rejection, explicit values, unchanged rows, partial index validity, real anonymous/authenticated reads, admin writes and denied ordinary writes. Also add `scripts/tests/test_offer_release_migration.py` (executable locally in sandbox) asserting migration naming/order after `20261222000100`, `SET LOCAL` timeouts, `ADD COLUMN IF NOT EXISTS`, `(created_at, id) WHERE is_offer_release = true`, `NOTIFY pgrst, 'reload schema'`, zero destructive statements, untouched frozen manifest, and rollback-only SQL proof script. FR-001 SC-001 *(live PG run deferred — pre-rollout gap)*
- [X] T004 [P] [TEST-AUTHOR] Add `src/lib/dbOfferRelease.test.tsx` for real hook mapping of true/false/missing/null (strict `=== true`), slug and UUID, insert/update including false, omitted patches, rejection and invalidation. Cover guarded partial sync in `src/lib/dbLandingTheme.test.tsx`. FR-001 FR-002 SC-001
- [X] T005 [P] [IMPLEMENTER] Create only `supabase/migrations/20261223000100_add_product_is_offer_release.sql` per `specs/002-releases-and-sales/plan.md` (`SET LOCAL lock_timeout = '5s'`, `SET LOCAL statement_timeout = '30s'`, `ADD COLUMN IF NOT EXISTS`, partial index `(created_at, id) WHERE is_offer_release = true`, `NOTIFY pgrst, 'reload schema'`). Preserve privileges and historical bytes. FR-001
- [X] T006 [P] [IMPLEMENTER] Update `src/integrations/supabase/types.ts` Row/Insert/Update per [data-model.md](data-model.md) `products.is_offer_release`. Map both directions strictly (`=== true`) and preserve omission, rejection and cache behavior in `src/lib/db.ts` per [data-model.md](data-model.md) `Product.isOfferRelease`. Initialize `isOfferRelease: false` in `src/pages/admin/AdminProductEditor.tsx` `BLANK()` and destructure it out of `fields` before building patches so it is omitted until deliberate editing is wired in T010. FR-001 FR-002
- [X] T007 [TEST-AUTHOR] Re-run T004 + Python migration test and adjust only affected typed fixtures in `src/pages/admin/AdminProductEditor.test.tsx`, `src/pages/storefrontIdentity.test.tsx`, `src/components/site/FlexitolProductLanding.test.tsx` and `src/test/storeServer.test.ts` so `tsc --noEmit` passes. Keep explicit legacy row coverage. *(Aligned `dbOfferRelease.test.tsx`, `CuremedHome.test.tsx`, `AdminProductEditor.test.tsx` at `de85fe7`; `tsc`, `lint`, and `15/15` `460/460` focused Vitest green. Live PG reapplication / old-web rehearsal remains a pre-rollout gap per `quickstart.md` because local sandbox lacks `psql`/`postgres`/`docker`.)* SC-001 SC-004

## Phase 3 — US1 Curate the collection (P1)

**Goal and independent check** Reopen an enabled, then disabled product. Compare list, saved values and failure recovery without needing the collection page.

- [X] T008 [P] [US1] [TEST-AUTHOR] Extend `src/pages/admin/AdminProductEditor.test.tsx` for EN/AR help, accessible switch, create/edit, old and intentional drafts, deferred responses, partial sync retry, rejected insert/update including missing column and no false success. FR-001 FR-002 FR-012 SC-001
- [X] T009 [P] [US1] [TEST-AUTHOR] Extend `src/pages/admin/AdminProductsStyle.test.tsx` for selected-only bilingual row pills, unchanged style/Featured controls, inline patches, sorting and bulk actions. FR-002 SC-001
- [X] T010 [P] [US1] [IMPLEMENTER] Add switch, help, badge and failure text in `src/lib/adminText.ts`. Implement intentional edits, draft recovery, save sequencing and safe localized errors in `src/pages/admin/AdminProductEditor.tsx`. FR-001 FR-002 FR-012
- [X] T011 [P] [US1] [IMPLEMENTER] Create a static label-only `src/components/site/OfferBadge.tsx` accepting translated text. Use it on selected rows in `src/pages/admin/AdminProducts.tsx` without changing table columns. FR-002 FR-009

## Phase 4 — US2 Browse the collection (P1)

**Goal and independent check** Open the direct URL without a header link. Validate the full fixture set, brand subsets, server response, empty, failure and retry.

- [X] T012 [P] [US2] [TEST-AUTHOR] Extend `src/lib/dbOfferRelease.test.tsx` for paged selection, stable order, missing-field fallback, unrelated failure propagation, no cross-key collision and refresh after saves. FR-003 FR-004 SC-002
- [X] T013 [P] [US2] [TEST-AUTHOR] Create `src/pages/ReleasesSales.test.tsx` for routing before brand, bilingual content and metadata, selection, filter reset, product links, skeleton, alert/retry, home CTA, holds, stock and visibility. Extend `src/pages/storePreview.test.tsx` for pending and terminal transitions. FR-003 FR-004 FR-005 FR-010 FR-011 SC-002
- [X] T014 [P] [US2] [TEST-AUTHOR] Extend `src/test/storeServer.test.ts` for public projection, narrow old-schema retry, errors, pagination, escaping, bilingual HTML, empty 200, slash redirect, OG, canonical, sitemap count 16 and unique URLs. Verify `nginx.conf` route allowlist and private exclusions. FR-003 FR-005 FR-010 SC-002
- [X] T015 [P] [US2] [TEST-AUTHOR] Extend `src/pages/storefrontIdentity.test.tsx` and `src/pages/storefrontSeo.test.tsx` for new route identity, language change, canonical and unchanged product structured offer guards. FR-005 FR-010 FR-012 SC-004
- [X] T016 [P] [US2] [IMPLEMENTER] Add the paged `useOfferReleaseProducts` query and scoped key in `src/lib/db.ts` with exact membership, public product validation, schema-lag and incomplete-read handling. FR-003 FR-004
- [X] T017 [P] [US2] [IMPLEMENTER] Extend `server/catalog.ts` projection, mapping and bounded previous-projection fallback while preserving anonymous pagination, timeout and cache semantics. FR-003 FR-005
- [X] T018 [P] [US2] [IMPLEMENTER] Add shared route metadata in `src/lib/siteSeo.ts` and public keys in `src/lib/i18n.tsx` for all stories including navigation, status, filters and badge. FR-003 FR-004 FR-005 FR-006 FR-009 FR-012
- [X] T019 [P] [US2] [IMPLEMENTER] Implement `src/pages/ReleasesSales.tsx` with SiteLayout, Seo, preview readiness, accessible local filters, four outcomes, ProductCard grid and existing gates. Register it in `src/App.tsx` before `/:brand`. FR-003 FR-004 FR-005 FR-011 FR-012
- [X] T020 [P] [US2] [IMPLEMENTER] Add dedicated collection HTML and sitemap path in `server/render.tsx` plus optional-slash public proxy in `nginx.conf`. Preserve `server/index.ts` response behavior. FR-003 FR-005 FR-010

## Phase 5 — US3 Discover from both headers (P1)

**Goal and independent check** Follow either desktop or mobile menu in both languages. Verify the preview cannot navigate and that both footer destinations survive.

- [X] T021 [P] [US3] [TEST-AUTHOR] Extend `src/components/site/SiteHeader.test.tsx` for live standard and landing navigation, drawer close, label, current page, icon, keyboard and partner identity. Include reduced-motion rule checks for `src/index.css`. FR-006 FR-008 FR-012 SC-003
- [X] T022 [P] [US3] [TEST-AUTHOR] Extend `src/lib/landingBuilder.test.ts` and `src/components/landing/LandingPage.test.tsx` for defaults, old links, custom URLs, duplicates, disabled menus, immutable documents, footer About/Contact navigation and no-href disabled previews. Preserve legal and logo coverage. FR-006 FR-007 FR-012 SC-003
- [X] T023 [US3] [IMPLEMENTER] Update `src/lib/landingBuilder.ts` header defaults and add safe local-destination comparison per contract. Preserve stored lists and unrelated sections. FR-007
- [X] T024 [P] [US3] [IMPLEMENTER] Replace legacy pairs and compose the enabled landing menu in `src/components/site/SiteHeader.tsx` (without `.lb-nav-link` on `.release-link`, passing `preview ? undefined : close`, suppressing `aria-current="page"` in preview). Strip `onClick` on disabled preview links in `src/components/landing/LandingAnchor.tsx`. FR-006 FR-007 FR-008 FR-012
- [X] T025 [P] [US3] [IMPLEMENTER] Supply only missing information links in `src/components/site/SiteFooter.tsx` with inert preview behavior and existing legal links. FR-007
- [X] T026 [P] [US3] [IMPLEMENTER] Add gentle shadow and static reduced-motion treatment to `src/index.css`. Verify and adjust container spacing and drawer overflow in `src/components/landing/landing.css`. FR-008 FR-012

## Phase 6 — US4 Recognize selected products (P1)

**Goal and independent check** Render paired fixtures in each of the six presentations. Check zero overlap and no hidden prices or disallowed actions using the placement contract.

- [X] T027 [P] [US4] [TEST-AUTHOR] Add `src/components/site/ProductCard.test.tsx` and extend `src/components/landing/LandingPage.test.tsx` for compact, search and standard cards, mixed badges, preview actions, stock and price combinations. FR-009 FR-010 FR-011 SC-004
- [X] T028 [P] [US4] [TEST-AUTHOR] Exercise real featured tiles and clones in `src/pages/CuremedHome.test.tsx` with visibility and cart fixtures. Detect the existing hidden-price, zero-price percentage and sold-out add bugs. FR-009 FR-010 FR-011 SC-004
- [X] T029 [P] [US4] [TEST-AUTHOR] Extend `src/pages/storefrontSeo.test.tsx` and `src/components/site/FlexitolProductLanding.test.tsx` for default gallery, gold and all contract campaign families including Peaks and **Phytophar**. Cover EN/AR, placement, playback, stock, `-0%` suppression, sticky/mobile price & discount guards (`price > 0`, `Number.isFinite`), hold and JSON-LD. FR-009 FR-010 FR-011 FR-012 SC-004
- [X] T030 [P] [US4] [IMPLEMENTER] Apply the wrapping label row and price rules in `src/components/site/ProductCard.tsx` and the separate copy badge in `src/components/landing/LandingProductCard.tsx` and `src/components/landing/landing.css`. FR-009 FR-010 FR-011
- [X] T031 [P] [US4] [IMPLEMENTER] Apply the placement contract in `src/pages/CuremedHome.tsx` FeaturedGlassCard. Guard prices, percentages, stock, cloned interaction and the add handler. FR-009 FR-010 FR-011
- [X] T032 [P] [US4] [IMPLEMENTER] Add gallery label rows to `src/pages/ProductDetail.tsx` and `src/components/site/ProductLanding.tsx`, retaining zoom and playback. Align mobile and main savings gates. FR-009 FR-010 FR-011
- [X] T033 [P] [US4] [IMPLEMENTER] Place the badge before BuyBlock in the shared buy slot of `src/components/site/FlexitolProductLanding.tsx` and style in `src/components/site/FlexitolProductLanding.css`. Confirm `src/components/site/KapivaPeaks.tsx` receives it exactly once. FR-009 FR-010 FR-011 FR-012

## Phase 7 — Integration and release evidence

- [X] T034 [TEST-AUTHOR] Run all sandbox-executable cross-story tests and guards from `specs/002-releases-and-sales/quickstart.md` (Vitest/jsdom, node SSR, Python migration test, `tsc`, `lint`, `build`, Deno, fixture safety) and explicitly record pre-rollout gaps (`psql` disposable PG, built-nginx container, real browser geometry/screenshots — unavailable in this sandbox). Report failures by owning role. SC-001 SC-002 SC-003 SC-004 *(Sandbox checks green; live PG/nginx/browser rehearsals remain pre-rollout gaps.)*
- [ ] T035 [MANAGER] Verify ownership, guards, local checks, all four `.github/workflows/ci.yml` results and final gate, reviews and current revisions under `docs/delivery-pipeline.md`. Track deferrals and verify automated migration exposure before any merge. SC-001 SC-002 SC-003 SC-004
- [ ] T036 [MANAGER] Record release readiness and outstanding approvals per `specs/002-releases-and-sales/plan.md`. Keep backup, migration-first rollout, web cutover, recovery and health evidence separate from merge. No operational action in this task. FR-001 FR-011

## Dependencies and implementation strategy

T001 → T002 → T003/T004 → T005/T006 → T007. T005 and T006 can run independently after both foundation tests are red. Within each story run all its tests first, record expected failures, implement and rerun to green before accepting the increment. Only the test author fixes tests. US1 is the internal MVP. Follow US1 with US2, which can be validated independently with fixture rows. US3 follows US2 so navigation has a real destination. US4 consumes T011 and T018 and follows US3 for shared CSS and test files. Complete all four before T034 → T035 → T036. No partial rollout.

Parallel examples apply within one role's available capacity. US1 T008/T009 then T010/T011. US2 T012–T015 then T016–T018 then T019/T020. US3 T021/T022 then T023 then T024–T026. US4 T027–T029 then T030–T033. Run independent evidence suites as soon as their own build or fixture prerequisites finish.
