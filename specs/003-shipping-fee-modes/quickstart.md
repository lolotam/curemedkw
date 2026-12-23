# Validation guide

Future commands from repository root after implementation. Use synthetic fixtures, local mocks and disabled external network access for runtime tests. No provider, real order, credentials, messages or dispatch. Record revision, environment, commands, expected vs actual outcomes, omissions and reruns.

## Local and CI checks

T001 inventories these environments; T028 reports the actual revision, results and gaps separately. Local design workspace: Node 24.24.0, Vitest and Python present; `deno`, `psql` and `pg_restore` not on PATH. Use the project's Node 22 and Python 3.12 with workflow dependencies and jq for parity. Do not equate static inspection with a runtime pass.

- **Local:** focused Vitest and Python static checks (T003), then full web and available Python checks below. Record any environment mismatch. CI repeats mandatory checks with a separate web build.
- **GitHub Actions CI:** locked Deno suite, including COD email regression. Collect job evidence on the reviewed SHA; if CI is not available for a Red or Green, label that evidence pending rather than substituting a local pass.
- **Isolated PostgreSQL:** restore, executable SQL proofs, double apply and two-session concurrency below are separate from CI. Require proof **before requesting production migration approval**. No live production database operations.

### Local checks

```sh
npm ci --no-audit --no-fund
npm test -- --testTimeout=15000 shippingPolicy shippingQuote checkoutSession Cart Checkout AdminFlags OrderConfirmation AdminOrders orderEmailTemplate
npm run lint -- --suppressions-location .github/ci-lint-baseline.json
./node_modules/.bin/tsc -p tsconfig.app.json --noEmit --lib ES2022,DOM,DOM.Iterable
npm test -- --testTimeout=15000
npm run build
python3 -B -m unittest discover -s scripts/tests -p test_shipping_fee_modes.py
python3 -B -m unittest discover -s scripts/tests
(umask 077 && python3 -B -m unittest discover -s scripts/evolution/tests)
python3 -B supabase/tests/whatsapp/fixture_safety_test.py
```

### GitHub Actions Deno job

```sh
SUPABASE_SERVICE_ROLE_KEY=ci-mock-service-role-key deno test --config deno.shipa.json --frozen --allow-env=SUPABASE_SERVICE_ROLE_KEY
```

## Disposable PostgreSQL restore and double apply

Only on a verified empty isolated database with local service name curemed_disposable, matching roles/extensions, no network integrations and a synthetic custom-format archive at baseline 20261223000100. Verify database identity and archive contents first. Provision pre/post lockdown fixtures independently, keeping applied state unchanged during the migration. Compare with [002](../002-releases-and-sales/quickstart.md). No production connection or destructive clean. Missing tooling or archive is a documented proof gap.

```sh
set -eu
test -n "${SYNTHETIC_DUMP:?isolated fixture only}"
pg_restore --list "$SYNTHETIC_DUMP"
pg_restore --exit-on-error --single-transaction --dbname='service=curemed_disposable' "$SYNTHETIC_DUMP"
psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 -f supabase/tests/checkout/shipping_baseline.sql
for pass in 1 2
do
  psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 --single-transaction -f supabase/migrations/20261223000200_shipping_fee_modes.sql
  for proof in supabase/tests/checkout/shipping_{schema,pricing,replay,payment}.sql supabase/tests/shipa/shipping_integrity.sql
  do
    psql -X 'service=curemed_disposable' -v ON_ERROR_STOP=1 -v pass="$pass" -f "$proof"
  done
done
```

Run with Bash. Before the first apply record synthetic legacy orders, open attempts, v1 fingerprint and session, definitions, role privileges, ledger and historical row hashes. Run a separate baseline copy to demonstrate expected Red. Persist one v2 order, policy and digest from pass one across pass two in the disposable fixture. Other fixtures roll back. Compare definitions, existing and new facts, grants, ACLs, trigger counts and hashes across both passes. Rerun original checkout and relevant Shipa SQL suites on a separate fresh migrated fixture with defaults. Verify missing schema and lock timeout leave old web and ledger safe. Use two `psql` sessions to race first insert, conflicting admin upserts, UPDATE/key move/DELETE vs checkout and unpaid replay vs claim/settlement. Exercise both acquisition orders, including replay held behind an order lock and checkout behind a writer. Verify row-before-exclusive and shared-before-products, fresh committed reads, no `40P01`, no duplicate or partial writes, and bounded failure with `lock_timeout = '3s'` under prolonged contention. Measure lock waits and old-client reads under traffic. Restore a second clean copy and rehearse rollback per plan. A source check alone cannot satisfy this proof.

## Acceptance walk

- US1 — reload each mode, absent vs null/corrupt values, thresholds, days, 12:00 and default 13:00. Check pending controls, canonical draft, cache refresh, failures and unauthorized edits. Assert only shipping_policy changes.
- US2 — execute [vectors](contracts/pricing.md) and both clocks, full discount plus paid shipping, eight-country tuple parity, all 15 in English/Arabic, Hawally, near misses and incompatible destinations. Change policy without changing total, cross cutoff during submit, correct forged amounts, drop coupon, double click and reload. Check v1 upgrade error vs valid free replay and compare complete fresh/replay v2 deltas. No silent payment.
- US3 — inspect Cart in all three rendered styles, default direct path and all four Checkout styles. Measure both components at ≥4.5:1 including express navy. Confirm exact remaining, static success, glow frequency, reduced motion, keyboard, RTL/LTR, mobile, zoom, empty, hidden/unknown brands, all gate states, loading and network errors per [UI](contracts/storefront.md).
- US4 — compare confirmed and legacy orders across claim, callback, messages and Shipa dry preview. Include retry after cutoff/disabled day, lost response, unrelated basket edits, invalid evidence, stale credentials, late settlement and city-only/area-only corrections. Check frozen packing details, empty legacy shipping fragment and COD sample KD 22.000. Verify no outbound activity and compare before/after identities and totals.
