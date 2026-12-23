# Feature Specification: Unified CureMed storefront logo

**Feature Branch** `feat/001-unify-curemed-logo`

**Created** 2026-12-23

**Status** Planning complete, pending implementation

**Input** Initiative A applies [Constitution v1.1.0, Principle VI](../../.specify/memory/constitution.md) to every storefront logo, including previews. A shopper should always know which store they are visiting and whose product they are viewing.

## User Scenarios & Testing

### User Story 1 - Recognize the store and return home (Priority: P1)

As a shopper, I can identify CureMed and return home from any store logo, even when I arrive directly on a partner campaign.

**Why this priority** The header, footer and product navigation can currently identify different businesses on the same page.

**Independent Test** Open a branded product with three distinct images configured for the store, partner and old header. Inspect each store position and activate each separately in Arabic and English.

**Acceptance Scenarios**

1. **Given** a configured site logo, **when** a visitor moves from home to a brand and then a campaign, **then** every store position shows that image, is named `CureMed` and takes them to `/curemed` in one action.
2. **Given** no usable site setting, **when** any shared or order layout appears, **then** the built-in CureMed image identifies the store before a setting arrives and whenever it is absent or blank.
3. **Given** a landing page with old header and footer artwork, **when** either image switch is turned off, **then** that position reads `CureMed` as text, the other follows its own switch, and preview matches the live appearance without navigating away from the editor.

### User Story 2 - Identify the actual partner (Priority: P1)

As a shopper, I can distinguish a partner from the store and follow the partner's link.

**Why this priority** Showing the store as a partner misidentifies the brand at the point of selection.

**Independent Test** Focus one partner and hover another, with a custom card image for only one. Compare the menu, home carousel and brand details.

**Acceptance Scenarios**

1. **Given** a partner with a saved card image, **when** selected in the partner menu or shown in the “Our brands” carousel, **then** its card image, name and brand destination agree, while the main store identity stays CureMed.
2. **Given** a missing or whitespace-only card setting and an old brand header image, **when** that partner is selected, **then** its built-in logo appears even with a configured store logo.
3. **Given** a brand or product page, **when** inspecting the catalog and its search listing information, **then** brand artwork and manufacturer attribution still describe that brand.

### User Story 3 - Edit only effective settings (Priority: P2)

As an editor, I can tell which branding settings affect the store and which affect a partner.

**Why this priority** Obsolete controls would invite edits that cannot appear on the storefront.

**Independent Test** Inspect Branding and both homepage editor tabs in each language, then change a permitted setting on a draft with historical artwork and reopen it.

**Acceptance Scenarios**

1. **Given** the Branding screen, **when** editing a partner, **then** only its card logo can be edited and the help describes the partner menu and “Our brands” carousel. Site logo, white background removal and favicon remain usable.
2. **Given** an existing draft, **when** changing either image switch and saving, **then** the editor offers no replacement image, retains valid historical values and shows the chosen image or text on reopening.

### Edge Cases

- A blank, pending or failed lookup without a saved result uses the applicable built-in image. A later setting refresh updates that position. A failed image download must leave its accessible name intact.
- Switching partners by keyboard or pointer must never show a previous partner's custom image as the new selection.
- A landing page can show two images, two text labels or one of each. The same rules apply to restored drafts. A preview cannot launch shopping or navigation through a store mark.
- Cart redirects and pages without a logo retain their current behavior. Payment network marks, section links and product photos have distinct purposes.

## Requirements

### Functional Requirements

- **FR-001** All existing store logo positions MUST show the trimmed Site logo when set, otherwise the built-in CureMed image. Brand, route and page artwork cannot override it. Apply the existing white background option to each store image.
- **FR-002** Each live store mark MUST be named exactly `CureMed` and link to `/curemed`, including shared headers and footers, the sticky product bar and rendered cart, checkout, account, authentication, confirmation and payment return layouts.
- **FR-003** Live landing pages and previews MUST ignore both old logo selections. Each “Show logo” switch independently selects the store image by default or visible `CureMed` text when off. Preview MUST keep the same identity and disable outbound navigation, including the home action.
- **FR-004** The partner menu and legacy “Our brands” carousel MUST prefer the selected partner's trimmed Card logo and fall back to its built-in artwork. Neither may substitute the store or old header setting. Preserve partner names and destinations.
- **FR-005** Brand directories, automatic and manual landing cards, product imagery, brand search metadata and product brand attribution MUST retain their existing sources and destinations where applicable. Preserve footer descriptions, social links and legal content.
- **FR-006** Branding MUST remove the per-brand “Header logo” control and promises of a header override. Retain functional Site logo, white background removal, Favicon and partner Card logo controls with accurate guidance.
- **FR-007** The homepage editor MUST remove header and footer logo uploads and replacements, explain the two image switches and keep unrelated media editable. Editing these controls MUST leave historical brand settings and valid saved landing artwork intact.
- **FR-008** These behaviors MUST hold in Arabic (right to left) and English (left to right), retaining the site's responsive layouts, keyboard access, localized instructions and existing shopping restrictions.

### Key Entities

- **Store identity** consists of one approved site image, its built-in fallback, the name CureMed and one home destination.
- **Partner identity** belongs to a particular brand and has a card image, built-in artwork, name and catalog destination.
- **Landing page** has independent header and footer display preferences. Historic image choices remain inactive.

## Success Criteria

### Measurable Outcomes

- **SC-001** In both languages, 100% of tested live store marks across the listed layouts identify CureMed and reach its home in one activation, with zero brand substitutions.
- **SC-002** All four combinations of the two image switches match between live and preview in both languages, with zero editor exits on preview mark clicks.
- **SC-003** All eight current partners retain their own identities and links in the menu and carousel. Sampled brand and product search records have zero incorrect attributions.
- **SC-004** Editors can complete all four retained branding actions and both visibility changes in each language, with zero obsolete override controls or lost valid historical values.

## Assumptions

- The owner-approved Site logo is the source of truth. Approval of artwork itself, image hosting, upload policy and image download retries are outside scope.
- “Show logo” controls image visibility. Text retains the store identity when an image is hidden. The preview models the home destination while keeping its existing navigation safeguards.
- Existing permissions, save conflict handling, validation, publishing and storage remain in force. No new data, service, migration, monitoring, traffic target or compliance change is needed.
- No redesign of logo-free navigation, admin login, favicon, catalog, pricing, checkout, shipping, release controls or holds. All three stories are required for acceptance.
