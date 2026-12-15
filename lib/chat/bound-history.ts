/**
 * Bounds on the chat history the browser sends to /api/chat. The client owns the transcript it posts, so without these
 * one request could push megabytes of text into the model (cost; OWASP LLM10) or add turns with roles it should not
 * have. The newest turns are kept; older ones are dropped rather than the request refused, so long chats keep working.
 */
export const MAX_HISTORY_MESSAGES = 40;
export const MAX_HISTORY_CHARS = 60_000;
export const MAX_USER_MESSAGE_CHARS = 16_000;

type Part = { type?: string; text?: string };
type Message = { role?: string; parts?: unknown[] };

const ALLOWED_ROLES = new Set(["user", "assistant"]);

export function messageText(message: Message): string {
  return ((message.parts ?? []) as Part[])
    .filter((part) => part?.type === "text" && typeof part.text === "string")
    .map((part) => part.text as string)
    .join("");
}

/** Keep only user/assistant turns, then the newest ones that fit both limits. The last message is always kept. */
export function boundHistory<T extends Message>(messages: T[]): T[] {
  const turns = messages.filter((m) => typeof m.role === "string" && ALLOWED_ROLES.has(m.role));
  const kept: T[] = [];
  let chars = 0;
  for (let i = turns.length - 1; i >= 0; i--) {
    const size = messageText(turns[i]).length;
    if (kept.length > 0 && (kept.length >= MAX_HISTORY_MESSAGES || chars + size > MAX_HISTORY_CHARS)) break;
    kept.push(turns[i]);
    chars += size;
  }
  return kept.reverse();
}
