# Product Image Studio PR B | Live price and parallel generation

Heavy · paid generation · owner exception: Codex Astra 6.3 wrote this plan alone, with no debate round (owner card, 2026-12-19). Design only, based on a571321. Record Heavy in the implementation brief and PR. Owner decision for Atlas is **allow with warning**. This supersedes the null-price proposal and browser-only cap in docs/plans/product-image-studio-ux.md:39–57,73. Keep PR A behavior (same plan:22–35). Proposed defaults below require no live provider experiments.

## What exists

Paths below use Studio for src/components/admin/ProductImageStudio.tsx, Hook for src/hooks/useHiggsfieldJob.ts, HF for supabase/functions/curemed-higgsfield and Atlas for supabase/functions/product-atlas.

- Studio:43–85 restores one provider/job. Catalog and form visibility depend on that single job (93–122,210–271). The whole dialog scrolls (187–189). QuoteForm owns one prompt, transfer scope, settings and manual estimate mutation (287–365). Confirmation checks approval against the quote ID and expiry before handing off (373–383,463–491).
- src/lib/productImages.ts:5–15 routes requests and downloads. src/lib/higgsfieldLanding.ts:6–49 defines the shared actions, rejects nonfinite setting numbers and invokes the function. HF/handler.ts:256–352 validates one prompt, may import saved media, calls estimate_image_cost and stores a five-minute quote with a provider reference. HF/schema.ts:344–355 can return null even here. Atlas/handler.ts:132–143 stores validated parameters and returns null credits without pricing.
- Hook:35–96 remembers one quote ID before submission, disables mutation retries and polls active jobs every five seconds while open. Studio:125–177,509–568,626–647 handles dismissal, focus, imports, uncertain states and elapsed time. Reuse this UI per job.
- HF/handler.ts:477–516 and Atlas/handler.ts:71–107 each accept a single ID, check existing jobs and reserve before paid I/O. See supabase/migrations/20261218000200_curemed_higgsfield.sql:140–169 and supabase/migrations/20261219000100_product_atlas.sql:57–69. A browser sending nine unrelated single calls gives neither handler a batch to validate.

## Interaction and state

1. Keep the dialog bounded to 90dvh. Use three grid rows (auto, minmax(0,1fr), auto), overflow hidden outside, min-height zero and vertical scrolling on the body only. Keep the close control clear. Put a solid footer with safe-area padding outside the scroll area. During drafting the only spend action is a type=button **Generate · 12 credits** with the live amount inside it. During submission keep it disabled with the count. In results show completion count and appropriate reset controls. Suppress implicit form submission and propagation to the editor. Enter in a textarea inserts a newline.
2. One shared provider/model, descriptor, settings including images per prompt, folder, reference role, ordered saved images and scoped transfer consent. Start with one labelled prompt. Add prompt appends and focuses a blank textarea. Remove by stable generated ID, focus next or previous, keep at least one. Disable Add at eight and enforce 1–8 in reducer and final handler. Never recycle IDs. Require each trimmed prompt, max 8,000 characters (HF/handler.ts:262–264, Atlas/models.ts:43–44). Identical text is intentional and needs separate quotes. Show row number, individual price, adjustments and inline error. Distinguish prompt count from model output count.
3. Use existing inline English/Arabic text, RTL/LTR and dir=auto prompts. Example labels “Add prompt” / “إضافة وصف”, “Generate · price unknown” / “توليد · السعر غير معروف”. Announce price changes politely and label each progress bar by prompt number. Avoid announcing every timer tick or moving focus when siblings finish.
4. Controller phases are draft, confirming, submitting, results. Draft rows hold {rowId, text, revision, key, phase, quote?, errorCode?}. Quote phases are incomplete, waiting, fetching, ready, expired, error. An offer freezes ordered {rowId, revision, key, id, credits, expiresAt, adjusted} plus session revision and total. Store an immutable run separately with row IDs, quote IDs, start times and individual outcomes. Keep the controller mounted across dialog close. Replace single-job visibility guards with run-level guards.

## Live estimates

