import { NextResponse } from "next/server";
import { failAbandonedIntake, recoverTimedOutJobs, runQueuedSourceIntake } from "@/lib/ingestion/source-intake";
import { pythonEngineConfigured } from "@/lib/ingestion/source-delete";
import { hasCronSecret } from "@/lib/cron-auth";
import { internalError } from "@/lib/api-errors";

export const maxDuration = 300;

async function run(req: Request) {
  try {
    if (!hasCronSecret(req)) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    if (pythonEngineConfigured()) {
      // Leased steps and the sweep own the queue. The legacy worker would requeue, and index twice, a job that is running.
      const abandoned = await failAbandonedIntake();
      return NextResponse.json({ ok: true, claimed: 0, ...abandoned, recovered: await recoverTimedOutJobs() });
    }

    const url = new URL(req.url);
    const limit = Number(url.searchParams.get("limit") ?? 1);

    const result = await runQueuedSourceIntake(Math.max(1, Math.min(limit, 5)));
    return NextResponse.json({ ok: true, ...result });
  } catch (error) {
    return internalError("ingestion-worker", error);
  }
}

export const GET = run;
export const POST = run;
