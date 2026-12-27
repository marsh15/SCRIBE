-- Per-user request limits for the endpoints that spend money (lib/rate-limit.ts). One row per user, action and window; the
-- row is reused when a new window starts, so the table stays small and needs no cleanup. Not workspace data: no RLS.
-- Additive and idempotent: 1.0 and older 2.0 builds never read it.
CREATE TABLE IF NOT EXISTS "rate_limits" (
  "user_id" text NOT NULL,
  "action" text NOT NULL,
  "window_seconds" integer NOT NULL,
  "window_start" timestamp with time zone NOT NULL,
  "count" integer NOT NULL,
  CONSTRAINT "rate_limits_user_id_action_window_seconds_pk" PRIMARY KEY ("user_id", "action", "window_seconds")
);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.rate_limits TO scribe_app;
