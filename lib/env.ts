import { z } from "zod";

// .env.example ships blank values, so an empty string means "not set".
const optionalText = z.string().trim().transform((value) => value || undefined).optional();
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEON_DATABASE_URL: optionalText,
  GOOGLE_GENERATIVE_AI_API_KEY: optionalText,
  BLOB_READ_WRITE_TOKEN: optionalText,
  CRON_SECRET: optionalText,
  INTERNAL_SERVICE_SECRET: optionalText,
  VERCEL_AUTOMATION_BYPASS_SECRET: optionalText,
  INTELLIGENCE_BASE_URL: optionalText,
  VERCEL_URL: optionalText,
  // Scribe 2.0 (T12): "python" sends Source intake to the Python indexer; "legacy" keeps the TS pipeline.
  INGEST_ENGINE: z.enum(["python", "legacy"]).default("legacy"),
  // Scribe 2.0 (T16): "python" serves chat search from POST /api/py/retrieve; "legacy" keeps the TS search.
  RETRIEVAL_ENGINE: z.enum(["python", "legacy"]).default("legacy"),
  GOOGLE_CHAT_MODEL: optionalText,
  ENABLE_SUPERMEMORY: optionalText,
  RAZORPAY_KEY_ID: optionalText,
  RAZORPAY_KEY_SECRET: optionalText,
  RAZORPAY_WEBHOOK_SECRET: optionalText,
  RAZORPAY_PLAN_PRO_INR: optionalText,
  RAZORPAY_PLAN_TEAM_INR: optionalText,
  RAZORPAY_MANAGE_BILLING_URL: optionalText,
}).superRefine((value, ctx) => {
  // Each engine writes an index only its own search reads: legacy ingestion fills `documents`, Python ingestion fills the
  // structural-v1 generation. A mixed pair accepts uploads, marks them ready and never finds them in chat.
  if (value.INGEST_ENGINE !== value.RETRIEVAL_ENGINE) {
    ctx.addIssue({
      code: "custom",
      path: ["RETRIEVAL_ENGINE"],
      message: `INGEST_ENGINE=${value.INGEST_ENGINE} and RETRIEVAL_ENGINE=${value.RETRIEVAL_ENGINE} must match; switch both together`,
    });
  }
  if (value.INGEST_ENGINE === "python" && !value.INTERNAL_SERVICE_SECRET) {
    ctx.addIssue({
      code: "custom",
      path: ["INTERNAL_SERVICE_SECRET"],
      message: "INTERNAL_SERVICE_SECRET is required when the engines are python",
    });
  }
});

export function parseEnv(source: Record<string, string | undefined>) {
  return schema.parse(source);
}

export const env = parseEnv(process.env);

export function requireEnv<K extends keyof typeof env>(key: K): NonNullable<(typeof env)[K]> {
  const value = env[key];
  if (!value) throw new Error(`Missing required server configuration: ${key}`);
  return value as NonNullable<(typeof env)[K]>;
}
