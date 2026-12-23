# Shipping data model

One forward migration, `supabase/migrations/20261223000200_shipping_fee_modes.sql`. Use the existing transaction runner, bounded local timeouts, idempotent DDL and catalog assertions. No historical DML, tax column, integration config, secret or new writable order endpoint.

## Policy

`public.site_settings.key = 'shipping_policy'`, with this complete canonical default `value` (JSONB).

```json
{
  "mode": "free_all",
  "freeThresholdKwd": 0,
  "sameDayEnabled": false,
  "sameDayCutoffTime": "13:00",
  "sameDayDays": [0,1,2,3,4,5,6]
}
```

| Field | Constraint |
| --- | --- |
| Policy.mode | String enum free_all, paid, free_above_threshold. Absent row or missing mode resolves to free_all. |
| Policy.freeThresholdKwd | Finite JSON number 0 through 9999999.999 KWD, exact multiple of 0.001. Default 0. Strictly positive for free_above_threshold, ignored for pricing otherwise. |
| Policy.sameDayEnabled | Boolean, default false. Ignored in free_all. |
| Policy.sameDayCutoffTime | ASCII string matching `^([01][0-9]\|2[0-3]):[0-5][0-9]$`, default 13:00. |
| Policy.sameDayDays | Array of unique integer numbers 0 Sunday through 6 Saturday, sorted ascending on save. Empty means closed every day. Missing defaults to all seven. |

Read absent fields individually with these defaults. Reject explicit nulls, non-object values, unknown keys, invalid types and invalid combinations. A missing required positive minimum in threshold mode is invalid. New saves require all five fields. Use an isolated key-specific SQL validation trigger with a strict canonical parser, failing with `invalid_shipping_policy` even on direct invalid writes or key changes into the row. Preserve existing admin-only INSERT/UPDATE and no new DELETE access. Add a dedicated permissive SELECT policy only for that key to anon/authenticated. No broader settings exposure. No seed required.

### Policy serialization

Install two distinct `FOR EACH ROW` triggers, neither with a `WHEN` clause. Branch on `TG_OP` inside each function; never inspect `OLD` on INSERT or `NEW` on DELETE.

1. `BEFORE INSERT OR UPDATE`: strictly validate and canonicalize `NEW.value` only for `NEW.key = 'shipping_policy'`, return NEW. **No advisory lock** here or in the parser, including the speculative INSERT branch of an upsert.
2. `AFTER INSERT OR UPDATE OR DELETE`: take `pg_advisory_xact_lock(20261223, 3)` only for INSERT into this key, UPDATE from or to this key, or DELETE of this key. No validation or row mutation. The actual row write/lock precedes the exclusive advisory lock, including `INSERT ... ON CONFLICT DO UPDATE`; never invert them on the conflict path (`40P01`). Preserve unrelated keys and triggers.

