import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db-config";
import { chatMessages, claimVerifications } from "@/lib/db-schema";
import { MAX_HISTORY_MESSAGES } from "@/lib/chat/bound-history";
import type { StoredPart } from "@/lib/chat/finished-answer";
import { scoped } from "@/lib/scoped";

type TextPart = { type: "text"; text: string };
export type HistoryMessage = { id: string; role: "user" | "assistant"; parts: TextPart[] };

const textParts = (parts: unknown, content: string): TextPart[] => {
  const kept = (Array.isArray(parts) ? parts : []).filter(
    (p): p is TextPart => p?.type === "text" && typeof p.text === "string",
  );
  return kept.length ? kept.map(({ text }) => ({ type: "text", text })) : [{ type: "text", text: content }];
};

/**
 * Save the user's message and return the conversation the model should see, ending with that message. The history comes
 * from the database, so a client cannot put words in the assistant's mouth. Saving before the stream starts also means
 * a provider failure never loses the question.
 *
 * A retry sends the same message id again: the stored message is reused and anything after it is left out. Returns null
 * when the id already belongs to a message outside this chat.
 */
export async function saveUserTurn(input: {
  workspaceId: string;
  chatId: string;
  messageId: string;
  text: string;
}): Promise<HistoryMessage[] | null> {
  const { workspaceId, chatId, messageId, text } = input;
  const [, rows] = await scoped(workspaceId).batch([
    db
      .insert(chatMessages)
      .values({ id: messageId, chatId, role: "user", content: text, parts: [{ type: "text", text }] as never })
      .onConflictDoNothing({ target: chatMessages.id }),
    db
      .select({ id: chatMessages.id, role: chatMessages.role, content: chatMessages.content, parts: chatMessages.parts })
      .from(chatMessages)
      .where(eq(chatMessages.chatId, chatId))
      .orderBy(desc(chatMessages.createdAt))
      .limit(MAX_HISTORY_MESSAGES),
  ]);
  const at = rows.findIndex((row) => row.id === messageId && row.role === "user");
  if (at === -1) return null;
  return rows
    .slice(at)
    .reverse()
    .filter((row) => row.role === "user" || row.role === "assistant")
    .map((row) => ({ id: row.id, role: row.role as "user" | "assistant", parts: textParts(row.parts, row.content) }))
    // Older builds stored an empty answer when the provider failed after a search. The model API rejects an empty message.
    .filter((message) => message.parts.some((part) => part.text.trim()));
}

/**
 * Save the answer to a question and return its message id. The id comes from the question, so a retry after a lost
 * connection replaces the first answer instead of adding a second one.
 */
export async function saveAnswer(input: {
  workspaceId: string;
  chatId: string;
  userMessageId: string;
  content: string;
  parts: StoredPart[];
}): Promise<string> {
  const { workspaceId, chatId } = input;
  const id = `${input.userMessageId}:answer`;
  const message = { content: input.content, parts: input.parts as never };
  await scoped(workspaceId).batch([
    db
      .insert(chatMessages)
      .values({ id, chatId, role: "assistant", ...message })
      .onConflictDoUpdate({
        target: chatMessages.id,
        set: message,
        // Message ids come from the client: never write to a row of another chat.
        setWhere: and(eq(chatMessages.chatId, chatId), eq(chatMessages.role, "assistant")),
      }),
    // Verdicts on a replaced answer must not be shown for the new one. The message is locked by now, so a check of the old
    // answer has either stored its verdicts already or finds the new answer and stores none.
    db.delete(claimVerifications).where(and(eq(claimVerifications.workspaceId, workspaceId), eq(claimVerifications.messageId, id))),
  ]);
  return id;
}
