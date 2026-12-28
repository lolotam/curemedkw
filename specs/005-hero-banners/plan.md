# Implementation Plan: Homepage Hero Banners

**Branch**: `feat/005-hero-banners` | **Tier**: Medium | **Scope**: Phase 1, all ten approved banners

## Summary

Record the approved [specification](spec.md) and [task order](tasks.md). This is a bounded homepage/editor feature across data normalization, rendering and draft UX; no database, permission, checkout or release change. The section controls reuse the existing homepage builder's draft, save and publish paths.

## Technical Context and Ownership

| Slice | Later application implementer owns | Contract |
| --- | --- | --- |
| T1 — Data | [`landingBuilder.ts`](../../src/lib/landingBuilder.ts), [`landingEditorUtils.ts`](../../src/components/landing/landingEditorUtils.ts), and mobile field wiring in [`LandingEditorFields.tsx`](../../src/components/landing/LandingEditorFields.tsx) | Keep `LandingItem.image` as desktop/legacy artwork. Normalize optional `LandingItem.mobile.image` only on `hero` items with existing `safeLandingMedia`, and validate it in the hero draft. Existing recursive SQL validation recognizes the nested `image` leaf, including valid `asset:` references, and asset discovery traverses descendants. No SQL change. |
| T2 — Rendering | [`LandingPage.tsx`](../../src/components/landing/LandingPage.tsx), [`HeroHeadings.tsx`](../../src/components/landing/HeroHeadings.tsx), [`landing.css`](../../src/components/landing/landing.css) | At container width `<=42rem`, select mobile artwork above copy; otherwise select desktop artwork alongside copy. If there is no mobile art use the existing desktop/legacy fallback. Resolve and render only the active slide's selected art, including its backdrop; retain existing single-image, video, image-only and catalog behavior. Replace the hero typewriter with staggered fade-up of live title, description and CTA in AR/EN. No flips or motion in reduced-motion mode; keep content and actions immediately usable. |
| T3 — Draft preset | [`AdminHomepageBuilder.tsx`](../../src/pages/admin/AdminHomepageBuilder.tsx) and hero-only UI in [`LandingEditorFields.tsx`](../../src/components/landing/LandingEditorFields.tsx); preset data under `src/lib/` and supplied assets in `public/landing/hero/` | An explicit load action replaces only hero items and sets that section's `settings.limit=10` (fallback is 8). Confirm first if populated; cancellation is a no-op. Update only the working draft. Keep existing explicit Save and confirmed Publish, with no automatic save or publish. Validate AR/EN copy and real existing destinations; do not make sale or delivery promises. |

**Verified repository seams:** [landing SQL](../../supabase/migrations/20261218000100_landing_builder.sql) recursively validates media leaves, discovers `asset:` references and honors section limits. [Publication SQL follow-up](../../supabase/migrations/20261219000400_landing_publish_safeupdate.sql) and [landing store](../../src/lib/landingStore.ts) keep publication separate from draft save. Use `https://curemedkw.com/landing/hero/<filename>` for the pack through the existing HTTPS media path; do not widen URL rules. Check CTA routes/catalog targets against the [router](../../src/App.tsx) and existing link handling in the builder rather than creating routes.

**Source artwork:** Approved catalogue composites in `public/landing/hero/`. The [media resolver](../../src/components/landing/useLandingMedia.ts) maps validated canonical URLs for this pack to the matching bundled files on the current origin. Preserve the exact filenames: each stem below has both `-desktop.webp` and `-mobile.webp` (twenty files total).

`01-serums`, `02-spotlight`, `03-face-routine`, `04-dry-skin`, `05-eight-brands`, `06-botanical`, `07-wellness`, `08-heat`, `09-kuwait`, `10-picks`.

## Constitution Check and Evidence

- Follow the [constitution](../../.specify/memory/constitution.md) and [delivery policy](../../docs/delivery-pipeline.md). Preserve CureMed identity in preview and storefront, authoritative pricing and price visibility, checkout/shipping holds, static access under reduced motion, and all release restrictions. No production actions or migrations.
- Owner staffing override for subsequent work: Cockpit GPT 6.2 Sol Medium for subagents, at most two. The independent test author is in a separate session, meets the model-independence rule and alone edits test files, including fixes. The application implementer edits only application files/assets. The manager owns integration, evidence and gates; use no further staffing substitution by inference.
- Test legacy compatibility and T1–T3 independently, including isolated draft save followed by explicit publish. Verify mobile, the `42rem` boundary and wider containers in both AR and EN, including reduced motion and active-only media. Do not validate by publishing to production.
- Manager verifies applicable local checks and green web checks, separate web build, Deno and Python on the current revision; preserve locked Deno coverage and lint baseline. Require Neon High and Codex Bot on the same revision, at most three shared rounds without owner approval; P0/P1 block merge, safely deferred P2/P3 require linked issues, and CodeRabbit is advisory. Respect all holds.

## Spec Kit Scope

Use the specify / plan / tasks templates proportionately. Keep the existing branch and feature pointer unchanged; fold the data contract and verification notes into this plan and the task list rather than generating auxiliary artifacts.
