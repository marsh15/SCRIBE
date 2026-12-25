-- Row-level security that does not mislead the query planner. What a policy allows is unchanged.
--
-- The policies of 0013 and 0017 compare workspace_id with the setting itself. The planner reads the setting while it plans and
-- looks the workspace up in the table statistics. They do not know a new workspace until the next ANALYZE, which only runs after
-- a tenth of the table has changed, and for a value they do not know the planner expects ONE row. It then compares every row of
-- one table with every row of the next. Measured as scribe_app for one new document of 5,000 passages: 1.6 s to update the
-- progress after EACH batch of embeddings (now 0.02 s), 6.6 s for a check before a retry (now 0.02 s).
--
-- Behind a subquery the value is not known while planning, so every workspace is expected to have the average size. The setting
-- is also read once for each statement instead of once for each row. Without a context it is still NULL: no rows, no writes.
--
-- Idempotent. No build depends on it, so it can be applied before or after the 2.0 build. ALTER POLICY takes a short exclusive
-- lock on each table and never leaves a table without its policy.
-- Rollback: drizzle/rollback/0025_policy_row_estimates.down.sql.

DO $$
DECLARE
  ctx constant text := '(SELECT NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid)';
  t text;
  r record;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'files','chats','rag_traces','source_versions','index_generations','active_indexes','document_blocks','chunks',
    'chunk_source_spans','chunk_embeddings_1536','chunk_embeddings_3072','retrieval_traces','retrieval_candidates',
    'evidence_bundles','evidence_items','claim_verifications','workspace_members','source_version_ocr_pages']
  LOOP
    CONTINUE WHEN to_regclass('public.' || t) IS NULL;
    EXECUTE format('ALTER POLICY workspace_isolation ON public.%I USING (workspace_id = %s) WITH CHECK (workspace_id = %s)', t, ctx, ctx);
  END LOOP;

  -- workspaces: the row itself is the workspace
  EXECUTE format('ALTER POLICY workspace_isolation ON public.workspaces USING (id = %s) WITH CHECK (id = %s)', ctx, ctx);

  -- tables without a workspace_id inherit it from their parent row
  FOR r IN SELECT * FROM (VALUES
    ('chat_messages',   'chat_id',  'chats'),
    ('ingestion_jobs',  'file_id',  'files'),
    ('documents',       'file_id',  'files'),
    ('rag_trace_chunks','trace_id', 'rag_traces'),
    ('rag_evaluations', 'trace_id', 'rag_traces')) AS v(child, fk, parent)
  LOOP
    CONTINUE WHEN to_regclass('public.' || r.child) IS NULL;
    EXECUTE format(
      'ALTER POLICY workspace_isolation ON public.%I '
      'USING (EXISTS (SELECT 1 FROM public.%I p WHERE p.id = %I.%I AND p.workspace_id = %s)) '
      'WITH CHECK (EXISTS (SELECT 1 FROM public.%I p WHERE p.id = %I.%I AND p.workspace_id = %s))',
      r.child, r.parent, r.child, r.fk, ctx, r.parent, r.child, r.fk, ctx);
  END LOOP;
END $$;
