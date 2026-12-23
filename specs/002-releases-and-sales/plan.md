# Implementation Plan — Releases & Sales

**Branch** `feat/002-releases-and-sales` from `main` at `0094434` | **Date** 2026-12-23 | [Initiative B](spec.md)

## Summary

Heavy under the [binding policy](../../docs/delivery-pipeline.md). One permanent public product flag and partial index support admin curation, a bilingual indexable collection, both navigation systems and six presentations. Existing products stay unselected. No sales logic, Edge publication, new grants, document rewrite or deployment configuration change. All stories are required for release.

## Technical Context

- Existing TypeScript 5.8, React 18, React Router 6, TanStack Query, Supabase/PostgreSQL, Tailwind, lucide-react, Helmet, Vite 5 and Node 22 SSR behind nginx. No added dependency. Browser support includes phone and desktop, light/dark, English LTR and Arabic RTL.
- One catalog with eight registered brands, paged public reads and client-side brand filtering over the selected set. Reuse the anonymous server cache and timeout. No per-product database calls, extra settings writes or blocking brand-filter requests.
- Vitest, Testing Library, node server fixtures, disposable role-aware SQL proof, built nginx/SSR smoke and browser layout checks. [Validation guide](quickstart.md) separates CI from checks the workflow does not run.

## Constitution Check

[Constitution v1.1.0](../../.specify/memory/constitution.md) reviewed before Phase 0 and after Phase 1. Both design checks pass. Delivery evidence and staffing gates remain open.

| Principle | Before research | Design and evidence required |
| --- | --- | --- |
| I | Preserve storefront and fulfillment holds | Existing gates and notice, synthetic stock and hold cases only. No settings, real cart orders, payment or dispatch. |
| II | Preserve independent jobs | Baseline lint, typecheck, Vitest, separate build, frozen Deno and Python must reach the CI gate. Retain [measurement](../../docs/ci/standing-instruction-2026-11-18.md). |
| III | Record Heavy scope and acceptance before work | Independent challenge, separate test and implementation sessions through fixes, verify exact revision and reviews. |
| IV | Arabic owner communication | Arabic reports and decisions. English repository documentation and exact identifiers. |
| V | Separate release authority | Preserve active holds. Owner-approved backup, migration and manual deployment only. Report merge and live health separately. |
| VI | Keep CureMed identity | `SiteLayout` and shared `StoreLogo` across headers, footer, previews and product variants in both languages. Preserve partner attribution. |
| VII | Manual selection has no financial effect | Test hidden prices, valid savings, stock, holds and unchanged structured offer gating. Server pricing, atomic checkout, coupons, settlement, retries and inventory remain untouched. Any financial scope change requires renewed planning and independent pricing evidence. |
| Project constraints | No rapid flashing | Label and icon with constant contrast, gentle 0.5 Hz shadow only, static reduced-motion presentation and keyboard checks. |

## Project Structure

### Documentation (this feature)

[Specification](spec.md) · [requirements review](checklists/requirements.md) · [research](research.md) · [data model](data-model.md) · [interface and placement contract](contracts/storefront.md) · [quickstart](quickstart.md) · [tasks](tasks.md)

### Source code boundaries

- `supabase/migrations/20261223000100_add_product_is_offer_release.sql` is the only new migration. Its entire intended DDL follows. Verify actual definitions after applying since name guards alone cannot detect incompatible objects.

```sql
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_offer_release boolean NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_products_is_offer_release
  ON public.products (created_at, id)
  WHERE is_offer_release = true;

NOTIFY pgrst, 'reload schema';
```

