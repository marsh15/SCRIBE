-- Indexes for two reads that every chat turn makes: the conversation's messages (lib/chat/save-turn.ts) and, with billing
-- on, the user's usage this month (lib/billing/usage.ts). Without them both scan the whole table, for all users.
-- Additive and idempotent: no build depends on them.
CREATE INDEX IF NOT EXISTS "chat_messages_chat_id_created_at_index" ON "chat_messages" USING btree ("chat_id", "created_at");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "usage_events_user_id_occurred_at_index" ON "usage_events" USING btree ("user_id", "occurred_at");
