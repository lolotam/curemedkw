# Implementation Plan — Shipping fee modes

**Branch** `feat/003-shipping-fee-modes` from main `0de5a047e242d20349f85ef82ad6a319f60ae897` · 2026-12-23 · [Feature](spec.md)

## Summary

Heavy under the [binding delivery policy](../../docs/delivery-pipeline.md) for money, schema, public settings, settlement and dispatch integrity. Deliver all four stories together. Keep the default free, bind new orders to an immutable service and price at creation, and verify every charge and fulfilment decision against that record. No operational activation.

## Technical Context

React 18, TypeScript, TanStack Query, existing translations and styling, Supabase Postgres/PostgREST and Deno Edge. No new dependency. One store, one public policy, one clock zone, current limit of 100 distinct products per checkout. No per-line network calls or recurring polling. One cached offer read, local timers and server revalidation. Time is injectable only into internal helpers. English LTR and Arabic RTL, desktop and mobile, all page styles. Use existing sanitized operation logs for outcome codes and aggregate failures. Never log tokens, full payloads or addresses.

## Constitution Check

[Constitution v1.1.0](../../.specify/memory/constitution.md) reviewed at entry and after design. The independent debate is complete and revisions are incorporated below. Runtime and operational proof remain pending.

| Gate | Entry constraint | Design and evidence required |
| --- | --- | --- |
| I | Preserve storefront and fulfillment holds | Existing gates on checkout, claim, finish and dispatch. Synthetic isolation only. No real orders. |
| II | Independent build and tests | Web lint baseline, types, Vitest, independent build, locked Deno and Python must all pass CI gate. Preserve measurement and release checks. |
| III | Evidence before integration | Heavy debate, independent tests from spec, Red then Green, same-revision reviews and final manager verification. |
| IV | Owner communication | Arabic throughout handoffs to owner and reports. Maintain repository document convention. |
| V | Release authority | Separate migration, Edge and manual Dokploy approvals. Report merge and observed deployment separately. |
| VI | Store identity | Reuse existing layouts, CureMed identity and accessible names in both languages. |
| VII | Server pricing | SQL verifies products, coupons, area, eligibility and integer totals. Atomic writes, retry isolation, evidence-only redemption, no stock or price-visibility bypass. |
| Motion | Static operable meaning | 2.4 s soft glow below 3 Hz, ≥4.5:1 text, text/icon independent of color, reduced-motion animation disabled with !important. |

## Project Structure

### Documentation

[Checklist](checklists/requirements.md) · [Audit and area inventory](research.md) · [Data model](data-model.md) · [Pricing](contracts/pricing.md) · [Checkout](contracts/checkout.md) · [UI](contracts/storefront.md) · [Fulfilment](contracts/fulfilment.md) · [Validation](quickstart.md) · [Tasks](tasks.md)

### Source code

- One additive migration after 20261223000100 owns policy reads/validation, frozen order fields, quote and claim functions, protected confirmation, Shipa checks, fingerprint and draft. Preserve the seven-argument RPC. Keep v1 replay and legacy zero-fee fingerprint stable.
- src/lib and src/integrations/supabase own policy types, Kuwait clock, exact region tuples, money estimates, read/cache, pending identity and order mappings. src/pages, src/components/admin and src/components/site own the independent admin draft, packing breakdown, accessible notices and totals. src/index.css and src/components/site/OrderLayout.css own motion and design-specific contrast. supabase/functions/_shared owns standard email rendering and accurate Shipa contract comments. Keep payment, webhook, inbox, scheduler and WhatsApp interfaces stable.
- Dedicated Vitest, Deno under existing includes, Python static checks and disposable SQL proofs belong exclusively to the independent author. See task file for paths. Never edit applied migrations, release JSON, deno.shipa.lock, CI workflow, lint baseline or the frozen checker.

## Phases and gates

