# Feature Specification — Shipping fee modes

**Feature branch** `feat/003-shipping-fee-modes` · **Created** 2026-12-23 · **Status** Heavy design revised after independent debate; implementation pending

CureMed shoppers need to see what delivery costs before paying and know when a coupon or a change of destination affects the offer. Store admins need to control the offer without changing carrier operations.

## Clarifications

### Session 2026-12-23

- Q: Which offers can an admin choose? → A: Free for everyone by default, paid delivery, or free at a configurable minimum. Paid Next Day costs KD 1.250 and optional Same Day costs KD 1.500. Both eligible options become free at the minimum.
- Q: What counts toward the minimum? → A: Product subtotal less coupon discount, inclusive at the boundary, counted in whole fils.
- Q: What happens in the 15 Shipa Far-Areas? → A: Next Day pricing only, no surcharge, no Same Day, and an explicit extra-time notice in either language.
- Q: How is the minimum promoted? → A: Both Cart and Checkout show a red smooth glow and the exact shortfall, then calm free-shipping confirmation, only for the minimum offer.
- Q: When can shoppers choose Same Day? → A: Owner update. Before 13:00 Kuwait time by default, on all seven days. Admins can change the time and days. Pickup runs 13:00–18:00, uploads are due at least one hour before pickup and warehouse preparation ends at 16:00. An admin can move closing to noon for a 13:00 pickup. Selection alone never reserves the service.

## User Scenarios & Testing

### User Story 1 - Configure delivery (Priority: P1)

An admin selects a price policy and calendar independently of the store hold and carrier. This controls every subsequent offer.

**Independent test** Save each mode, reload as admin and observe the public offer with synthetic carts.

1. Given no policy or no mode, opening the store gives free Next Day only. Given a valid policy, saving a change affects new quotes without changing existing orders.
2. Given a positive minimum, a 12:00 close and Friday disabled, reloading restores all three. Invalid minimum, time or weekday leaves the prior policy intact. A shopper cannot save changes.
3. A missing policy opens with defaults. A corrupt policy or failed read shows a reload option and cannot be saved over. While saving, the controls are locked; success shows the saved values and refreshes the offer.

### User Story 2 - Choose and confirm delivery (Priority: P1)

A shopper can compare available speeds and confirm a single payable amount. Wrong eligibility could charge for an unavailable service.

**Independent test** Use a fixed Kuwait clock, normal and distant addresses, both languages and carts around KD 20.000.

1. Given paid delivery on an enabled day at 12:59:59, selecting Same Day adds 1,500 fils. At 13:00:00 the option closes, Next Day adds 1,250 and a notice explains the switch. On a disabled day Next Day applies from midnight.
2. Given KD 20.000 net and a matching minimum, both eligible speeds cost zero. A one-fils coupon now reduces net to KD 19.999 and restores both paid rates. At closing only free Next Day remains for a qualifying basket.
3. Given Same Day selected, changing to any Far-Area removes that choice and shows the longer delivery notice even at zero fee. A stale or forged selection cannot create an order.
4. Given an admin edit after display, submitting the old quote shows a revised offer and requires a fresh confirmation even for equal totals.
5. All eight supported countries accept valid destinations. In Kuwait the city matches the area; in the other seven the city matches the governorate and the selected area belongs to it. Only Kuwait offers Same Day.
6. Given a full product discount and paid Next Day, the shopper sees zero product net and can pay KD 1.250 for delivery. With free delivery the final zero amount cannot start payment.

### User Story 3 - Understand the free-shipping offer (Priority: P1)

Shoppers can read exactly how much more qualifies while editing either surface, including when they disable motion.

**Independent test** Move one fils below, to and above the minimum in Cart and Checkout, then remove the coupon and empty the cart.

1. Given a visible eligible basket, a change updates one shortfall or confirmation in place. With reduced motion the same meaning and actions remain, without animation.
2. Given a hold, hidden prices, an empty cart or another mode, neither message appears. While store or visibility checks are pending or failed, show neither message nor purchase actions. A hidden or unknown brand hides basket prices and prevents purchase.

### User Story 4 - Pay and fulfil the confirmed order (Priority: P1)

Shoppers and staff can reconcile payment, receipt and selected service. Late payment must not cause duplicate collection or change delivery.

**Independent test** Retry a pre-closing order after closing, repeat payment evidence, compare receipts and preview fulfilment with synthetic data.

1. Given a confirmed Same Day order, retrying payment after closing or a policy edit retains its fee, speed and total. Repeated verified payment consumes at most one coupon use.
2. Given valid items and an authorized fee, the receipt, staff breakdown, payment and shipping checks agree. A modified fee, total or service cannot be used. Historical orders remain readable and payable under their original terms.

