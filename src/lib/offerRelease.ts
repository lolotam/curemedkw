import { BRANDS } from "./brands";

/**
 * Shared strict helpers for the "Releases & Sales" collection
 * (002-releases-and-sales). Imported by both `src/lib/db.ts` (client reads)
 * and `server/catalog.ts` (SSR reads), so this module must stay free of any
 * runtime `db.ts` dependency — `db.ts` is only imported as types here.
 */

export type MissingColumnOptions = {
  /**
   * Server reads know the target table from the request URL. Enabling this
   * additionally requires an HTTP 400 response with a message that names the
   * `products` read, so a missing column on another table can never be
   * downgraded to an empty collection.
   */
  requireTableProducts?: boolean;
};

// 42703 accepts only a bare column error or a `products`-qualified one; any
// other table qualification (e.g. `orders.is_offer_release`) never matches.
const MISSING_COLUMN_PATTERNS = [
  /column (?:["']?products["']?\.)?["']?is_offer_release["']? does not exist/i,
  /could not find the ['"]is_offer_release['"] column of ['"]products['"]/i,
] as const;

/**
 * True ONLY for a confirmed missing `is_offer_release` column on `products`
 * (Postgres `42703` or PostgREST schema-cache `PGRST204`). Permissions
 * (`42501`/`403`), unrelated columns, other tables, timeouts, `5xx` outages
 * and malformed payloads never match.
 */
export function isMissingOfferReleaseColumnError(
  err: unknown,
  options?: MissingColumnOptions,
): boolean {
  if (!err || typeof err !== "object") return false;
  const candidate = err as { code?: unknown; message?: unknown; status?: unknown };
  if (candidate.code !== "42703" && candidate.code !== "PGRST204") return false;
  if (typeof candidate.message !== "string") return false;
  if (!MISSING_COLUMN_PATTERNS.some((pattern) => pattern.test(candidate.message as string))) {
    return false;
  }
  if (options?.requireTableProducts) {
    if (candidate.status !== 400) return false;
    // 42703 messages are already table-scoped by the patterns above (bare or
    // `products`-qualified only). PGRST204 still names the table explicitly,
    // so require it.
    if (candidate.code === "PGRST204" && !/\bproducts\b/i.test(candidate.message)) {
      return false;
    }
  }
  return true;
}

/** URL path segment safety: no separators, traversal or emptiness. */
export function isSafePathSegment(value: string): boolean {
  return !!value && !/[/?#\\]/.test(value) && value !== "." && value !== "..";
}

/**
 * Public catalog validity shared by the client collection query and the SSR
 * projection: a known registered brand, a non-blank name and a safe URL
 * segment (slug when present, otherwise the id).
 */
export function isValidPublicCatalogProduct(product: {
  id: string;
  slug?: string | null;
  brand: string;
  name?: string | null;
}): boolean {
  return Object.prototype.hasOwnProperty.call(BRANDS, product.brand) &&
    !!product.name?.trim() &&
    isSafePathSegment(product.slug?.trim() || product.id);
}