1. Research and contracts establish server quote authority and redacted data boundaries. Configure 13:00 Asia/Kuwait with all seven days by default. Validate calendar at creation only. For payment, confirm the stored eligibility instant. No regulatory or account permission inferred.
2. Use the [owner-approved roster](#model-alignment). The one independent Heavy plan debate is complete; resolve all objections and rerun `/speckit-analyze` before implementation. Verify access, model and effort before handoff; report gaps and include constitution path and constraints in every brief.
3. Require independent Red evidence before corresponding Green work, including cross-story SQL cases before the single migration. Keep fixes with each owner. See [task dependencies](tasks.md#dependencies-and-delivery).
4. Manager runs relevant code, docs and test guards and local checks. Open scoped PR with evidence, omissions and tested SHA. Require green web, build, Deno, Python and final gate. Collect Neon High and Codex Bot against the same revision in at most three combined rounds. No counter reset. Owner approval before further rounds. CodeRabbit advisory, never wait. Block P0/P1 or missing, failed, pending, unexpectedly skipped or cancelled checks. File safe deferred P2/P3 as linked GitHub issues with impact and acceptance criteria. Recheck latest head, base, mergeability, tested merge revision, reviews, restrictions and any deployment triggers.

### Model alignment

Owner-approved roster for 003: **Astra 6.3 High** owns specification, plan and revisions. **Gemini Neon 4 High** performed the independent Heavy plan debate in place of Fable 5.2 Medium by explicit owner selection, and independently reviews the diff in shared rounds with Codex Bot. **Gemini Helium Medium** owns all tests and fixes in a separate session, excluding every implementing model. **GLM 5.3 Flash High** owns ordinary implementation; route difficult work directly to **GLM 5.4 High** or escalate after two unsuccessful ordinary fixes. This selection does not relax review, release or HOLD gates.

## Debate Resolution

`APPROVE_WITH_REVISIONS` — accepted 2 CRITICAL, 5 HIGH and 4 MEDIUM objections. References below are relative to this feature; IDs refer to [tasks.md](tasks.md). Resolution describes design changes, not executed tests.

| ID | Accepted change | Updated section and ownership |
| --- | --- | --- |
| OBJ-01 | Separate validation and post-write serialization; bounded shared lock before products | [data-model.md · Policy serialization](data-model.md#policy-serialization), [checkout.md · Decision order](contracts/checkout.md#decision-order), T003–T004/T011/T028 |
| OBJ-02 | Eight-country tuple parity and Kuwait-only Same Day | [pricing.md · Geography](contracts/pricing.md#geography), [spec.md · SC-002](spec.md#measurable-outcomes), T005/T009/T011–T012/T016/T018 |
| OBJ-03 | Fail closed on HOLD and visibility reads | [storefront.md · Purchase gates](contracts/storefront.md#purchase-gates), T010/T013/T016/T018/T019/T022 |
| OBJ-04 | Separate saved ID resume and lost-response replay; preserve edited carts | [checkout.md · Resume and lost responses](contracts/checkout.md#resume-and-lost-responses), T010/T013/T016/T018/T024 |
| OBJ-05 | Explicit contrast including express navy | [storefront.md · Accessibility](contracts/storefront.md#accessibility), T020–T021 |
| OBJ-06 | Packing UI owner, legacy email fragment and sample total | [fulfilment.md · Receipts](contracts/fulfilment.md#receipts), T024–T027 |
| OBJ-07 | Validate original and merged destinations; Hawally alias | [fulfilment.md · Carrier boundary](contracts/fulfilment.md#carrier-boundary), [pricing.md · Geography](contracts/pricing.md#geography), T005/T008–T009/T011–T012 |
| OBJ-08 | Explicit v1 refusal and activation hold | [checkout.md · Request](contracts/checkout.md#request), [plan.md · Migration-first rollout](#migration-first-rollout), T006/T011/T028 |
| OBJ-09 | Lock replay order first; one complete v2 delta | [checkout.md · Decision order](contracts/checkout.md#decision-order) and [Results and errors](contracts/checkout.md#results-and-errors), T003/T006/T010/T011/T013 |
| OBJ-10 | Block corrupt saves, synchronize draft, separate proof environments | [storefront.md · Admin](contracts/storefront.md#admin), [quickstart.md · Local and CI checks](quickstart.md#local-and-ci-checks), T001/T003/T013–T015/T028 |
| OBJ-11 | Use product net for offer and payable total for payment | [storefront.md · Amounts](contracts/storefront.md#amounts), T005/T016/T018 |
| Model Alignment | Owner-selected debate, review, test and implementation roles | [plan.md · Model alignment](#model-alignment), [tasks.md · Dependencies and delivery](tasks.md#dependencies-and-delivery) |

## Migration-first rollout

1. Rehearse [isolated restore and double apply](quickstart.md) including old web, existing payment attempts, new client and rollback. Review definition drift, session hashes, grants, legacy lockdown, payment retention/index/triggers, settings exposure, lock pressure and message output. Stop on unresolved failures. SQL proof and real-browser checks are separate from CI.
2. Verify exact reviewed revision, pending migration set, health baseline, ledger, rollback images/Edge bundle and single runner. Under separate authorization take a restorable backup with schema, data, permissions and ledger, checksum and restore proof in isolation. Do not access production for this design. No changes to ecommerce_mode, Shipa Live settings, deployment configuration, secrets, workers or HOLD at any stage.
3. Keep old clients serving. After **explicit owner production migration approval** apply the additive migration transactionally with local lock timeout 5 s and statement timeout 30 s or tighter rehearsed bounds. Avoid scans under the ALTER lock. Use guarded NOT VALID checks for additive columns and verify legacy values independently. Notify PostgREST schema reload. Inspect ledger checksum, definitions, grants, prior rows, old-client replay, protected reads, default policy and schema cache. Abort on blocking, mismatched objects or incompatible old traffic. A merge that applies SQL requires that approval before merge.
4. After separate approvals publish the matched shared email renderer with send-order-email and deploy web through Dokploy manually only if authorized. Retain legacy free behavior throughout coexistence. Verify versions, health, cache refresh and public/admin read boundaries without real transactions. Require the frozen schema guard where applicable plus independent proof of the new migration. Do not activate `paid` or `free_above_threshold` until v2 web is deployed and stable, with the matched receipt renderer verified, old-tab upgrade refusal checked in isolation, cache refresh confirmed and rollback readiness recorded. Activation remains a separate intentional store-admin operation, not part of this rollout. No live dispatch, test orders, messages or payment calls. Record gaps instead of claiming deployment.

## Rollback

Before activation, revert affected web and Edge images under operational approval while leaving additive SQL in place. After activation preserve access to existing confirmations, paid receipts and pending retries through the last compatible release. If necessary obtain owner direction to set only shipping_policy back to free_all for future orders before serving legacy checkout. Never auto-reset a setting. Old clients cannot create paid-mode orders. Keep compatible receipt/payment services for existing v2 orders. Check health and fee accuracy. Never drop additive columns, rewrite history, revert integrity functions to net-only logic, undo lockdown, change carrier settings or replay uncertain payment or shipping requests. For SQL failure keep old service, reconcile actual transaction and ledger before any retry. For corrupt state isolate evidence, compare an isolated restore, and require reviewed forward repair and explicit owner approval. No blind production restore.

## Complexity Tracking

The shared SQL migration is a single transactional change so intake, payment and carrier validation cannot disagree during cutover. Its additional cross-layer risk requires role, concurrency, clock and historical-digest proofs. No constitution exception.
