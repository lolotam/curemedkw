# Checkout RPC and payment contract

## Request

Use [the original seven named arguments](../data-model.md#checkout-and-session). No alternate overload, fee field in customer data or client clock. Existing customer/item keys, validations and coupon normalization stand. Only p_expected_quote evolves.

- V1 carries exactly subtotal_millis, discount_millis, total_millis. Retain original normalized v1 request hash byte for byte on both sides and all old reply fields. Allow new v1 creates only in `free_all`. When `mode <> 'free_all'` raise SQL `22023 checkout_upgrade_required` even if the price would be zero. Do not send a misleading `quote_changed` response to an old tab. This creation gate does not reprice or invalidate matching existing v1 orders.
- V2 adds all fields shown here. Require exact keys and JSON types. Example at KD 20 minimum, open standard destination, KD 1 discount.

```json
{
  "subtotal_millis": 20000, "discount_millis": 1000, "total_millis": 20500,
  "delivery_speed": "same_day", "delivery_fee_millis": 1500,
  "shipping_policy": {"mode":"free_above_threshold","freeThresholdKwd":20,"sameDayEnabled":true,"sameDayCutoffTime":"13:00","sameDayDays":[0,1,2,3,4,5,6]},
  "shipping_area": "Sharq"
}
```

All millis are nonnegative integer fils, within the existing 1–12 digit envelope and representable order amounts. Speed is next_day or same_day, fee is an expectation only. Require canonical [Policy](../data-model.md#policy) and area string in v2. Reject partial or extra shape. Normalize policy, sort weekdays, normalize address, sort items. Hash v2 with all normalized quote fields including speed even at zero fee, language, identity, normalized customer, coupon and items. SQL additionally binds server token digest. Browser hashes its own canonical object separately. Exclude current instant, UI design and payment method. Keep v1 matching for pending legacy sessions across upgrade.

## Resume and lost responses

Before resolving a fresh key, check the valid tab session, actor and existing expiry/guest-token rules. Store only a normalized v2 `shippingExpectation` (speed, fee, policy and area) alongside the existing session **before sending**; no extra contact data. Distinguish two paths:

1. **Known order ID:** `resumableOrderFor(customerId)` in `checkoutSession.ts` looks up the saved ID for that actor without matching a live fingerprint. Offer separate resume even after 13:00, policy drift or basket edits. Fetch fresh `get_checkout_confirmation` with existing credentials and verify the same ID, online method, `orderStatus !== 'cancelled'` and `paymentStatus` in `RETRYABLE` (`pending_payment`, `payment_failed`, `payment_cancelled`, `payment_expired`). Show the authorized frozen breakdown and require explicit continuation under the purchase gates. Recheck status before starting payment on that ID; never recreate or reprice it. Missing, mismatched, unauthorized, malformed, terminal or verifying confirmations cannot start payment. Respect claim refusal including supersession. For resumed payment call `savePendingCart` with **confirmation.items**, projected to validated non-null product IDs and quantities, never live `lineItems`. If the item set cannot be proven, do not initiate resume. `PaymentCallback` clears only a paid matching basket, never an edited one.
2. **Lost response, no order ID:** reconstruct a candidate fingerprint from current actor, cart, coupon, customer and language plus **stored** `shippingExpectation` (current subtotal and discount, total recomputed with stored fee, not today's offer). If it equals `stored.fingerprint`, retry the identical confirmed request with its original `checkoutKey`, token and stored expectation, even across cutoff or policy change. Otherwise require a newly confirmed quote; never reuse that key with changed inputs. For v1 use its original fingerprint. On `same_day_cutoff_passed`, `same_day_unavailable` or `quote_changed`, discard the refused expectation and retire its key, retain same-actor token isolation, refresh and require renewed confirmation. No automatic new-key retry for these outcomes. Network uncertainty alone must not replace the original request.

## Decision order

1. In `create_checkout_order` set `SET LOCAL lock_timeout = '3s'` before locks. Validate request and existing HOLD including admin, guest token, customer and item syntax. Lock checkout key. Enforce actor, token, request hash, expiration and supersession before disclosure. A changed payload with a reused key is a conflict. New keys keep same-token/same-actor serialization and `previous_order_open` guard.
2. **Replay:** after matching session/hash/actor, `SELECT * INTO v_order FROM public.orders WHERE id = v_session.order_id FOR UPDATE` **before** `private.checkout_price_items` (replace the unlocked read at baseline line 355). Recheck session, ownership and status under lock. Preserve terminal, verifying and cancelled protections. For unpaid replay take the [shared policy lock](../data-model.md#policy-serialization) before product locks, check availability, prices and coupon. Return unchanged stored terms without consulting today's policy or schedule. Only if product/coupon drift independently requires supersession, resolve a current uncommitted Next Day offer, recheck session and status, close open attempts and supersede as today. Return the complete delta below, require fresh confirmation and preserve late settlement. For a legacy replay requiring replacement under non-free policy, raise `checkout_upgrade_required` instead of issuing a false delta; no mutation on error.
3. **Fresh:** take `pg_advisory_xact_lock_shared(20261223, 3)` in the private `VOLATILE` helper before `private.checkout_price_items` (products `FOR SHARE`). Read policy in a fresh statement, enforce the v1 creation gate, apply historical address validation for v1 or the [destination rules](pricing.md#geography) for v2, verify products/stock and coupon, then capture acceptance time. For v2 compare all policy fields, including threshold, switch, weekdays and cutoff even at equal totals. Policy or quoted-area drift returns `quote_changed` with reason `shipping_changed`, regardless of clock. For unchanged policy and area, disallowed same_day returns the errors below. Otherwise resolve invalid/changed coupon and item prices as today and compare all amounts including fee. Primary reason priority after eligibility is price_changed for changed subtotal, coupon_changed for invalid/changed discount, then shipping_changed for fee or total mismatch. Include current policy, lawful speed, fee, area and totals on each delta. Recompute with zero discount if coupon rejected. Include coupon_invalid as an explicit boolean on all deltas, so a simultaneous policy change cannot hide a rejected zero-value coupon. Never authorize a submitted number.
4. Only a matching, permitted, positive quote inserts order, lines, session and internal notification together. Preserve same-context supersession only on successful insert, without cancelling provider invoices. Failure rolls back the whole insert. Never fall back to direct writes.

## Results and errors

Retain statuses created, reused, previous_order_open and quote_changed and all existing fields including items with product_id/unit_price_millis on deltas. Extend private.checkout_order_result and both fresh/replay paths. Keep existing private signatures stable. V2 responses add delivery_speed and delivery_fee_millis.

**One v2 `quote_changed` shape** for fresh creation and replay supersession: use `private.checkout_quote_delta` for item deltas, keep status, reason, items, `subtotal_millis` and `discount_millis`, then merge SQL-derived `delivery_speed`, `delivery_fee_millis`, `shipping_area`, `shipping_policy`, `server_time` (UTC), `coupon_invalid` (explicit boolean) and `total_millis = subtotal_millis - discount_millis + delivery_fee_millis` last. Invalid coupons yield zero discount. Never leak a stale stored fee or the helper's net-only total. Legacy free-only deltas may leave `shipping_area` null for a missing address.

Use stored facts for successful/reused orders, legacy zero with null speed. Limit shipping_area to the normalized area already submitted on a delta. Omit shipping_area and shipping_policy on stored order results, including previous_order_open. Never return snapshot internals, tokens or customer details. Restricted get_checkout_confirmation gains only delivery_speed, delivery_fee_millis and boolean shipping_far (false for legacy). Strictly decode, reject malformed partial results and validate arithmetic before payment. Back-level responses without shipping fields may display historical zero on old confirmations only. Block new checkout on missing v2 support.

| Outcome | Required handling |
| --- | --- |
| quote_changed | No creation or payment. Sync items, remove invalid (coupon_invalid) or incompatible coupon, retain valid coupon for shipping-only drift, replace policy, recompute final summary, announce reason and await explicit resubmit. Never start a retry loop. |
| same_day_cutoff_passed | SQL 22023. Eligible weekday but at/after close. Select Next Day, disable Same Day, show local cutoff and require confirmation. |
| same_day_unavailable | SQL 22023. Free-all, switch off, non-Kuwait, far or excluded weekday, before checking clock. Select Next Day, show specific reason, reconfirm. |
| checkout_upgrade_required | SQL 22023. Refuse v1 creation outside free_all. Stop, refresh to v2 and reconfirm; no price-change loop or stale-key retry. |
| invalid_shipping_destination / invalid_checkout_quote | SQL 22023. Invalid address or malformed expectation. Correct/reload before retry. |
| invalid_shipping_policy / checkout_unavailable | No default on read/validation failure. Block submission and offer retry. |
| checkout_total_not_positive / checkout_amount_mismatch | Block payment, never round up. Out-of-range orders fail invalid_checkout_quote before insert. |
| ordering_disabled / product_unavailable | Preserve hold or require cart edit. No charge. |
| checkout_key_conflict / checkout_key_expired / checkout_superseded | Preserve existing single safe stale-key retry for unchanged confirmed requests only. Never classify clock or quote changes as stale keys. |
| previous_order_open / verification_pending / already_paid / order_cancelled | Preserve existing ownership, navigation and no-new-link handling. Do not clear an unrelated cart. |

On a clock refusal get fresh Kuwait time and policy via `public.get_shipping_offer() RETURNS jsonb` (read-only SECURITY DEFINER, fixed safe search path, EXECUTE only anon/authenticated after PUBLIC revoke, no parameters, no write). Return only `{shipping_policy,server_time}` from the canonical resolver and server instant. Use the same read for initial display/focus refresh to correct device skew with elapsed monotonic time. Reject stale responses. If refresh fails keep blocked. No purchaser data or integration access.

## Payment

Keep create-myfatoorah-payment request order identity and guest authorization unchanged. Pass stored total once through checkout_claim_payment with [frozen validation](../data-model.md#revalidation-without-repricing). Reuse active invoice or claim exactly once. No new invoice on unresolved status. Preserve coupon_no_longer_valid, order lock, HOLD at claim and finish, late result checks and idempotency. Never reapply cutoff, policy or pricing at payment. Keep bound signed webhook and callback outcome/evidence checks on order, attempt, amount and KWD. Verify only once per coupon redemption even on late success, repeated events or parallel workers. No client-confirmed settlement.
