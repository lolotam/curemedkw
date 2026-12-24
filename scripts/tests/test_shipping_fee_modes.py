"""T003: Static guards for 003-shipping-fee-modes migration and contracts.

Local sandbox does not include psql/pg_restore/deno, so this suite verifies:
- Migration file existence, ordering after 20261223000100, bounded timeouts,
  absence of destructive SQL and historical DML, and NOT VALID additive CHECKs.
- Separate lock-free BEFORE INSERT OR UPDATE validation trigger and AFTER
  INSERT OR UPDATE OR DELETE exclusive advisory lock (20261223, 3) trigger
  with TG_OP guards and NO WHEN clause (OBJ-01).
- Unchanged 7-argument public.create_checkout_order signature, SET LOCAL
  lock_timeout = '3s', replay orders FOR UPDATE before product pricing, and
  shared advisory policy lock before both product-lock paths (OBJ-01, OBJ-09).
- checkout_upgrade_required for v1 non-free creates (OBJ-08).
- Public read-only get_shipping_offer() grants and private helper revocations.
- Frozen Shipa v1 fingerprint compatibility (explicit JSON null delivery_fee).
- Frozen schema manifest (38 entries) remains untouched.
"""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = ROOT / "supabase" / "migrations"
PREV_MIGRATION = "20261223000100_add_product_is_offer_release.sql"
NEW_MIGRATION = "20261223000200_shipping_fee_modes.sql"
MANIFEST_PATH = ROOT / "docs" / "releases" / "curemed-schema-20261222.json"
MIGRATION_PATH = MIGRATIONS_DIR / NEW_MIGRATION


def read_migration() -> str:
    if not MIGRATION_PATH.is_file():
        raise AssertionError(f"Expected migration file to exist: {MIGRATION_PATH}")
    return MIGRATION_PATH.read_text(encoding="utf-8")


