-- Rollback for drizzle/0026_drop_unused_vector_index.sql: the index as 0010 wrote it. Not journaled; run manually with psql, at
-- any time and with any build. It blocks writes to the table while it is built, about 1 ms for each embedding. On a database in
-- use, run it as CREATE INDEX CONCURRENTLY outside a transaction.
CREATE INDEX IF NOT EXISTS "chunk_embeddings_1536_hnsw" ON public.chunk_embeddings_1536
  USING hnsw ("embedding" vector_cosine_ops) WITH (m = 16, ef_construction = 64);
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785456000000;
  END IF;
END $$;
