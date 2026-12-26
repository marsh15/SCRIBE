-- Rollback for drizzle/0024_index_warnings.sql. Not journaled; run manually with psql, only after a build that does not use
-- the column is live. The notes are lost; indexing a source again writes them again.
BEGIN;
ALTER TABLE "index_generations" DROP COLUMN IF EXISTS "warnings";
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785283200000;
  END IF;
END $$;
COMMIT;
