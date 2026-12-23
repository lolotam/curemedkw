"""Static invariants for the 002-releases-and-sales migration and proof SQL.

Local sandbox does not include psql/postgres/initdb/docker, so this suite
verifies the migration ordering, timeouts, DDL contract, absence of
destructive statements, frozen schema manifest integrity, and rollback-only
SQL proof structure without claiming live PostgreSQL execution.
"""

import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS_DIR = ROOT / "supabase" / "migrations"
PREV_MIGRATION = "20261222000100_atomic_checkout_and_coupon_settlement.sql"
NEW_MIGRATION = "20261223000100_add_product_is_offer_release.sql"
MANIFEST_PATH = ROOT / "docs" / "releases" / "curemed-schema-20261222.json"
PROOF_SQL_PATH = ROOT / "supabase" / "tests" / "products" / "offer_release_column.sql"


class OfferReleaseMigrationTest(unittest.TestCase):
    def test_migration_exists_and_sorts_after_previous_head(self) -> None:
        migration_path = MIGRATIONS_DIR / NEW_MIGRATION
        self.assertTrue(
            migration_path.is_file(),
            f"Expected migration file to exist: {migration_path}",
        )
        names = sorted(p.name for p in MIGRATIONS_DIR.glob("*.sql"))
        self.assertIn(PREV_MIGRATION, names)
        self.assertIn(NEW_MIGRATION, names)
        self.assertGreater(names.index(NEW_MIGRATION), names.index(PREV_MIGRATION))

    def test_migration_sql_contract_and_safety(self) -> None:
        migration_path = MIGRATIONS_DIR / NEW_MIGRATION
        self.assertTrue(
            migration_path.is_file(),
            f"Expected migration file to exist: {migration_path}",
        )
        sql = migration_path.read_text(encoding="utf-8")

        self.assertRegex(sql, re.compile(r"SET\s+LOCAL\s+lock_timeout\s*=\s*'5s'", re.IGNORECASE))
        self.assertRegex(sql, re.compile(r"SET\s+LOCAL\s+statement_timeout\s*=\s*'30s'", re.IGNORECASE))
        self.assertRegex(
            sql,
            re.compile(
                r"ALTER\s+TABLE\s+public\.products\s+ADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\s+"
                r"is_offer_release\s+boolean\s+NOT\s+NULL\s+DEFAULT\s+false",
                re.IGNORECASE | re.DOTALL,
            ),
        )
        self.assertRegex(
            sql,
            re.compile(
                r"CREATE\s+INDEX\s+IF\s+NOT\s+EXISTS\s+idx_products_is_offer_release\s+"
                r"ON\s+public\.products\s*\(\s*created_at\s*,\s*id\s*\)\s+"
                r"WHERE\s+is_offer_release\s*=\s*true",
                re.IGNORECASE | re.DOTALL,
            ),
        )
        self.assertRegex(
            sql,
            re.compile(r"NOTIFY\s+pgrst\s*,\s*'reload\s+schema'", re.IGNORECASE),
        )

        # Zero destructive SQL statements
        for pattern in (r"\bDROP\s+TABLE\b", r"\bDROP\s+COLUMN\b", r"\bTRUNCATE\b", r"\bDELETE\s+FROM\b"):
            self.assertNotRegex(sql, re.compile(pattern, re.IGNORECASE))

    def test_frozen_schema_manifest_unchanged(self) -> None:
        self.assertTrue(MANIFEST_PATH.is_file(), f"Missing manifest: {MANIFEST_PATH}")
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        entries = data if isinstance(data, list) else data.get("migrations", data.get("entries"))
        self.assertIsInstance(entries, list)
        self.assertEqual(len(entries), 38)
        raw = json.dumps(data)
        self.assertNotIn("20261223000100", raw)

    def test_proof_sql_is_rollback_only(self) -> None:
        self.assertTrue(PROOF_SQL_PATH.is_file(), f"Missing SQL proof script: {PROOF_SQL_PATH}")
        sql = PROOF_SQL_PATH.read_text(encoding="utf-8")
        self.assertRegex(sql, re.compile(r"^\s*BEGIN\s*;", re.IGNORECASE | re.MULTILINE))
        self.assertRegex(sql, re.compile(r"^\s*ROLLBACK\s*;", re.IGNORECASE | re.MULTILINE))
        self.assertNotRegex(sql, re.compile(r"^\s*COMMIT\s*;", re.IGNORECASE | re.MULTILINE))

    def test_proof_sql_seeds_auth_users_and_allows_selected_rows_on_rerun(self) -> None:
        sql = PROOF_SQL_PATH.read_text(encoding="utf-8")
        auth_guard = re.search(
            r"IF\s+to_regclass\(\s*'auth\.users'\s*\)\s+IS\s+NOT\s+NULL\s+THEN"
            r".*?INSERT\s+INTO\s+auth\.users\b.*?END\s+IF\s*;",
            sql,
            re.IGNORECASE | re.DOTALL,
        )
        self.assertIsNotNone(auth_guard, "Expected guarded auth.users seed before public.user_roles")
        role_insert = re.search(r"INSERT\s+INTO\s+public\.user_roles\b", sql, re.IGNORECASE)
        self.assertIsNotNone(role_insert, "Expected public.user_roles insert in proof SQL")
        self.assertLess(auth_guard.start(), role_insert.start())

        # Step 2 must check zero NULLs instead of forbidding deliberately selected true rows
        step2 = re.search(r"--\s*2\..*?(?=--\s*3\.)", sql, re.DOTALL)
        self.assertIsNotNone(step2, "Expected Step 2 section in proof SQL")
        self.assertRegex(step2.group(0), re.compile(r"is_offer_release\s+IS\s+NULL", re.IGNORECASE))
        self.assertNotRegex(
            step2.group(0),
            re.compile(r"is_offer_release\s+IS\s+DISTINCT\s+FROM\s+false", re.IGNORECASE),
        )


if __name__ == "__main__":
    unittest.main()
