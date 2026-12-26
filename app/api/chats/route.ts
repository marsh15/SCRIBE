import { NextResponse } from "next/server";
import { z } from "zod";
import { internalError } from "@/lib/api-errors";
import { isNotAuthenticatedError } from "@/lib/auth";
import { insertChat } from "@/lib/chat/create-chat";
import { resolveWorkspace } from "@/lib/workspace";

const bodySchema = z.object({ title: z.string().trim().min(1).max(200) });

/** Open a conversation. The page does this with a server action, which a script (scripts/smoke.ts) cannot call. */
export async function POST(req: Request) {
  try {
    const owner = await resolveWorkspace();
    const body = bodySchema.safeParse(await req.json().catch(() => null));
    if (!body.success) return NextResponse.json({ error: "A title of up to 200 characters is required." }, { status: 400 });
    const { id, title } = await insertChat(owner, body.data.title);
    return NextResponse.json({ id, title }, { status: 201 });
  } catch (error) {
    if (isNotAuthenticatedError(error)) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    return internalError("chat-create", error);
  }
}
