# Implementation Plan: Unified CureMed storefront logo

**Branch** `feat/001-unify-curemed-logo` | **Date** 2026-12-23 | **Spec** [Initiative A](spec.md)

## Summary

Medium under the [delivery policy](../../docs/delivery-pipeline.md). This bounded presentation change spans shared navigation, product campaigns, partner selection and two editors. It changes no price, authentication, payment, permissions, data schema or operational control. Reclassify before expanding into sensitive logic. No exceptions requested.

Use one store mark in three locations, remove obsolete override pathways and align the partner menu with the existing card setting. Preserve existing document and setting formats. The [UI contract](contracts/storefront.md) specifies names, destinations, fallback order and editor behavior.

## Technical Context

- React 18, TypeScript 5.8, React Router 6, existing React Query settings, Vite 5 web and SSR build. No new dependency, service or public API.
- Existing Supabase settings and landing documents stay untouched by rollout. No SQL, cleanup job, data migration or new data model. The [audit](research.md) records existing keys and normalization.
- Vitest 3, Testing Library and jsdom with memory routes and local fixtures. Node 22. Follow [verification commands](quickstart.md).
- `eslint.config.js` enables TypeScript and hook rules. Remove obsolete imports explicitly despite unused-variable checks being off. Inspect changed lines against existing suppressions. No baseline increase. `tsconfig.app.json` includes src and server with bundler resolution and no emit. Use the CI ES2022 library override.
- Mobile and desktop, dark and light, AR/RTL and EN/LTR. Eight current partners, two independent landing switches, all existing cart/checkout designs. Reuse cached site queries and eliminate legacy logo media fetches. No extra blocking load or animation.

## Constitution Check

[Constitution v1.1.0](../../.specify/memory/constitution.md) applies before research and after design. Both design checks pass. Execution evidence remains due.

| Principle | Before research | After design and required evidence |
| --- | --- | --- |
| I. Storefront and fulfillment | Preserve holds | Fixture-only cart/checkout and callback checks. No setting changes, real orders or dispatch. |
| II. Independent build and test evidence | Retain all four gates | Baseline lint, typecheck, full Vitest, separate build, frozen Deno and all Python suites. Keep CI measurement intact. |
| III. Evidence before integration | Medium brief, independent authors | Separate sessions and file ownership including fixes. Manager checks revision, local evidence, CI and required reviews. |
| IV. Owner communication | Arabic throughout | Arabic owner reports, technical identifiers preserved, project documentation in English. |
| V. Release authority | Existing controls apply | No deployment, migration or server action in scope. Preserve release prerequisites and report any later merge separately from verified deployment. |
| VI. Unified CureMed identity | No new exceptions | Shared identity and preview parity, explicit partner boundaries and bilingual evidence for all three stories. |
| VII. Promotional and bundle pricing | No pricing change | Keep offer visibility, purchase actions, totals and server authority intact. Run existing hold and visibility regressions. |

## Project Structure

### Documentation (this feature)

[Spec](spec.md), [quality checklist](checklists/requirements.md), [research](research.md), [UI contract](contracts/storefront.md), [quickstart](quickstart.md), this plan and [tasks](tasks.md). No separate data-model artifact is needed because there are no new fields or changes to stored constraints.

### Source Code (repository root)

| Production files under `src/` | Design |
| --- | --- |
| `components/site/StoreLogo.tsx` (new) | Own the global logo hooks, default image, exact accessible name and LandingAnchor. Allow presentation, visibility and preview inputs only. |
| `components/site/SiteHeader.tsx`, `SiteFooter.tsx`, `ProductLanding.tsx` | Replace each store mark with StoreLogo. Remove active-brand and landing logo precedence. Retain unrelated links, theme and metadata. Change BrandLogoPreview separately in the header. |
| `components/landing/LandingPage.tsx`, `LandingEditorFields.tsx` | Stop resolving and passing legacy logos. Preserve ordinary media, switches and localized explanation. |
| `pages/admin/AdminBranding.tsx`, `lib/adminText.ts` | Remove per-brand header field and update affected English and Arabic guidance. Preserve working controls. |
| `lib/db.ts` | Documentation only. Mark existing header key/hook dormant and describe card consumers. Preserve exports and behavior. |

Tests live beside components under `src/components/site/`, `src/components/landing/`, `src/pages/` and `src/pages/admin/`. See [tasks](tasks.md) for exact files. No route, layout wrapper, SEO, CSS, storage or backend edits planned.

## Execution and handoff

1. Phase 0 identified all store and partner paths in [research](research.md). Phase 1 defines their [contract](contracts/storefront.md) and [validation](quickstart.md). No open clarification.
2. Stage 3 starts with independent tests derived from the specification. Capture reproducible failures before production fixes and passing preservation cases. Introduce StoreLogo and its callers together with removal of landingLogo props to avoid a broken intermediate build. Coordinate the two edits to SiteHeader sequentially.
3. Verify provider availability and effort before assignment. Application work goes to `claudeAgent_zai_glm` / `glm-5.3-flash` at high effort. Tests go to a separate `antigravity` / `gemini-helium` session at medium thought level. Include the constitution path and constraints in both briefs. Preserve independence on fallback and escalation per policy.
4. Manager records all checks, gaps and the tested revision. Collect Neon High and Codex Bot on the same revision for at most three shared rounds, carrying prior counts forward. Further rounds require Waleed's approval. CodeRabbit is advisory without waiting. Assess received findings, block P0/P1 and track safely deferred P2/P3 with linked GitHub issues, impact and acceptance criteria.
5. Recheck latest head, base, mergeability, holds and all required outcomes before any merge. Missing, skipped, cancelled or failing required checks cannot pass. No manual release action. A defect requires a reviewed code correction preserving Principle VI, with no data repair or reactivation of overrides.
