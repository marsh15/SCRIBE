-- Drop the approximate search (HNSW) index of chunk_embeddings_1536. No query uses it, and every embedding pays for it.
--
-- Below 20,000 passages in a workspace the search is exact, in a form that no index can serve (retrieval/dense.py). Above that
-- the planner could choose the index and never did: 0 of 15 cases in docs/scribe2/benchmarks/performance.md. It reads the
-- passages of the workspace by primary key, and does the same without this index.
--
-- Measured on the local stack: 1 MB of text (927 passages) took 78 s to index with it and takes 22 s without. One insert took 26
-- to 139 ms and takes 0.2 ms. The index also doubled the size of the table.
--
-- Idempotent. No build depends on it, so it can be applied before or after the 2.0 build. When to bring it back: ADR-0013.
-- Rollback: drizzle/rollback/0026_drop_unused_vector_index.down.sql.

DROP INDEX IF EXISTS public.chunk_embeddings_1536_hnsw;