### Edge Cases

- Reevaluate on quantity, coupon application/removal/expiry, area, day, time and setting changes. Do not silently submit after an automatic switch. A stale policy yields `quote_changed`. If only the time window expired use `same_day_cutoff_passed`, or `same_day_unavailable` on an excluded day.
- A full discount leaves only any applicable shipping payable. A nonpositive final amount cannot initiate online payment. No coupon applies to delivery.
- Missing settings and failed reads differ. On failure suppress the offer, show retry and prevent unconfirmed purchases. Reject unknown or conflicting destinations across all supported countries. A packing correction cannot make a distant original or corrected address eligible for Same Day.
- Old checkout clients can create free orders while the default applies. Otherwise require an upgrade for new orders, not a repeated price-change prompt. Never reprice a stored order.
- Resume only a verified retryable, non-cancelled order, even after an unrelated cart edit. Payment must not clear that edited basket. If the order response was lost, retry the same confirmed request first when the original details still match; a refused or changed offer needs fresh confirmation.

## Requirements

### Functional Requirements

- **FR-001** Only admins can save `free_all`, `paid` or `free_above_threshold`, a minimum in KWD, the Same Day switch, cutoff and weekdays. Require a positive minimum with at most three decimals in the third mode.
- **FR-002** Accept 00:00–23:59, default 13:00, and any subset of Sunday to Saturday, initially all enabled. Use Kuwait local time independent of device locale.
- **FR-003** Apply exactly the locked prices and inclusive post-coupon rule above. Free-for-all means zero Next Day only. Charge each fee once. Show three decimals.
- **FR-004** Offer Same Day only in Kuwait in the two selectable-speed modes, when enabled, outside the 15 Far-Areas, on a chosen day strictly before closing. Explain the cutoff and automatic Next Day fallback in Arabic and English. Free eligibility changes price only.
- **FR-005** Recognize all [15 contract destinations](research.md#far-area-inventory) in both languages and enforce the same restrictions at order creation. Explain extra time without promising arrival tomorrow.
- **FR-006** Verify current availability, products, coupon, policy, address, selected speed and time at order creation. Reject tampering. Require renewed confirmation after any relevant change, including changes to minimum or switch without a price change.
- **FR-007** Only the minimum mode with a positive minimum shows the exact remaining amount or free confirmation on both shopping surfaces. Hide both for empty, held or price-hidden baskets.
- **FR-008** Use a smooth red glow below the minimum, strictly below 3 Hz, constant text contrast at least 4.5:1 and text plus icon independent of color. Honor `prefers-reduced-motion` with no animation. Confirmation stays static.
- **FR-009** Save order, lines and session together or none. Preserve shopper isolation, safe retries, older clients and all existing order facts. Prevent duplicate creation or collection.
- **FR-010** Preserve checkout, payment and dispatch holds including `ecommerce_mode`. Charge only the verified stored positive total. Record coupon use only against verified payment.
- **FR-011** Show the confirmed speed, fee and final total in the order confirmation, standard receipt and admin order detail. Keep messages and payment amounts consistent with the order. Validate the selected service before dispatch.
- **FR-012** Keep released settings, historical shipments, store identity, existing price visibility and inventory safeguards intact. A code change cannot activate shipping or authorize production operations.

### Key Entities

A single store policy governs new offers. A quote binds a basket, coupon, destination and choice. A confirmed order freezes the price and service for payment, messages and fulfilment. Each checkout session belongs to one shopper context.

## Success Criteria

### Measurable Outcomes

- **SC-001** All three admin modes round-trip. All tested boundary baskets reconcile to the fils across offer, order, payment and receipts, with zero silent changes.
- **SC-002** Every listed destination in all eight countries passes the country-specific address rule; fabricated combinations fail. All 15 distant destinations in both languages and all seven non-Kuwait countries exclude Same Day. Every closing, weekday and midnight boundary case gives the expected choice, including free shipping.
- **SC-003** In both languages on every available cart and checkout design, a shopper can identify the remaining amount or confirmation without motion or color. All measured text meets 4.5:1 and no hold or empty case displays the offer.
- **SC-004** Duplicate submissions, interrupted payments and repeated evidence produce zero duplicate orders for the same request, zero extra charges and at most one verified coupon use. Zero changed historical rows from rollout or unauthorized reads or writes in isolation tests.

## Assumptions

Next Day is preselected. Same Day starts disabled until explicitly enabled. Preserve existing destination coverage. Carrier service is domestic and the Next Day rate is a pricing label for distant areas. Existing product, coupon, address and payment services remain prerequisites. Exclude new tax, weight fees, COD, carrier activation, guaranteed delivery dates and holiday calendars. All four stories are required.