- `src/integrations/supabase/types.ts` and `src/lib/db.ts` implement [storage and mapping](data-model.md). `src/pages/admin/` owns draft intent, switch, errors and row pill. `src/lib/adminText.ts` and `src/lib/i18n.tsx` carry translations.
- `src/App.tsx`, `src/pages/ReleasesSales.tsx`, `src/lib/siteSeo.ts`, `server/catalog.ts`, `server/render.tsx` and `nginx.conf` implement the public route. Keep `server/index.ts` behavior. See the [read and route contract](contracts/storefront.md#public-reads-and-routing) for missing-schema handling.
- `src/components/site/`, `src/components/landing/`, `src/lib/landingBuilder.ts`, `src/index.css`, `src/pages/CuremedHome.tsx` and `src/pages/ProductDetail.tsx` implement the [menus](contracts/storefront.md#menus) and [six placements](contracts/storefront.md#badge-placement-and-purchase-boundaries). Preserve shared layout and preview behavior.
- Only the independent author edits test files, including typed fixtures and `supabase/tests/products/offer_release_column.sql`. No changes to existing migrations, frozen inventory/checker, Edge Functions, CI, deployment files or `ecommerce_mode`.

## Execution and independent plan debate

1. **Phase 0 complete.** [Audit](research.md) covers PR #91, permissions, schema inventory, projections, rendering and test assumptions. Repository evidence supports no RLS or grant change. Confirm actual access in isolation.
2. **Phase 1 complete.** Data, UI, route, failure and recovery contracts are specified. The manager reviews the task analysis before assigning authors.
3. **Independent plan debate complete (`APPROVE_WITH_REVISIONS`).** Provider verification (`orchestrator_capabilities`) confirmed `codex`, `claudeAgent_zai_glm`, and `antigravity` active while `claudeAgent` (`claude-fable-5-2`) is disabled (`Provider instance is disabled.`). Owner explicitly authorized **Gemini Neon 4 High** (`antigravity` / `gemini-4-neon`, `thought_level: "high"`) for the single independent plan debate (`خلي النقاش مع neon high 4`) and explicitly switched **`[IMPLEMENTER]`** from `glm-5.4` to **`claudeAgent_zai_glm` / `glm-5.3-flash` (`effort: "high"`)** (`غير المنفذ GLM 5.3 flash high`). Neon 4 High returned `APPROVE_WITH_REVISIONS` with zero owner-decision blockers; all 9 objections were accepted and resolved before TDD:

| ID | Severity | Resolution applied |
| --- | --- | --- |
| OBJ-01 | P1 | Recorded Gemini Neon 4 High debate + `glm-5.3-flash` High implementer in `plan.md` & `tasks.md`; split local sandbox gates from pre-rollout gaps (`no psql/postgres/initdb/docker` locally). |
| OBJ-02 | P1 | Exported `image: "/favicon.png"` in `src/lib/siteSeo.ts` and required explicit `image="/favicon.png"` on `<Seo />` in `ReleasesSales.tsx` and `server/render.tsx`. |
| OBJ-03 | P1 | Locked strict `isMissingOfferReleaseColumnError` matching (`HTTP 400`, `table === "products"` on server, `42703`/`PGRST204`, narrow `is_offer_release` regex), SSR `id` deduplication + strict `=== true` normalization, shared public product validity helper, and `rows.length >= count` check before `!page.length`. |
| OBJ-04 | P1 | Locked `AdminProductEditor` `offerReleaseEdit?: boolean` state machine (destructure both `offerReleaseEdit` and `isOfferRelease: _storedOfferRelease`, rely on `retryUpdatedAt` without extra `expectedOfferRelease`, reconcile on `completedDrafts`/save/discard, replace raw `Save failed: ${err.message}` with translated messages). |
| OBJ-05 | P1 | Forbade `.lb-nav-link` on `.release-link`, stripped preview `onClick` in `LandingAnchor.tsx` and `SiteHeader.tsx`, suppressed `aria-current="page"` in preview, added scrollable `.lb-header-dropdown`, enforced `animation: none !important` under `prefers-reduced-motion: reduce`, unified case-insensitive/default-port URL matching for header & footer. |
| OBJ-06 | P1 | Unified discount guard across ALL surfaces including sticky mobile bars in `ProductDetail.tsx` and `ProductLanding.tsx` (`Number.isFinite`, `price > 0`, `pct > 0`), detailed `FeaturedGlassCard` (`usePriceVisibility`, `t("price.contactUs")`, `t("common.outOfStock")`, add guard, non-focusable `isClone`), added `Phytophar` campaign family. |
| OBJ-07 | P2 | Added `SET LOCAL lock_timeout = '5s'`, `SET LOCAL statement_timeout = '30s'`, `NOTIFY pgrst, 'reload schema'`, and changed partial index to `(created_at, id) WHERE is_offer_release = true`. |
| OBJ-08 | P2 | Clarified green `tsc --noEmit` occurs after `T007` typed fixture updates (preserving strict test/impl separation) and kept raw `is_offer_release?: boolean` optional in `server/catalog.ts` input type. |
| OBJ-09 | P3 | Added `/releases-sales` static link to `/curemed` SSR preview `<nav>`, added `.fx-shop .fx-offer + .fx-buy { margin-top: .75rem; }`, and confirmed `AdminProductEditor` sidebar `Preview` card is out of scope. |

   **Baseline verification (`T002`, `0094434`):** `.github/workflows/ci.yml` is the sole workflow (`permissions: contents: read`; zero auto-migration or deploy triggers on `main`). Baseline Vitest `12/12` files (`382/382` tests) passed, `tsc` exited `0`, ESLint exited `0` (`0 errors, 19 warnings`), Python `scripts/tests` `51/51` + `fixture_safety_test.py` `8/8` + schema prerequisite/release checks `22/22` passed. Local sandbox lacks `psql`, `postgres`, `initdb`, and `docker`; live disposable PostgreSQL execution, built-nginx container checks, and real-browser geometry screenshots remain documented pre-rollout gaps.
4. **Delivery after debate.** Manager includes the constitution path and constraints in every handoff. Verify model, provider and effort. Gemini Helium Medium owns all tests from the spec and records expected failures first. **`claudeAgent_zai_glm` / `glm-5.3-flash` (`effort: "high"`)** owns this cross-layer production work per owner instruction. Preserve separation on fixes and escalation. Implement foundation → admin → public collection → menus and badges per [tasks](tasks.md). Retain evidence for all four stories.
5. **Review gate.** Run code, docs and test guards, local proof and all four independent CI jobs. Collect Neon High and Codex Bot findings against the same revision within at most three shared rounds. Deduplicate and route fixes by ownership. Owner decision before any further round. CodeRabbit advisory only, never wait. Assess received findings. Block P0/P1 and missing, failed, skipped, cancelled or pending mandatory checks. Link safely deferred P2/P3 to GitHub issues with impact and acceptance criteria. Verify latest head, base, mergeability, tested merge SHA, reviews, holds and release triggers immediately before merge. Record all omissions.

## Rollout, rollback and recovery

**Release boundary.** Under the supplied release state, merging to `main` does not run a production migration or Dokploy deployment (`autoDeploy: false`). This is an owner-supplied assumption, without live verification here. Dokploy configuration alone cannot rule out independent migration cron or sync jobs. Require current owner-side evidence before merge. If merge could apply SQL, obtain separate explicit migration approval first. No production, SSH, secret, scheduler, HOLD or deployment action is authorized by this plan.

1. Rehearse on a disposable representative copy with synthetic data. Record definitions, role matrix, migration order, lock wait, write interruption, application health and rollback proof. Ordinary index creation can block writers and the transactional ALTER can hold a strong lock through the build. Aim for uninterrupted service. Use a low-traffic window and bounded session lock and statement timeouts based on rehearsal. Abort on contention or unacceptable blocking. If the window cannot meet availability needs, replan before rollout. Do not substitute concurrent DDL inside the transactional runner.
2. Only with owner-authorized production preparation, verify exact revision, image digest for rollback, current ledger and pending set, single runner and recovery access. Take a **pre-migration restorable backup** of schema, products, permissions and ledger, record the recovery point and verify restore on an isolated target. Stop on drift, other pending migrations or missing restore proof.
3. **Migration first**, only with explicit owner approval. Apply the reviewed file through the approved controlled process. Keep old web serving. Verify checksum and ledger, definition, default, nullability, valid partial index, old rows, read permissions and API schema visibility. Confirm normal old-web reads. A schema-cache delay blocks web cutover. Missing/null reads use `?? false` and the bounded projection fallback. Reject explicit saves on a lagging schema. No silent write downgrade.
4. **Web second**, with separate owner deployment approval. Release the matched web, SSR and nginx image. Verify revision, health, route status, canonical, sitemap, current navigation, stock, price visibility and holds after cache expiry. No live test writes or orders. Report deployment only with measured evidence and state verification gaps.
5. **Recovery.** If SQL fails, keep the old image, check transaction outcome and reconcile schema with the separately written ledger. Never retry an uncertain outcome or edit a historical file. If web regresses, obtain operational approval and revert the web image/commit first including SSR and nginx. Verify prior paths, health and holds. Keep the permanent **NOT NULL DEFAULT false** column and index to preserve all toggled flags. No down migration is necessary. Optional non-destructive corrective SQL requires a separately reviewed forward migration and explicit owner approval. Never drop the column or reset flags. For data damage, preserve current evidence, compare with an isolated restore and obtain an owner recovery decision before any reconciliation. Rehearse the fix and repeat gates before resuming.
