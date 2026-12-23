# Feature Specification — Releases & Sales

**Feature Branch** `feat/002-releases-and-sales` | **Created** 2026-12-23 | **Status** Ready for independent plan debate

**Input** Initiative B. CureMed wants one place where shoppers can discover manually selected releases and offers, including full-price launches. Heavy delivery reflects a permanent catalog change, public discovery, two header systems, admin editing and six product presentations. [Delivery plan](plan.md) records implementation and release controls.

## Clarifications

### Session 2026-12-23

Decisions supplied in the brief. No additional owner answers needed.

- Q: What qualifies? → A: An administrator explicitly selects a product. Featured status, dates, discounts and stock never select it automatically.
- Q: What does the red label promise? → A: Collection membership only. Price, availability, checkout and shipping controls retain their existing authority.
- Q: Where do About and Contact go? → A: Keep both public pages and footer links. Replace only the header destinations, including previously published menus, without rewriting saved content.

## User Scenarios & Testing

### User Story 1 - Curate the collection (Priority: P1)

An administrator can promote a launch before any discount exists and remove it later. This supplies the selection used by every storefront view.

**Independent test** Create and edit products, reopen the list and editor, then simulate rejected saves.

1. Given a new product, when the editor opens, the selection is off. When enabled and saved, the reopened product and its row show the selection with price and Featured unchanged.
2. Given a selected product, when explicitly disabled and saved, the row loses its label. Unrelated edits and old drafts that never selected this setting preserve the saved choice.
3. Given denied access or an unavailable setting, when saving fails, the editor reports the failure in the current language, preserves edits and gives no success message. Visitors and ordinary accounts cannot change membership.

### User Story 2 - Browse a dedicated collection (Priority: P1)

Shoppers and search visitors can open the collection directly and find a product by brand. The public destination must work before it is linked prominently.

**Independent test** Open the direct address with a mixed catalog, no results and a failed load. Check the first response and interactive page separately.

1. Given two selected brands plus an unselected discounted product, opening `/releases-sales` shows both selections only. Picking one brand limits results and choosing All restores them. Product links open their usual details.
2. Given a pending read, visitors see loading feedback. On failure they can retry. A successful empty read offers a way back to `/curemed`.
3. Given a hidden price, unavailable stock or ordering restriction, shoppers can still discover selected products. They see no forbidden price or action. The existing restriction notice stays available.
4. Given a direct visit or search crawler, the initial page carries both languages, one heading, a canonical address, sharing metadata and selected product links or a meaningful empty state.

### User Story 3 - Find the collection from either menu (Priority: P1)

A shopper reaches the destination from desktop or mobile navigation. A publisher can preview it safely with older content.

**Independent test** Compare standard, default landing, published custom and draft menus in English and Arabic with and without reduced motion.

1. Given an enabled menu, opening it reveals one red collection link in place of About and Contact. On mobile it closes the drawer when followed. The current page is announced. Other custom destinations, partner navigation and CureMed identity survive.
2. Given a draft, activating that label cannot navigate. Given an older publication, visiting it leaves saved links unchanged. Both information pages remain reachable from the footer.
3. Given reduced motion, the link remains static and keyboard operable. Otherwise only a gentle glow changes. The label stays readable in both themes.

### User Story 4 - Recognize selected products (Priority: P1)

Shoppers can identify the same selection across different product layouts without mistaking it for an automatic price reduction.

**Independent test** Compare matched selected and unselected examples across all six presentations, varying prices, visibility, Featured and stock.

1. Given a selected full-price or hidden-price product, each presentation shows a red text badge without a savings claim. Removing the selection removes only that badge.
2. Given a selected discounted Featured product that is sold out, the badge, any valid savings, Featured and stock labels remain legible wherever supported. No purchase action is available for that product.
3. Given an unselected discounted product, a legitimate discount may still appear without the collection badge.

### Edge Cases

- Missing historic values behave as off. A rejected write must never be silently retried without the requested setting.
- If the chosen brand disappears on refresh, return to All. Include sold-out selections and brands represented only by those items.
- Preserve external links with similar paths and section shortcuts. Collapse a duplicate collection destination into the single official entry. Keep a deliberately hidden landing menu hidden.
- A temporary catalog outage must not be presented as an empty collection or permanent missing page. Hidden or unconfirmed prices must not flash while loading.

