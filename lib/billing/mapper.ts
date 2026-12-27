import type { PlanCode } from "@/lib/billing/plans";
import { env } from "@/lib/env";

/** The plan that a Razorpay subscription plan stands for. Unknown ids are "free": they never unlock anything. */
export function planFromProviderId(providerPlanId: string | null | undefined): PlanCode {
  if (!providerPlanId) return "free";
  if (providerPlanId === env.RAZORPAY_PLAN_PRO_INR) return "pro";
  if (providerPlanId === env.RAZORPAY_PLAN_TEAM_INR) return "team";
  return "free";
}