In `create_checkout_order`, `SET LOCAL lock_timeout = '3s'` before any locks. Follow [decision order](contracts/checkout.md#decision-order). A private `VOLATILE` helper takes `pg_advisory_xact_lock_shared(20261223, 3)` **before** `private.checkout_price_items` acquires sorted products `FOR SHARE`, on fresh and unpaid replay paths. Resolve current policy when needed in a separate fresh READ COMMITTED statement after the shared lock, without any settings row lock. This includes first insert vs absent row: see any writer committed before acquisition, otherwise a later writer cannot commit until checkout finishes. Last committed valid save wins. Timeout aborts the transaction with no partial result or fallback policy.

## Order and immutable quote

| Field | Definition |
| --- | --- |
| Order.delivery_fee | New numeric(10,3) NOT NULL DEFAULT 0 KWD. Allowed 0.000, 1.250, 1.500. |
| Order.delivery_speed | New text nullable DEFAULT NULL. When present, next_day or same_day. |
| Order.shipping_policy_snapshot | New jsonb nullable DEFAULT NULL. Exact Snapshot object below for every new v2 order. |
| Order.total | Existing numeric(10,3). On v2 require a strictly positive final amount (product net plus fee), at most 9999999.999 KWD. Net may be zero. |
| Snapshot.version | JSON integer 1 defining frozen rates, geography and pricing rules. |
| Snapshot.policy | Canonical complete Policy copied by SQL at acceptance. |
| Snapshot.area | Canonical English area from the validated address. |
| Snapshot.far | Boolean recomputed from original country, governorate and area under version 1. |
| Snapshot.acceptedAt | Server timestamptz expressed as UTC ISO 8601 with microseconds and Z, captured once at authorization after waits. |

A named CHECK accepts exactly two shapes. Legacy has SQL NULL speed and snapshot together and zero fee. No synthetic speed for old records. V2 has both non-null, complete typed fields and valid money equation. Use explicit predicates (`IS TRUE`, explicit NULL guards, finite amounts and safe casts). Make malformed JSON fail closed. Install CHECKs as NOT VALID with enforcement on new writes, validate in a later short reviewed transaction after rehearsal if a scan would block service. No table rewrite or history backfill. Abort on incompatible existing types/defaults/checks.

Use a BEFORE UPDATE guard to prevent changing shipping fields on any row, including downgrading a v2 row to legacy. For v2 also freeze currency, subtotal, discount, coupon, total and original country/governorate/city/area. Preserve status, tracking, notes, notifications, refunds and packing review overrides. Do not broaden INSERT or SELECT access. Keep original RLS on orders and order_items and the effective legacy lockdown. Verify actual direct shopper insert denial before activation. Admin manual orders remain under their existing controls.

## Checkout and session

Keep `public.create_checkout_order(p_checkout_key uuid, p_customer jsonb, p_items jsonb, p_coupon_code text, p_expected_quote jsonb, p_payment_session_token text, p_language text) RETURNS jsonb` unchanged. Use [the RPC contract](contracts/checkout.md) for v1 and v2, hash rules and response shapes. Do not overload or add a caller timestamp. Retain SECURITY DEFINER with hardened search paths, existing grants, private helper revocations and service-only payment and Shipa roles. Keep authentication, HOLD, item limits, product locks, stock validation, coupon terms and price recomputation before acceptance.

One private.checkout_sessions row per successful order, unique checkout key and order ID, same actor/token binding, request_hash, 24h expiration and supersession rules. Existing session replay precedes any current schedule test. On new v2 inserts persist all facts atomically with lines, coupon snapshot, session and existing notification. Fresh compatible v1 orders use legacy shape and only free_all. A drifted offer creates no new rows. Never update old financial facts. Keep private.checkout_coupon_redemptions, settlement on verified evidence only and managed private.shipa_coupon_snapshot from 20261222000100.

## Revalidation without repricing

Use one private frozen-order validator in checkout_claim_payment and private.shipa_price_snapshot. For legacy validate original zero fee/net equation and retain the optional tax check. For v2 revalidate the original [eight-country tuple and city rule](contracts/pricing.md#geography) (Kuwait city = area, elsewhere city = governorate), area classification, Kuwait-only Same Day eligibility at Snapshot.acceptedAt, fee from Snapshot.policy and versioned fixed rates, discount bounds, KWD and total from persisted facts. Reject incomplete/incoherent state, including NaN, invalid time, invalid destination and unsupported tax via optional JSON lookup. Never read current time or current shipping policy for this validation.

- Claim still locks order, verifies item quantity/unit/line sums, attempts, payload amount and currency. Preserve order-before-attempt locks, claim token, URL reuse, unknown/in-progress resolution, supersession, subsequent-generation coupon checks and late outcomes. Require stored attempt amount/currency and replay payload to agree with frozen total before returning a payable link.
- Shipa retains catalog/item checks and managed vs historical coupon evidence, reasons and locks. Use `order_total_mismatch` for a bad total and `unsupported_fee_or_tax` for invalid shipping facts/nonzero tax. Both block manual exceptions. Preserve `unsupported_currency`. Recheck effective destination against Same Day restrictions even after packing overrides.
- Keep private.shipa_input_fingerprint v1 byte-identical for valid legacy orders, explicitly emitting JSON null for the previously absent delivery_fee key instead of new default 0. For v2 bump document version to 2 and bind speed, fee, full snapshot and effective category alongside every old input including unmodified configuration, credential fingerprint, corrected delivery and reasons. Any change invalidates review. Use [fulfilment contract](contracts/fulfilment.md) at preview, preparation and begin.
