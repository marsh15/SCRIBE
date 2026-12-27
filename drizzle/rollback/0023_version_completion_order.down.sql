-- Rollback for drizzle/0023_version_completion_order.sql: the function as 0015 defined it. Not journaled; run manually with
-- psql. Safe under any build.
BEGIN;
CREATE OR REPLACE FUNCTION public.scribe_complete_source_version(
  p_workspace uuid, p_version uuid, p_url text, p_sha256 text, p_size bigint)
RETURNS TABLE(outcome text, out_version_number integer, out_source_id integer, out_duplicate_of uuid)
LANGUAGE plpgsql SET search_path = pg_catalog, public
AS $$
DECLARE
  v_source integer;
  v_num integer;
  v_state text;
  v_dup uuid;
  f record;
  dup uuid;
BEGIN
  PERFORM set_config('app.workspace_id', p_workspace::text, true);
  SELECT x.source_id, x.version_number INTO v_source, v_num
    FROM public.source_versions x WHERE x.id = p_version AND x.workspace_id = p_workspace;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, NULL::integer, NULL::integer, NULL::uuid;
    RETURN;
  END IF;
  SELECT x.active_version_id, x.desired_version_id, x.deleted_at INTO f
    FROM public.files x WHERE x.id = v_source AND x.workspace_id = p_workspace FOR UPDATE;
  SELECT x.upload_state, x.duplicate_of INTO v_state, v_dup  -- re-read under the Source lock
    FROM public.source_versions x WHERE x.id = p_version FOR UPDATE;
  IF v_state <> 'uploading' THEN
    RETURN QUERY SELECT 'replayed'::text, v_num, v_source, v_dup;
    RETURN;
  END IF;
  IF f.deleted_at IS NOT NULL THEN
    UPDATE public.source_versions SET upload_state = 'failed' WHERE id = p_version;
    RETURN QUERY SELECT 'source_deleted'::text, v_num, v_source, NULL::uuid;
    RETURN;
  END IF;

  SELECT a.id INTO dup
    FROM public.source_versions a
   WHERE a.source_id = v_source AND a.workspace_id = p_workspace AND a.id <> p_version
     AND a.sha256 = p_sha256 AND a.upload_state = 'stored' AND a.duplicate_of IS NULL
     AND (a.id = f.active_version_id
          OR (a.id = f.desired_version_id AND EXISTS (
                SELECT 1 FROM public.ingestion_jobs j
                 WHERE j.source_version_id = a.id AND j.status IN ('queued', 'processing', 'retrying'))))
   ORDER BY (a.id = f.active_version_id) DESC
   LIMIT 1;

  UPDATE public.source_versions
     SET storage_key = p_url, sha256 = p_sha256, size_bytes = p_size, upload_state = 'stored', duplicate_of = dup
   WHERE id = p_version;

  IF dup IS NOT NULL THEN
    IF dup = f.active_version_id AND f.desired_version_id IS DISTINCT FROM dup THEN
      UPDATE public.files SET desired_version_id = dup, updated_at = now()
       WHERE id = v_source AND workspace_id = p_workspace;
    END IF;
    RETURN QUERY SELECT 'duplicate'::text, v_num, v_source, dup;
    RETURN;
  END IF;

  UPDATE public.files SET desired_version_id = p_version, updated_at = now()
   WHERE id = v_source AND workspace_id = p_workspace;
  INSERT INTO public.ingestion_jobs(file_id, source_version_id, status, attempts, created_at, updated_at)
  VALUES (v_source, p_version, 'queued', 0, now(), now())
  ON CONFLICT DO NOTHING;
  RETURN QUERY SELECT 'queued'::text, v_num, v_source, NULL::uuid;
END $$;
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785196800000;
  END IF;
END $$;
COMMIT;
