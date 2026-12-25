import { cache } from "react";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db-config";
import { chats } from "@/lib/db-schema";
import { scoped } from "@/lib/scoped";
import { resolveWorkspace } from "@/lib/workspace";

/** The title of one of the caller's own chats, or null when there is no such chat for them. Read once per request. */
export const getChatTitle = cache(async (chatId: string): Promise<string | null> => {
  const { userId, workspaceId } = await resolveWorkspace();
  const [chat] = await scoped(workspaceId).batch([
    db.query.chats.findFirst({
      where: and(eq(chats.id, chatId), eq(chats.userId, userId), eq(chats.workspaceId, workspaceId)),
      columns: { title: true },
    }),
  ]);
  return chat ? chat.title || "Untitled question" : null;
});
