import { and, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { internalError } from "@/lib/api-errors";
import { isNotAuthenticatedError } from "@/lib/auth";
import { db } from "@/lib/db-config";
import { chats } from "@/lib/db-schema";
import { scoped } from "@/lib/scoped";
import { resolveWorkspace } from "@/lib/workspace";

/** Delete one conversation of the caller. An id of somebody else answers 404 exactly like an unknown one. */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { userId, workspaceId } = await resolveWorkspace();
    const { id } = await ctx.params;
    const [deleted] = await scoped(workspaceId).batch([
      db
        .delete(chats)
        .where(and(eq(chats.id, id), eq(chats.userId, userId), eq(chats.workspaceId, workspaceId)))
        .returning({ id: chats.id }),
    ]);
    if (deleted.length === 0) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (isNotAuthenticatedError(error)) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    return internalError("chat-delete", error);
  }
}
