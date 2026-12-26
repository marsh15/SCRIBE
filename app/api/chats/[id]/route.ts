import { and, eq, inArray } from "drizzle-orm";
import { NextResponse } from "next/server";
import { internalError } from "@/lib/api-errors";
import { isNotAuthenticatedError } from "@/lib/auth";
import { db } from "@/lib/db-config";
import { chats, retrievalTraces } from "@/lib/db-schema";
import { scoped } from "@/lib/scoped";
import { resolveWorkspace } from "@/lib/workspace";

/**
 * Delete one conversation of the caller, with the questions and quotes that its searches recorded. An id of somebody else
 * answers 404 exactly like an unknown one.
 */
export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { userId, workspaceId } = await resolveWorkspace();
    const { id } = await ctx.params;
    const own = and(eq(chats.id, id), eq(chats.userId, userId), eq(chats.workspaceId, workspaceId));
    const [, , deleted] = await scoped(workspaceId).batch([
      // The lock waits for a search that is being recorded and refuses later ones. Without it, a record written in between
      // would only lose its conversation (the foreign key clears it) and stay for good.
      db.select({ id: chats.id }).from(chats).where(own).for("update"),
      db.delete(retrievalTraces).where(and(
        eq(retrievalTraces.workspaceId, workspaceId),
        inArray(retrievalTraces.chatId, db.select({ id: chats.id }).from(chats).where(own)),
      )),
      db.delete(chats).where(own).returning({ id: chats.id }),
    ]);
    if (deleted.length === 0) return NextResponse.json({ error: "Conversation not found" }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (isNotAuthenticatedError(error)) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    return internalError("chat-delete", error);
  }
}
