<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
<!-- SPECKIT END -->

## Unified delivery pipeline v1.0

Before starting or accepting a handoff, every manager, implementer, test author and reviewer
must read the [project constitution](.specify/memory/constitution.md). Include its path and
applicable constraints in delegated briefs. Reply to the owner in Arabic throughout, including
progress, questions, decision cards and reports. Use English only for technical terms and
exact identifiers.

Read the [binding delivery policy](docs/delivery-pipeline.md) before starting. The manager selects and starts Light, Medium or Heavy automatically. Medium and Heavy require an independent test author and at most three shared Neon High and Codex Bot rounds. Further rounds need owner approval. P0/P1 block merge. Track safely deferred P2/P3 in GitHub.

Managers may merge all tiers after green CI and required reviews, including existing automatic deployment on merge. Preserve local checks and holds. Manual deployments and production migrations need separate approval. This policy replaces earlier tier-selection, staffing, review-count and routine merge instructions.

## Owner decision — CodeRabbit is optional for merges (2026-12-21)

Waleed (@lolotam) made CodeRabbit advisory for all CureMed pull requests across Light, Medium and Heavy, including open PRs. Merge as soon as all other applicable gates pass. Never wait for a CodeRabbit review, re-review, quota reset or the one-hour timeout. No separate waiver is needed.

Assess findings already received under the usual severity rules. All other review, CI, approval and deployment requirements remain unchanged.

## Plan summary after every merge

Report the active plan in three parts: «ما تم» (main tasks done, with PR numbers), «الباقي» (each remaining main task with its sub-tasks and status), «التوصية». Fold side tasks under their main task, and keep any roadmap/status file in sync. End every report with these headings exactly: «المطلوب منك»، «الخطوة الجاية اللي أنصح بيها»، «ملاحظة» (write «مفيش» when empty).

## Boundaries

Manual production actions, applying production migrations, server access, secrets and HOLD decisions stay Waleed's. These tiers add routing and merge-speed rules on top of the existing project gates; every gate already in force stays in force, and a tier never removes a coverage or review requirement the project mandates.
