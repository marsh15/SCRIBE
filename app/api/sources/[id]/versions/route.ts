import { NextResponse } from "next/server";
import { getUserId, isNotAuthenticatedError } from "@/lib/auth";
import { appOrigin } from "@/lib/app-origin";
import { rateLimitMessage, takeRateLimit } from "@/lib/rate-limit";
import { env } from "@/lib/env";
import { SourceIntakeError, UPLOADS_UNAVAILABLE } from "@/lib/ingestion/source-intake-policy";
import { reserveSourceVersion } from "@/lib/ingestion/source-versions";

/** Reserve the next version of a Source ("Upload new version"). The old version stays searchable meanwhile. */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const userId = await getUserId();
    const sourceId = Number((await ctx.params).id);
    if (env.INGEST_ENGINE !== "python") {
      return NextResponse.json(
        { error: "New versions are not available here yet. Add the file as a new source instead.", code: "engine_unsupported" },
        { status: 409 }
      );
    }
    const wait = await takeRateLimit(userId, "upload");
    if (wait !== null) {
      return NextResponse.json(
        { error: rateLimitMessage(wait), code: "rate_limited" },
        { status: 429, headers: { "retry-after": String(wait) } }
      );
    }
    const metadata = await req.json();
    const callbackUrl = new URL("/api/sources/upload-complete", appOrigin(req)).toString();
    const reservation = await reserveSourceVersion({ userId, sourceId, metadata, callbackUrl });
    return NextResponse.json({ ok: true, ...reservation });
  } catch (error) {
    if (isNotAuthenticatedError(error)) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    if (error instanceof SourceIntakeError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    console.error("[SourceVersion] reservation failed", error);
    return NextResponse.json({ error: UPLOADS_UNAVAILABLE }, { status: 503 });
  }
}
