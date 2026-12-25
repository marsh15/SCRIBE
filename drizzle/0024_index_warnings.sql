-- What could not be read from a file (DESIGN D21: a source over a limit is flagged, not failed).
--
-- The parser always reported it, for example "CSV_ROWS_TRUNCATED:2000", but the step engine dropped it: 2,000 rows were not
-- searchable and nobody was told. The note belongs to the index that was built from the file, so it lives on the generation.
-- Values are codes with an optional detail after a colon; lib/ingestion/reading-warnings.ts has the words for them.
--
-- Idempotent. Adding a column with a constant default does not rewrite the table. The build that comes with this migration
-- reads and writes the column, so apply it before that build; older builds ignore it.
-- Rollback: drizzle/rollback/0024_index_warnings.down.sql, after the older build is live.
ALTER TABLE "index_generations" ADD COLUMN IF NOT EXISTS "warnings" text[] DEFAULT '{}'::text[] NOT NULL;
