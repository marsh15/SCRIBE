import { nanoid } from "nanoid";
import { db } from "@/lib/db-config";
import { chats } from "@/lib/db-schema";
import { scoped } from "@/lib/scoped";

/** Open an empty conversation. The user and workspace come from the session, never from the request. */
export async function insertChat(owner: { userId: string; workspaceId: string }, title: string) {
  const [[chat]] = await scoped(owner.workspaceId).batch([
    db.insert(chats).values({ id: nanoid(), title, userId: owner.userId, workspaceId: owner.workspaceId }).returning(),
  ]);
  return chat;
}