- Reuse Studio:287–365 validation and payload construction. Check form validity silently, parse array settings, validate folder, schema defaults, reference eligibility, SVG and Vectorize constraints. Explain automatic image transfer before consent. No reference estimate until consent matches the current transfer scope. Revoke immediately on scope change. Remove Estimate, manual spend approval and their handlers. Retain transfer permission.
- Send one unchanged {action:"quote", ...QuoteInput} per valid row after 400 ms idle. Expect {id, credits:number|null, adjusted:string[], expiresAt}. Scope canonical keys to user, product, provider, connection generation, model descriptor, consent, row ID and complete normalized input. Sort object keys, preserve array order. Increment revision synchronously on every edit including A–B–A. Invalidate affected price and total before debounce. Shared changes invalidate all. Adding/removing rows recomputes the offer and preserves unchanged valid siblings.
- Own one timer and AbortController per row revision. Pass optional signal through both transports for quotes only. Cleanup on replacement, removal, disconnect, close and unmount. Accept success or failure only for current session, row, revision and key. Stable dependencies prevent Strict Mode and rerender duplicates. No focus refetch or automatic error retries. Explicit retry reprices only failed rows. Discard malformed IDs, dates, adjustments and invalid numeric values. Refresh once at expiry minus five seconds while visible, recheck on visibility return and activation. Already stale replies become errors without loops.
- Footer shows disabled “Complete prompts”, “Allow image transfer”, “Estimating…” or “Price unavailable” as applicable. Never show partial or previous totals. Sum all ready numeric prices using decimal strings aligned to a common scale with integer arithmetic, handling exponent notation. Preserve zero and original wire numbers. Each quote includes its image count once. No extra multiplication. Reject duplicate quote IDs. HF null blocks. Atlas null on a valid current quote alone enables **Generate · price unknown** with persistent “Atlas may charge for each prompt. The total is unknown.” An estimate failure never qualifies.

## Edge contract and concurrency

Keep quote, job, download and legacy single generate compatible. Use one authenticated studio envelope per click to either existing function, including a one-row run. Each item causes one independent generation request to the selected provider when newly reserved. No new endpoint, migration or background worker.

~~~ts
type Batch = { action: "generate_batch", items: { id: string, credits: number | null }[] }
type Result =
  | { id: string, outcome: "job", job: Job }
  | { id: string, outcome: "refused", code: string }
  | { id: string, outcome: "uncertain" }
type Reply = { results: Result[] }
~~~

- Within existing authenticated routing (HF/handler.ts:436–439,551–563, Atlas/handler.ts:124–156,159–178), validate the entire envelope before starting any item. Require exactly 1–8 items, exact keys, distinct canonical UUIDs using existing ID validation plus case normalization, finite nonnegative HF credits or explicit Atlas null. Reject nested arrays, mixed single/batch fields and oversized lists with HTTP 400 {error:"invalid_request"} and zero reservations/provider calls. Reject batch fields on legacy generate too. Derive owner server-side. Never accept a caller-supplied count as enforcement.
- Extract HF single generate into a helper. Reuse Atlas generate. Map validated items into Promise.allSettled immediately, bound by eight. Preserve owner, expiry, connection, saved-reference and exact credit checks, existing-job lookup, reservation and failure handling. Do not share mutable provider sessions. Return HTTP 200 with ordered results for structurally valid batches, including partial failures. Only allowlisted definite pre-reservation refusals such as quote_expired or quote_changed map to refused. Unexpected errors, transport ambiguity and failures after reservation map to uncertain unless a stored Job is available. No raw errors in replies or logs. Keep legacy behavior unchanged.
- The idempotency key for one click is its frozen set of unique quote IDs. Each existing reservation arbitrates concurrent replays independently. A replay can recover a job, never submit that reserved ID again. No atomic all-or-nothing guarantee. Limit applies per envelope only. Separate clicks, tabs and legacy singles are separate requests. A global quota would require separate durable coordination.

## Spend checklist and results

