-- Rollback for drizzle/0022_chat_and_usage_indexes.sql. Not journaled; run manually with psql. Safe under any build.
BEGIN;
DROP INDEX IF EXISTS public.chat_messages_chat_id_created_at_index;
DROP INDEX IF EXISTS public.usage_events_user_id_occurred_at_index;
DO $$
BEGIN
  IF to_regclass('drizzle.__drizzle_migrations') IS NOT NULL THEN
    DELETE FROM drizzle.__drizzle_migrations WHERE created_at = 1785110400000;
  END IF;
END $$;
COMMIT;
