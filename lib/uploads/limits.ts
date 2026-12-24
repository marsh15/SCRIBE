import { getCurrentPlanCode } from "@/lib/billing/current-plan";
import { PLAN_CATALOG } from "@/lib/billing/plans";

export const ABSOLUTE_MAX_FILE_SIZE_MB = 100;

export async function getUserMaxUploadBytes(userId: string) {
  const planCode = await getCurrentPlanCode(userId);
  const byPlan = PLAN_CATALOG[planCode].limits.maxFileSizeMb;
  const capped = Math.min(byPlan, ABSOLUTE_MAX_FILE_SIZE_MB);
  return {
    planCode,
    maxBytes: capped * 1024 * 1024,
    maxMb: capped,
  };
}