- [ ] Show the total before activation. Propose explicit confirmation above **50 credits** (strictly greater, a provisional UX threshold to catch expensive batches) or for **two or more unknown-price Atlas prompts**. One Atlas prompt needs only the visible warning. Repeat count, images per prompt and total or unknown charge in the dialog. Cancel sends nothing. Invalidate confirmation on any change.
- [ ] Acquire a synchronous ref lock on activation, including opening confirmation. Only its confirm handler can consume that pending offer once. Rebuild and compare the entire current offer, consent, readiness, cardinality and expiry immediately before dispatch. Mismatch releases to draft, clears approval and requires another click. Freeze editing, consume once, disable all submit paths and persist before network I/O. Never dispatch in effects, retry, abort paid calls on close or unlock into the previous offer.
- [ ] Persist a versioned sessionStorage manifest scoped like Hook:11–17 by user, product and provider, containing only ordered row IDs, quote/job IDs, start times and recovery states. Warn on storage failure and keep in-memory state. Restore before provider selection, fall back to legacy single storage. Never persist prompts, media, consent or provider data. Missing/corrupt entries never trigger generation.
- [ ] Mount one keyed result child per item. Add optional initialJobId to Hook:35–36 for mounting from the manifest with row-specific namespaces. Use its query/import functions only, never its single submit for batches. Show submitting and elapsed seconds immediately. While waiting for the aggregate reply, allow status reads after five seconds by known ID. Treat early job_not_found as pending, retry status only while the envelope is pending. Seed each matching query from the reply without regressing newer poll data. Ignore stale run updates. Match by ID, treat missing, duplicate or inconsistent results as uncertain. Stop polling definitive refusals. After disconnect or timeout retain IDs and offer Check job status. Never infer no charge from a missing job.
- [ ] Render running, succeeded, failed, refused and uncertain independently. Count terminal rows only. Preserve PR A elapsed seconds per active row, clear timers on terminal/unmount and label legacy resume time. Keep successes importable even if other rows fail. Key imports, rejection and focus by job and original index. A last rejection resolves only that row. Keep unresolved siblings and manifest until resolved or explicitly dismissed with possible-charge warning. Offer a fresh draft for refused/failed rows after results review, copying only selected failed text still in memory, requiring fresh quotes and a new click. No automatic replay of successes or uncertain jobs.
- [ ] Diagnostics use fixed strings only. Never log inputs, provider bodies, credentials, cursors, account details, identifiers or URLs. Tests use synthetic data and mocked I/O only.

## Implementation order and exact file list

One coordinated PR is feasible with existing reservation RPCs. If review size requires a split, land B1 first as an additive, unused contract, then B2 as the complete studio change. Never ship the client before both handlers support the action.

**B1 — contract and mocked edge tests**

- Add supabase/functions/_shared/productImageBatch.ts for validation, bounded dispatch and result mapping.
- Modify supabase/functions/curemed-higgsfield/handler.ts and supabase/functions/curemed-higgsfield/handler.test.ts.
- Modify supabase/functions/product-atlas/handler.ts and supabase/functions/product-atlas/handler.test.ts.

**B2 — browser**

- Modify src/lib/higgsfieldLanding.ts, src/lib/productImages.ts and src/lib/productImages.test.ts for action types and quote cancellation.
- Add src/hooks/useProductImageQuotes.ts and src/hooks/useProductImageQuotes.test.ts for revision scheduling, totals and offer validation.
- Add src/hooks/useProductImageBatch.ts and src/hooks/useProductImageBatch.test.ts for lock, manifest, restoration and outcome reconciliation.
- Modify src/hooks/useHiggsfieldJob.ts for optional initial ID. Preserve existing callers.
- Modify src/components/admin/ProductImageStudio.tsx and src/components/admin/ProductImageStudio.test.tsx for controller, footer, confirmation and keyed results.

## Verification

Use Vitest, Testing Library, controlled promises, fake clocks and act. Restore clocks and mocks after each case. Replace obsolete manual flow assertions and helpers (Studio test:61–76,195–261,339–361). Preserve recovery, accessibility, focus, import and progress coverage (same file:363–817).

