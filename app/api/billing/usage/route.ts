import { NextResponse } from "next/server";
import { getUserId, isNotAuthenticatedError } from "@/lib/auth";
import { getUsageSummary } from "@/lib/billing/usage";
import { PLAN_CATALOG } from "@/lib/billing/plans";
import { isBillingPortalAvailable } from "@/lib/billing/portal";
import { flags } from "@/lib/flags";

export async function GET() {
  try {
    const userId = await getUserId();
    const summary = await getUsageSummary(userId);

    return NextResponse.json({
      ok: true,
      ...summary,
      plan: PLAN_CATALOG[summary.planCode],
      billingEnabled: flags.billingEnabled,
      billingPortalAvailable: isBillingPortalAvailable(),
    });
  } catch (error) {
    if (isNotAuthenticatedError(error)) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    console.error("Usage fetch error:", error);
    return NextResponse.json({ error: "Failed to fetch usage" }, { status: 500 });
  }
}
