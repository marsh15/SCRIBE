-- Rollback for drizzle/0025_policy_row_estimates.sql: the policies as 0013 and 0017 wrote them. Not journaled; run manually with
-- psql, at any time and with any build. Access rules are the same before and after.
BEGIN;
DO $$
DECLARE
  ctx constant text := 'NULLIF(current_setting(''app.workspace_id'', true), '''')::uuid';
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
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785369600000;
  END IF;
END $$;
COMMIT;
