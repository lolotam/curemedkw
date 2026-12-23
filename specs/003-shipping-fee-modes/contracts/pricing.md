# Price, area and time contract

## Arithmetic

Only SQL authorizes amounts. TypeScript estimates with checkoutMoney and useCartCoupon. All arithmetic and comparisons use safe integer fils. Convert exact three-place KWD to fils once, reject malformed inputs before conversion. Sum validated unit fils × integer quantity. Apply current coupon terms on products only, percent half up to one fils (scaled thousandths of a percent divided by 100000), fixed capped at subtotal. Preserve existing minimum and invalid-coupon checks. Enforce safe intermediates and the order numeric range before insertion. Format amounts with three places only at display or KWD persistence boundaries.

Let N = subtotal_fils − discount_fils and T = freeThresholdKwd × 1000. Require 0 ≤ discount ≤ subtotal. Free means free_all or (free_above_threshold and T > 0 and N ≥ T). Fee = 0 if free, otherwise 1250 for next_day or 1500 for eligible same_day. Payable = N + fee. Remaining = max(0,T − N) in threshold mode only. No tax, COD, weight, distant-area or additional charges.

| Mode / address | N | T | Next fee / payable | Same fee / payable when open |
| --- | ---: | ---: | --- | --- |
| free_all | 19999 | 0 | 0 / 19999 | unavailable |
| paid | 20000 | 0 | 1250 / 21250 | 1500 / 21500 |
| free_above_threshold | 19999 | 20000 | 1250 / 21249 | 1500 / 21499 |
| free_above_threshold | 20000 | 20000 | 0 / 20000 | 0 / 20000 |
| free_above_threshold, far | 20001 | 20000 | 0 / 20001 | unavailable |
| paid, far | 0 | 0 | 1250 / 1250 | unavailable |

## Geography

Mirror all eight `src/lib/regionsData.ts` countries and their bilingual `(country, governorate, area)` tuples in a versioned private SQL lookup, including [all 15 rows and aliases](../research.md#far-area-inventory). Baseline: 417 distinct tuples; add nine Kuwait areas for 426 (418+), not nine aliases. T009 must flatten `COUNTRIES` and compare the actual SQL tuple set in both directions, including localized labels, duplicate detection and country coverage, not just totals or selected fixtures. Keep v1 geography rules for frozen records even if a future version changes the list.

Normalize canonical names and inputs identically using NFC, trim, replace runs of ASCII whitespace, NBSP and ASCII hyphen with one space, lowercase ASCII letters, remove Arabic tatweel and U+064B–065F marks, fold أ إ آ to ا. Match complete strings against stored English, Arabic, contract and explicitly listed aliases only. Accept `Hawally` as an official alias of `Hawalli` for both governorate and area (and the corresponding Kuwait city). Map Kuwait, KW, KWT and الكويت to Kuwait. No fuzzy or substring matching. For v2 require a unique tuple in the selected country, canonicalize to English for storage and compare the canonical city as follows (`src/pages/Checkout.tsx:265–268`):

- **KW only:** `city = area`. Classify Far-Areas in SQL, never from caller flags. Only a known non-far Kuwait destination can qualify for `same_day`.
- **AE, SA, QA, BH, OM, LB, JO:** `city = governorate`; `area` remains the selected area, not the city. Preserve Next Day pricing and free thresholds; never offer or accept `same_day` or enable international Shipa dispatch.

Reject empty, unknown, ambiguous, cross-country or conflicting data before acceptance. A locale toggle never changes identity. Existing v1 free-only clients retain historical address validation and cannot choose Same Day.

## Clock

Define `private.shipping_eligibility(p_policy jsonb,p_country text,p_far boolean,p_at timestamptz DEFAULT clock_timestamp())` and `shippingEligibility(policy, country, far, at = new Date())` using the same normalized inputs. Output eligible flag and reason (mode, disabled, non-Kuwait, far, weekday, cutoff in order of applicable exclusion, open only when none applies). Only a valid address can enable selection. Caller-accessible RPCs cannot supply p_at, timezone, evidence or eligibility. Keep helper private and revoke execution from client roles.

For a new order take one server instant after all pricing locks and immediately before authorizing creation. Evaluate `clock_timestamp() AT TIME ZONE 'Asia/Kuwait'` via that captured instant (`p_at AT TIME ZONE 'Asia/Kuwait'`). Use extract(dow) Sunday 0 and wall time strictly less than the parsed HH:MM:00. In TS derive Kuwait day/hour/minute with Intl.DateTimeFormat fixed zone, Gregorian calendar, Latin digits and h23 or UTC getters on a UTC+03 shifted instant. No device-local getters. Kuwait is UTC+3 without DST. Never compare only UTC dates. No public test clock.

- Require paid or free_above_threshold, switch true, non-far Kuwait area, included weekday and time strictly before closing. At 00:00 configured cutoff no instant qualifies. At 23:59 closing, the entire last minute is closed.
- 2026-12-23T09:59:59Z = Wednesday 12:59:59 eligible with switch on. 10:00:00Z = 13:00 closed. At noon setting, 09:00Z closes. 2026-12-24T21:00Z starts Friday (5). 2026-12-26T21:00Z starts Sunday (0). Test both sides, disabled days, empty days, midnight and an intentionally wrong browser clock.
- Recompute at mount, relevant edits, local cutoff and midnight, visibility/focus restoration and immediately before submit. Cancel obsolete timers on changes/unmount. Never auto-upgrade on reopening. Server refusal overrides an optimistic local clock. Keep Same Day disabled until refreshed authoritative time permits it.