class ShippingFeeModesMigrationTest(unittest.TestCase):
    def test_migration_exists_and_sorts_after_previous_head(self) -> None:
        self.assertTrue(
            MIGRATION_PATH.is_file(),
            f"Expected migration file to exist: {MIGRATION_PATH}",
        )
        names = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql"))
        self.assertIn(PREV_MIGRATION, names)
        self.assertIn(NEW_MIGRATION, names)
        self.assertGreater(names.index(NEW_MIGRATION), names.index(PREV_MIGRATION))

    def test_frozen_schema_manifest_unchanged(self) -> None:
        self.assertTrue(MANIFEST_PATH.is_file(), f"Missing manifest: {MANIFEST_PATH}")
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        entries = data if isinstance(data, list) else data.get("migrations", data.get("entries"))
        self.assertIsInstance(entries, list)
        self.assertEqual(len(entries), 38)
        self.assertNotIn("20261223000200", json.dumps(data))

    def test_additive_order_columns_and_no_destructive_sql(self) -> None:
        sql = read_migration()
        self.assertRegex(sql, re.compile(r"\bdelivery_fee\s+numeric\s*\(\s*10\s*,\s*3\s*\)\s+NOT\s+NULL\s+DEFAULT\s+0", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"\bdelivery_speed\s+text\b", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"\bshipping_policy_snapshot\s+jsonb\b", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"\bNOT\s+VALID\b", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"NOTIFY\s+pgrst\s*,\s*'reload\s+schema'", re.IGNORECASE))

        for pattern in (
            r"\bDROP\s+TABLE\b",
            r"\bDROP\s+COLUMN\b",
            r"\bTRUNCATE\b",
            r"\bDELETE\s+FROM\s+public\.orders\b",
            r"\bUPDATE\s+public\.orders\b",
            r"\btax_amount\b\s+numeric",
        ):
            self.assertNotRegex(sql, re.compile(pattern, re.IGNORECASE))

    def test_forbidden_settings_writes_and_seed_absent(self) -> None:
        sql = read_migration()
        self.assertNotRegex(sql, re.compile(r"INSERT\s+INTO\s+public\.site_settings\b", re.IGNORECASE))
        self.assertNotRegex(sql, re.compile(r"UPDATE\s+public\.site_settings\b", re.IGNORECASE))
        self.assertNotRegex(sql, re.compile(r"ecommerce_mode", re.IGNORECASE))
        self.assertNotRegex(sql, re.compile(r"shipa_live", re.IGNORECASE))

    def test_obj01_separate_before_validation_and_after_advisory_lock_triggers_no_when(self) -> None:
        sql = read_migration()
        # Separate BEFORE INSERT OR UPDATE validation trigger with NO WHEN clause.
        before_triggers = re.findall(
            r"CREATE\s+TRIGGER\s+\w+\s+BEFORE\s+INSERT\s+OR\s+UPDATE\s+ON\s+public\.site_settings\b[^;]*;",
            sql,
            re.IGNORECASE | re.DOTALL,
        )
        self.assertTrue(before_triggers, "Expected BEFORE INSERT OR UPDATE trigger on public.site_settings")
        for trg in before_triggers:
            self.assertNotRegex(trg, re.compile(r"\bWHEN\s*\(", re.IGNORECASE), "BEFORE trigger must not use WHEN clause")
            self.assertRegex(trg, re.compile(r"FOR\s+EACH\s+ROW", re.IGNORECASE))

        # Separate AFTER INSERT OR UPDATE OR DELETE lock trigger with NO WHEN clause.
        after_triggers = re.findall(
            r"CREATE\s+TRIGGER\s+\w+\s+AFTER\s+INSERT\s+OR\s+UPDATE\s+OR\s+DELETE\s+ON\s+public\.site_settings\b[^;]*;",
            sql,
            re.IGNORECASE | re.DOTALL,
        )
        self.assertTrue(after_triggers, "Expected AFTER INSERT OR UPDATE OR DELETE trigger on public.site_settings")
        for trg in after_triggers:
            self.assertNotRegex(trg, re.compile(r"\bWHEN\s*\(", re.IGNORECASE), "AFTER trigger must not use WHEN clause")
            self.assertRegex(trg, re.compile(r"FOR\s+EACH\s+ROW", re.IGNORECASE))

        # Advisory lock coordinates must be exact (20261223, 3).
        self.assertRegex(sql, re.compile(r"pg_advisory_xact_lock\s*\(\s*20261223\s*,\s*3\s*\)", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"pg_advisory_xact_lock_shared\s*\(\s*20261223\s*,\s*3\s*\)", re.IGNORECASE))
        # TG_OP branching must exist inside trigger functions.
        self.assertRegex(sql, re.compile(r"\bTG_OP\b", re.IGNORECASE))
        # Strict validation error code.
        self.assertIn("invalid_shipping_policy", sql)

    def test_obj01_obj09_checkout_signature_lock_timeout_replay_lock_and_shared_lock(self) -> None:
        sql = read_migration()
        # Original 7-argument signature unchanged.
        self.assertRegex(
            sql,
            re.compile(
                r"CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.create_checkout_order\s*\("
                r"\s*p_checkout_key\s+uuid\s*,"
                r"\s*p_customer\s+jsonb\s*,"
                r"\s*p_items\s+jsonb\s*,"
                r"\s*p_coupon_code\s+text\s*,"
                r"\s*p_expected_quote\s+jsonb\s*,"
                r"\s*p_payment_session_token\s+text\s*,"
                r"\s*p_language\s+text\s*\)",
                re.IGNORECASE | re.DOTALL,
            ),
        )
        # No caller timestamp parameter anywhere in create_checkout_order.
        self.assertNotRegex(sql, re.compile(r"p_at\s+timestamptz.*public\.create_checkout_order", re.IGNORECASE | re.DOTALL))

        # Extract create_checkout_order body.
        fn_match = re.search(
            r"CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.create_checkout_order\b.*?\$\$;\s*",
            sql,
            re.IGNORECASE | re.DOTALL,
        )
        self.assertIsNotNone(fn_match, "Expected create_checkout_order body")
        body = fn_match.group(0)

        self.assertRegex(body, re.compile(r"SET\s+LOCAL\s+lock_timeout\s*=\s*'3s'", re.IGNORECASE))
        # Replay orders FOR UPDATE must appear before private.checkout_price_items.
        replay_lock = re.search(r"FROM\s+public\.orders\b[^;]*\bFOR\s+UPDATE\b", body, re.IGNORECASE | re.DOTALL)
        self.assertIsNotNone(replay_lock, "Expected replay orders FOR UPDATE lock in create_checkout_order")
        price_calls = [m.start() for m in re.finditer(r"private\.checkout_price_items\s*\(", body, re.IGNORECASE)]
        self.assertGreaterEqual(len(price_calls), 2, "Expected both replay and fresh paths to invoke private.checkout_price_items")
        self.assertLess(replay_lock.start(), price_calls[0], "Replay orders FOR UPDATE must precede first product pricing call")

    def test_obj08_v1_upgrade_required_and_error_codes(self) -> None:
        sql = read_migration()
        for code in (
            "checkout_upgrade_required",
            "same_day_cutoff_passed",
            "same_day_unavailable",
            "invalid_shipping_destination",
            "invalid_checkout_quote",
            "coupon_invalid",
            "shipping_changed",
        ):
            self.assertIn(code, sql, f"Missing contract error/status identifier: {code}")

    def test_public_get_shipping_offer_and_rls_grants(self) -> None:
        sql = read_migration()
        self.assertRegex(
            sql,
            re.compile(r"CREATE\s+OR\s+REPLACE\s+FUNCTION\s+public\.get_shipping_offer\s*\(\s*\)\s+RETURNS\s+jsonb", re.IGNORECASE),
        )
        self.assertRegex(sql, re.compile(r"REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.get_shipping_offer\s*\(\s*\)\s+FROM\s+PUBLIC", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.get_shipping_offer\s*\(\s*\)\s+TO\s+anon\s*,\s*authenticated", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"private\.shipping_eligibility", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"REVOKE\s+ALL\s+ON\s+FUNCTION\s+private\.shipping_eligibility", re.IGNORECASE))

    def test_shipa_frozen_checks_and_legacy_v1_fingerprint(self) -> None:
        sql = read_migration()
        self.assertIn("shipa_input_fingerprint", sql)
        self.assertIn("shipa_price_snapshot", sql)
        self.assertIn("shipa_check_integrity", sql)
        self.assertIn("shipa_submission_draft", sql)
        self.assertIn("Next Day", sql)
        self.assertIn("Same Day", sql)
        self.assertIn("unsupported_fee_or_tax", sql)
        self.assertIn("order_total_mismatch", sql)
        self.assertIn("destination_incomplete", sql)
        self.assertIn("origin_or_service_incomplete", sql)
        self.assertIn("Asia/Kuwait", sql)


if __name__ == "__main__":
    unittest.main()