1. Assert no Estimate or spend checkbox. Exercise every shared control, prompt, batch size, transfer revocation and ordered reference change. At 399 ms expect zero quotes, at 400 exactly one per changed valid row. Strict Mode, rerender and sibling edits add no duplicate calls. Capture both transports' abort signals. Resolve A1 after B and A2 despite abort, then reject an older request. Only A2 can price or generate. Repeat after removal and reopen.
2. Check 0, 0.1 + 0.2, multi-image totals, partial readiness, adjustments, stale clock without firing timers, duplicate IDs and invalid replies. Assert zero paid calls for every blocked case. Test 50 vs 50.01, cancel, changed offer during confirmation, and exact submitted IDs and credits.
3. Force two same-turn activations before React commits disabled state, repeated keyboard activation, double confirm, rerender, close/reopen and reload. Hold transport pending. Assert one envelope, exactly one occurrence per ID and zero automatic retries after rejection. Prove no parent form save.
4. Add eight identical prompts, force ninth through reducer and forged submit state, remove middle and re-add. Assert stable siblings and distinct IDs. In both Deno handler suites send nine valid distinct items and assert 400 plus zero reservations and zero paid mock calls. Also test zero, duplicate/case variants, malformed final item, wrong credits type, auth denial and legacy compatibility. Hold eight mock submissions until all eight start, then release in reverse order. Replay concurrently and verify exactly one paid mock call per reserved ID.
5. Atlas null shows exact enabled label and warning, sends null once for one row, blocks two until confirmed. HF null, missing Atlas quote and Atlas transport failure send zero. Verify EN/AR, RTL and keyboard focus.
6. Mix success, refusal, unknown, delayed status, poll error and early job_not_found. Verify per-row elapsed timers, independent completion, unchanged indices, no sibling reset or paid retries, legacy and interrupted recovery, inaccessible storage and product switch. Manually check narrow screens, zoom and scrolling with mocks. Assert footer stays visible and last field remains reachable.

Required gates on implementation, using the actual changed file paths for lint. Compare TypeScript with base. Only the reported existing Object.hasOwn diagnostics under supabase/functions/curemed-higgsfield/* are tolerated. Record any other failure.

~~~sh
npx vitest run src/components/admin/ProductImageStudio.test.tsx
npx vitest run src/hooks/useProductImageQuotes.test.ts src/hooks/useProductImageBatch.test.ts src/lib/productImages.test.ts
deno test supabase/functions/curemed-higgsfield/handler.test.ts supabase/functions/product-atlas/handler.test.ts
npx tsc -p tsconfig.app.json --noEmit
npx eslint src/components/admin/ProductImageStudio.tsx src/components/admin/ProductImageStudio.test.tsx src/hooks/useHiggsfieldJob.ts src/hooks/useProductImageQuotes.ts src/hooks/useProductImageQuotes.test.ts src/hooks/useProductImageBatch.ts src/hooks/useProductImageBatch.test.ts src/lib/higgsfieldLanding.ts src/lib/productImages.ts src/lib/productImages.test.ts supabase/functions/_shared/productImageBatch.ts supabase/functions/curemed-higgsfield/handler.ts supabase/functions/curemed-higgsfield/handler.test.ts supabase/functions/product-atlas/handler.ts supabase/functions/product-atlas/handler.test.ts
npm test
npm run build
~~~

## Risks and decisions

- Owner to confirm proposed 50-credit threshold and multi-prompt Atlas confirmation. Unknown pricing remains allowed. Confirmation is a UI safeguard, not a server spending limit.
- Simultaneous estimates may repeat cold imports (HF/handler.ts:295–344). Refresh lease contention can refuse individual rows (HF/handler.ts:153–179). Eight submissions may hit throttling or function timeouts. Measure with delayed mocks, preserve recovery and never retry spend. No provider throughput assumption.
- Maintain Heavy review (debate round waived by the owner), exact-head CI, owner money-merge approval and isolated staging gates (docs/plans/product-image-studio-ux.md:69). This document does not attest that those gates passed or authorize deployment.

## Owner decisions (2026-12-19)

- Confirmation above **50 credits** (strictly greater): approved.
- Confirmation for **two or more** unknown-price Atlas prompts; one prompt shows the warning only: approved.
- Ship as **one PR** (no B1/B2 split). Both edge handlers and the studio land together.
