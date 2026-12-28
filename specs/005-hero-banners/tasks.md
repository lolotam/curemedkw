# Tasks: Homepage Hero Banners

**Inputs:** [Specification](spec.md), [plan and ownership](plan.md). **Delivery:** Medium; Phase 1 is T1–T3 with all ten approved pairs, not a smaller MVP. No application or test checklist item is completed by this design handoff.

The independent test author alone edits test files, in a separate session from the application implementer. Record expected failure before implementation and verify success afterward where reproducible. The manager verifies evidence and gates. Follow the [delivery policy](../../docs/delivery-pipeline.md) and the staffing override in the plan.

## T1 — Hero-only responsive artwork contract

- [X] T001 [US1] Test safe HTTPS and `asset:` mobile refs, unsafe ref rejection, hero-only scope and legacy image retention in [`landingBuilder.test.ts`](../../src/lib/landingBuilder.test.ts) and [`LandingEditorFields.test.tsx`](../../src/components/landing/LandingEditorFields.test.tsx).
- [X] T002 [US1] Add hero-only optional `mobile.image` using `safeLandingMedia`, retain `LandingItem.image` as desktop/legacy, and wire the editor field and draft validation in [`landingBuilder.ts`](../../src/lib/landingBuilder.ts), [`LandingEditorFields.tsx`](../../src/components/landing/LandingEditorFields.tsx) and [`landingEditorUtils.ts`](../../src/components/landing/landingEditorUtils.ts). Reuse the existing SQL contract without changing SQL.

## T2 — Responsive presentation and motion

- [X] T003 [US2] Exercise selected active artwork/backdrop, `<=42rem` stacking, legacy single-image/video/image-only/catalog behavior, AR/EN live copy and reduced motion in [`LandingPage.test.tsx`](../../src/components/landing/LandingPage.test.tsx) where observable; verify layout and animation in the visual pass below.
- [X] T004 [US2] Select only the active slide's matching art by container width; retain legacy modes and replace typewriter with title/description/CTA fade-up stagger in [`LandingPage.tsx`](../../src/components/landing/LandingPage.tsx), [`HeroHeadings.tsx`](../../src/components/landing/HeroHeadings.tsx) and [`landing.css`](../../src/components/landing/landing.css). Disable motion under reduced-motion preference; no flips.

## T3 — Explicit draft load for all ten pairs

- [X] T005 [US3] Test empty and populated hero loads, cancel/confirm replacement, all ten pairs and the limit of ten, and separation of load, save and confirmed publish in [`AdminHomepageBuilder.test.tsx`](../../src/pages/admin/AdminHomepageBuilder.test.tsx). Verify all ten and legacy compatibility through a save/publish round trip in an isolated environment, never production.
- [X] T006 [US3] Add the twenty approved files under `public/landing/hero/` and an AR/EN preset under `src/lib/` using the exact names and existing HTTPS paths in the [plan](plan.md). Check destinations against existing routes and applicable catalog targets; no sale or delivery promises.
- [X] T007 [US3] Wire explicit hero load and populated-hero replacement confirmation in [`AdminHomepageBuilder.tsx`](../../src/pages/admin/AdminHomepageBuilder.tsx) and [`LandingEditorFields.tsx`](../../src/components/landing/LandingEditorFields.tsx). Set only this hero's `settings.limit=10` on successful load; preserve other sections and existing separate Save and confirmed Publish controls.

## Manager verification

- [X] T008 Verify the isolated draft and published views against [`spec.md`](spec.md): narrow, exactly `42rem` and wider containers, both AR/EN, reduced motion, only active art/backdrop, all ten pairs, and unchanged legacy rendering. Verify CureMed identity, prices and holds remain unchanged; record evidence without live edits.
- [ ] T009 Verify applicable local checks, green CI, Neon High and Codex Bot on the current revision, and all merge gates and holds under the [delivery policy](../../docs/delivery-pipeline.md). The PR is the live record of these gates. Do not conduct manual production actions or migrations.

**Local evidence:** The independent feature suite passed (95 tests), as did TypeScript, source lint with the existing baseline and `npm run build`. In isolated PostgreSQL, `landing_builder.sql`, `publication_visibility.sql` and [`hero_images.sql`](../../supabase/tests/landing/hero_images.sql) passed. Browser checks used the actual editor and landing components with isolated data: both languages at 390px and desktop, mobile through 672px and desktop at 673px, ten active pairs, reduced motion, and consecutive keyboard navigation with focus retained. No production publication or migration.

## Dependencies

T1 establishes the shared document contract before T2 rendering and T3 integration. T2 rendering and T3 asset/preset work touch separate files; hero editor changes follow T1 because they share `LandingEditorFields.tsx`. Keep tests with the separate author regardless of sequencing. Manager verification follows completion of all three slices. No new RLS tables or queries are introduced.
