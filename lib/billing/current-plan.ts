import { and, eq, gt, isNull, or } from "drizzle-orm";
import { db } from "@/lib/db-config";
import { subscriptions } from "@/lib/db-schema";
import type { PlanCode } from "@/lib/billing/plans";
import { flags } from "@/lib/flags";

/** A renewal is recorded by a webhook that can arrive late, so a plan stays usable this long after its period ends. */
export const PLAN_GRACE_MS = 3 * 24 * 60 * 60 * 1000;

/**
 * Active and paid for. A one-time payment covers one period and sends no later event, so its row stays
 * `active` for good: the end date, not the status, is what ends it.
 */
export const paidPeriodIsOpen = (now = new Date()) =>
  and(
    eq(subscriptions.status, "active"),
    or(isNull(subscriptions.currentPeriodEnd), gt(subscriptions.currentPeriodEnd, new Date(now.getTime() - PLAN_GRACE_MS))),
  );

export async function getCurrentPlanCode(userId: string, now = new Date()): Promise<PlanCode> {
  if (!flags.billingEnabled) return "free";
  try {
    const active = await db.query.subscriptions.findFirst({
      where: and(eq(subscriptions.userId, userId), paidPeriodIsOpen(now)),
      orderBy: (table, { desc }) => [desc(table.updatedAt)],
    });
    if (active?.planCode === "pro" || active?.planCode === "team") return active.planCode;
  } catch (error) {
    console.error("Failed to resolve current plan code:", error);
  }
  return "free";
}
