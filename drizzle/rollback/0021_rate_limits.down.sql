-- Rollback for drizzle/0021_rate_limits.sql. Not journaled; run manually with psql. Deploy a build without
-- lib/rate-limit.ts first: that build needs this table for chat, uploads and compare.
BEGIN;
DROP TABLE IF EXISTS public.rate_limits;
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785024000000;
  END IF;
END $$;
COMMIT;
