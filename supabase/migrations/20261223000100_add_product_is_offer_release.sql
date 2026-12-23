-- 002-releases-and-sales: manual "Releases & Sales" collection membership flag.
-- Permanent, non-destructive DDL. No RLS or grant changes; existing privileges
-- on public.products keep applying to the new column.

SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '30s';

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_offer_release boolean NOT NULL DEFAULT false;

-- Serves membership filtering and the deterministic created_at.asc, id.asc read order.
CREATE INDEX IF NOT EXISTS idx_products_is_offer_release
  ON public.products (created_at, id)
  WHERE is_offer_release = true;

NOTIFY pgrst, 'reload schema';
