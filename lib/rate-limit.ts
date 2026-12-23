import { sql } from "drizzle-orm";
import { db } from "@/lib/db-config";
import { rateLimits } from "@/lib/db-schema";

const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Requests one user may make per window. Every window of an action must have room. */
export const RATE_LIMITS = {
  chat: [[MINUTE, 15], [DAY, 300]],
  compare: [[MINUTE, 10], [DAY, 100]],
  upload: [[HOUR, 100]],
  process: [[MINUTE, 60]],
} as const satisfies Record<string, ReadonlyArray<readonly [windowSeconds: number, max: number]>>;

export type RateLimitedAction = keyof typeof RATE_LIMITS;

/**
 * Count this request and return how many seconds to wait, or null when it is allowed. Counting and reading are one
 * statement, so parallel requests cannot all see room for one more. Windows are fixed, which allows a short burst across
 * a boundary; that is fine for limiting cost. A database error propagates: these endpoints cannot work without it.
 */
export async function takeRateLimit(userId: string, action: RateLimitedAction): Promise<number | null> {
  const limits = RATE_LIMITS[action];
  const rows = await db
    .insert(rateLimits)
    .values(
      limits.map(([seconds]) => ({
        userId,
        action,
        windowSeconds: seconds,
        windowStart: sql`to_timestamp(floor(extract(epoch from now()) / ${seconds}::int) * ${seconds}::int)`,
        count: 1,
      })),
    )
    .onConflictDoUpdate({
      target: [rateLimits.userId, rateLimits.action, rateLimits.windowSeconds],
      set: {
        count: sql`case when ${rateLimits.windowStart} = excluded.window_start then ${rateLimits.count} + 1 else 1 end`,
        windowStart: sql`excluded.window_start`,
      },
    })
    .returning({
      seconds: rateLimits.windowSeconds,
      count: rateLimits.count,
      wait: sql<number>`ceil(extract(epoch from ${rateLimits.windowStart}) + ${rateLimits.windowSeconds} - extract(epoch from now()))::int`,
    });
  const waits = rows
    .filter((row) => limits.some(([seconds, max]) => seconds === row.seconds && row.count > max))
    .map((row) => Math.max(1, Number(row.wait)));
  return waits.length ? Math.max(...waits) : null;
}

export function rateLimitMessage(waitSeconds: number): string {
  const [amount, unit] = waitSeconds < 2 * MINUTE ? [waitSeconds, "second"] : waitSeconds < 2 * HOUR ? [Math.ceil(waitSeconds / MINUTE), "minute"] : [Math.ceil(waitSeconds / HOUR), "hour"];
  return `Too many requests. Try again in ${amount} ${unit}${amount === 1 ? "" : "s"}.`;
}
