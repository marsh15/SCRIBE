import { NextResponse } from "next/server";
import { getUserId, isNotAuthenticatedError } from "@/lib/auth";
import { appOrigin } from "@/lib/app-origin";
import { rateLimitMessage, takeRateLimit } from "@/lib/rate-limit";
import { reserveSourceUpload, SourceIntakeError } from "@/lib/ingestion/source-intake";
import { UPLOADS_UNAVAILABLE } from "@/lib/ingestion/source-intake-policy";

export async function POST(req: Request) {
  try {
    const userId = await getUserId();
    const wait = await takeRateLimit(userId, "upload");
    if (wait !== null) {
      return NextResponse.json(
        { error: rateLimitMessage(wait), code: "rate_limited" },
        { status: 429, headers: { "retry-after": String(wait) } }
      );
    }
    const metadata = await req.json();
    const callbackUrl = new URL("/api/sources/upload-complete", appOrigin(req)).toString();
    const reservation = await reserveSourceUpload({
      userId,
      metadata,
      callbackUrl,
    });
    return NextResponse.json({ ok: true, ...reservation });
  } catch (error) {
    if (isNotAuthenticatedError(error)) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    if (error instanceof SourceIntakeError) {
      return NextResponse.json(
        { error: error.message, code: error.code },
        { status: error.status }
      );
    }
    // Missing storage settings or a database without the latest migration end up here too: the log says which.
    console.error("[SourceIntake] reservation failed", error);
    return NextResponse.json({ error: UPLOADS_UNAVAILABLE }, { status: 503 });
  }
}