## Requirements

### Functional Requirements

- **FR-001** Only administrators can persist the on/off choice for each product. Default off for existing and new products. Support explicit removal independently of Featured, price, stock and all other products.
- **FR-002** Show “Releases & Sales” / “الجديد والعروض” beside Featured, explain the destination, badge and unchanged price, and show “Offer” / “عرض” on selected admin rows. Confirm only successful saves and keep failures actionable and recoverable.
- **FR-003** Show every and only selected public product once at `/releases-sales` with a bilingual introduction, responsive cards, All / الكل and only represented brands. Filtering must preserve normal detail links.
- **FR-004** Distinguish loading, failure with retry, successful empty with a `/curemed` link and populated results in both languages. Preserve useful initial content until an interactive outcome is available.
- **FR-005** Deliver indexable initial HTML with status 200 even for an empty collection, bilingual title and description, OpenGraph, canonical `https://curemedkw.com/releases-sales` and one sitemap entry. Keep other public destinations intact.
- **FR-006** In standard and landing desktop menus and mobile drawers replace the two information destinations with one compact red “Releases & Sales” / “الجديد والعروض” link to `/releases-sales`. Close on mobile navigation and identify the active page.
- **FR-007** Omit both old destinations from new header defaults, suppress old published header entries at display time, preserve other custom links, keep preview navigation inert, and retain `/about` and `/contact` plus links in both footers.
- **FR-008** Use a readable label, decorative tag icon, visible keyboard focus and text contrast of at least 4.5 to 1. Use a smooth two-second glow cycle below 3 Hz with no flashing. Stop all promotional motion under reduced motion. Preserve usable header height and spacing.
- **FR-009** Each selected product gets one static red “Offer” / “عرض” per presentation on standard cards, landing cards, homepage featured tiles, default detail galleries, campaign heroes including Peaks, and gold heroes. Avoid overlap with stock, discounts, Featured, imagery controls or text in either direction.
- **FR-010** Show that non-monetary badge regardless of visibility or discount. Hide all money and savings when prices are hidden or unknown. Percentage savings require visible prices and original price strictly above a positive current price. Selection never changes charges, discount eligibility, rounding, coupons, inventory or advertised purchase terms.
- **FR-011** Retain the existing ordering and shipping holds, notice and separate cart and checkout restrictions. No unavailable product can be added. No new route to order or pay.
- **FR-012** Preserve the approved CureMed store identity and accessible name on all affected public layouts and previews. Keep partner identity separate. Support English left-to-right and Arabic right-to-left across shopper and admin flows.

### Key Entities

- **Product** retains its identity and brand, with one durable selection shared by all views. The collection is derived from current public products.
- **Brand** groups selected products for filtering. **Landing document** supplies stored navigation and preview preferences independently of product selection.

## Success Criteria

### Measurable Outcomes

- **SC-001** Every create, enable, disable and unrelated-edit example survives reopening. Zero false confirmations or successful unauthorized changes in the failure cases.
- **SC-002** In both languages, 100% of expected products and zero others appear for All and each brand. All four load outcomes are distinguishable and retry succeeds after service recovery. Direct access and sitemap checks resolve to one canonical destination.
- **SC-003** Across both menus, both languages and both screen sizes, one activation from an open menu reaches the collection. Zero draft navigations, lost custom links, clipped controls or reduced-motion pulses.
- **SC-004** All six presentations pass the selection, discount, hidden-price, stock and hold examples in both languages with zero overlaps, unauthorized purchases or hidden monetary values, and no replacement of the store identity.

## Assumptions

- Use the existing catalog, languages, brand order and admin permissions. All is initially selected. No separate publication schedule, expiry, new permissions, analytics, price campaign, bundle or checkout change.
- Respect the landing menu visibility preference. Supply missing footer information links without changing saved documents. Language choice remains local to the shopper. The first response serves both languages together.
- Delivery requires independent tests and plan challenge. Merging and releasing are separate. Production backup, migration, manual deployment and recovery actions remain owner-controlled.
