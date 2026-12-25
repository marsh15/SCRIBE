-- Rollback for drizzle/0024_index_warnings.sql. Not journaled; run manually with psql, only after a build that does not use
-- the column is live. The notes are lost; indexing a source again writes them again.
ALTER TABLE "index_generations" DROP COLUMN IF EXISTS "warnings";
