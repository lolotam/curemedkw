# CureMed Constitution

## Core Principles

### I. Storefront and fulfillment

Keep checkout and shipping holds in force until the owner explicitly changes them. A code
release never authorizes changing storefront settings, placing a real order or dispatching a
shipment.

### II. Independent build and test evidence

The final CI gate requires web checks, a separate web build, Deno and Python to succeed.
Preserve the locked Deno suite coverage and never increase the lint baseline. Keep the
[measurement record](../../docs/ci/standing-instruction-2026-11-18.md).

### III. Evidence before integration

The manager records scope, risk tier and acceptance checks before work. For Medium and
Heavy, a separate test author works from the specification and owns all test changes.
The application implementer writes application code only. Preserve that separation during
fixes and escalation. Check the current revision and required reviews before merging.

### IV. Owner communication

Use Arabic for every message to the owner, including progress updates, questions, decision
cards, explanations and final reports, even when the request is in English. Keep English
only for technical terms, tool and model names, commands, paths, code identifiers, exact
UI labels and errors. Explain their meaning in Arabic. Keep project conventions for code,
commits and repository documentation.

### V. Release authority

Honor explicit holds, release prerequisites and project-specific checks. An approved
merge can trigger its existing automatic deployment. Manual deployment and production
migrations require separate owner approval, including a merge that applies a migration.
Report delivery and verified deployment separately.

### VI. Unified CureMed Brand Identity

All public storefront pages MUST present CureMed as the store identity wherever a site
logo is displayed. Shared headers, footers, product-page navigation, campaign layouts
and landing-page previews MUST use the approved CureMed logo and its accessible name.

Brand-specific and landing-page settings MUST NOT replace the store identity. Partner
logos MAY appear in explicitly designated brand directories, partner menus, catalog
content, product imagery and brand-specific structured data identifying the actual
manufacturer or brand.

The storefront MUST preserve the distinction between CureMed as the store and the
brands whose products it carries. New exceptions require explicit owner approval.

### VII. Promotional & Bundle Pricing Integrity

The server MUST determine all payable product prices, promotion eligibility, bundle
composition, applicable discounts, coupon interactions and final order totals from
authoritative data.

Client-provided amounts and discount calculations MUST NOT authorize a charge.
A client quote may be used to detect changes and require renewed customer confirmation.

Checkout MUST validate availability and pricing and persist the resulting order,
items and checkout session atomically. Bundle and promotion changes MUST preserve
idempotency, payment retry safeguards, verified coupon settlement and applicable
inventory consistency.

Every promotion MUST define its eligibility, price basis, rounding, coupon interaction
and behavior when availability or prices change. Displayed savings MUST correspond to
the applicable server-authorized offer.

Promotional functionality MUST preserve price-visibility rules, checkout and shipping
holds, and the existing release controls.

## Project constraints

Keep application delivery, database changes and fulfillment operations separate. Confirm the
released revision and health before reporting deployment. Report gaps in live verification
without inferring approval from a successful build.

Promotional animation MUST respect prefers-reduced-motion, avoid rapid flashing and
preserve a readable, operable static presentation. Information and actions MUST remain
available without animation or color alone.

## Development workflow

Read this constitution at task start and on handoff. The manager includes its path and
relevant constraints in each brief. Before implementation and during review, check the
plan and proposed changes against them. Resolve conflicts before proceeding.

The [delivery policy](../../docs/delivery-pipeline.md) defines roles, checks and review
limits. For ordinary Medium work, planning includes producing and checking the task list.
Keep the complete Heavy workflow and stronger project requirements.

Changes affecting storefront identity MUST demonstrate consistency across affected
layouts, previews and supported languages. Promotional pricing changes MUST include
independent evidence for server-side validation, quote changes, retries, settlement,
applicable inventory behavior and hold enforcement.

## Governance

Record owner-approved amendments here and explain their scope in the pull request.
Increment the major version for incompatible changes, the minor version for additions,
and the patch version for clarifications. Update the amendment date and check the links
in [AGENTS.md](../../AGENTS.md) and [CLAUDE.md](../../CLAUDE.md). An unresolved conflict
with an owner decision or a hold must be raised with the owner before the affected action.

**Version**: 1.1.0 | **Ratified**: 2026-12-22 | **Last Amended**: 2026-12-23
