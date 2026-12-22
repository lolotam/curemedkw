import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const MIGRATIONS_DIR = join(process.cwd(), "supabase", "migrations");
const ATOMIC_MIGRATION = "20261222000100_atomic_checkout_and_coupon_settlement.sql";

function readAllMigrations(): string {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql"));
  return files
    .sort()
    .map((f) => readFileSync(join(MIGRATIONS_DIR, f), "utf8"))
    .join("\n\n");
}

function readAtomicMigration(): string {
  return readFileSync(join(MIGRATIONS_DIR, ATOMIC_MIGRATION), "utf8");
}

describe("orders RLS policies — two-phase cutover", () => {
  const allSql = readAllMigrations();
  const atomicSql = readAtomicMigration();

  describe("Phase 1 — additive compatibility before lockdown activation", () => {
    it("keeps the historical guest SELECT window policy in earlier migrations", () => {
      const ordersSelectMatch = allSql.match(
        /CREATE\s+POLICY\s+["'][^"']+["']\s+ON\s+public\.orders\s+FOR\s+SELECT[\s\S]*?(?:user_id\s+IS\s+NULL[\s\S]*?interval[\s\S]*?);/gi,
      );
      expect(ordersSelectMatch).not.toBeNull();
      const lastOrdersSelect = ordersSelectMatch![ordersSelectMatch!.length - 1];
      expect(lastOrdersSelect).toMatch(/user_id\s+IS\s+NULL/i);
      expect(lastOrdersSelect).toMatch(/created_at\s*>\s*now\s*\(\s*\)\s*-\s*interval/i);
    });

    it("does not drop legacy policies or revoke increment_coupon_usage outside checkout_activate_legacy_lockdown", () => {
      const lockdownStart = atomicSql.indexOf("CREATE OR REPLACE FUNCTION public.checkout_activate_legacy_lockdown");
      const grantsStart = atomicSql.indexOf("-- 9. Grants");
      expect(lockdownStart).toBeGreaterThan(0);
      expect(grantsStart).toBeGreaterThan(lockdownStart);

      const outsideLockdown = atomicSql.slice(0, lockdownStart) + atomicSql.slice(grantsStart);
      expect(outsideLockdown).not.toMatch(/DROP\s+POLICY/i);
      expect(outsideLockdown).not.toMatch(/REVOKE[\s\S]*increment_coupon_usage/i);
    });

    it("grants create_checkout_order and get_checkout_confirmation to anon/authenticated and lockdown to service_role only", () => {
      expect(atomicSql).toMatch(
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION\s+public\.create_checkout_order\([^)]*\),\s*public\.get_checkout_confirmation\([^)]*\)\s+TO\s+anon,authenticated;/i,
      );
      expect(atomicSql).toMatch(
        /GRANT\s+EXECUTE\s+ON\s+FUNCTION[\s\S]*public\.checkout_activate_legacy_lockdown\(uuid\)\s+TO\s+service_role;/i,
      );
    });
  });

  describe("Phase 2 — public.checkout_activate_legacy_lockdown(uuid)", () => {
    const lockdownStart = atomicSql.indexOf("CREATE OR REPLACE FUNCTION public.checkout_activate_legacy_lockdown");
    const lockdownEnd = atomicSql.indexOf("$fn$;", lockdownStart);
    const lockdownSql = atomicSql.slice(lockdownStart, lockdownEnd);

    it("requires admin verification via private.wa_require_admin", () => {
      expect(lockdownSql).toContain("PERFORM private.wa_require_admin(p_actor_id);");
    });

    it("drops both 10-minute guest SELECT windows on orders and order_items", () => {
      expect(lockdownSql).toMatch(/DROP\s+POLICY\s+"Users can view own or recent guest orders"\s+ON\s+public\.orders/i);
      expect(lockdownSql).toMatch(/DROP\s+POLICY\s+"Users can view own or recent guest order items"\s+ON\s+public\.order_items/i);
    });

    it("replaces direct storefront INSERT policies with admin-only policies", () => {
      expect(lockdownSql).toMatch(/DROP\s+POLICY\s+"Create orders while ordering is open"\s+ON\s+public\.orders/i);
      expect(lockdownSql).toMatch(/CREATE\s+POLICY\s+"Admins can create orders"\s+ON\s+public\.orders\s+FOR\s+INSERT\s+TO\s+authenticated/i);
      expect(lockdownSql).toMatch(/DROP\s+POLICY\s+"Insert order items for own\/recent orders"\s+ON\s+public\.order_items/i);
      expect(lockdownSql).toMatch(/CREATE\s+POLICY\s+"Admins can create order items"\s+ON\s+public\.order_items\s+FOR\s+INSERT\s+TO\s+authenticated/i);
    });

    it("revokes public.increment_coupon_usage from PUBLIC, anon, authenticated, and service_role", () => {
      expect(lockdownSql).toMatch(
        /REVOKE\s+ALL\s+ON\s+FUNCTION\s+public\.increment_coupon_usage\(text\)\s+FROM\s+PUBLIC,anon,authenticated,service_role;/i,
      );
    });
  });
});
