/**
 * Hands the first question of a new chat from /chat to /chat/[id]. It is not put in the URL: questions about private
 * documents would end up in server logs and browser history, and a long one would exceed the URL length limit.
 * Session storage survives a reload before the question is sent. Where the browser blocks storage, memory is enough for
 * the navigation itself.
 */
const key = (chatId: string) => `scribe:first-question:${chatId}`;
const inMemory = new Map<string, string>();

export function saveFirstQuestion(chatId: string, question: string) {
  try {
    window.sessionStorage.setItem(key(chatId), question);
  } catch {
    inMemory.set(chatId, question);
  }
}

/** Returns the question once; a remount or reload afterwards cannot send it again. */
export function takeFirstQuestion(chatId: string): string | null {
  const remembered = inMemory.get(chatId) ?? null;
  inMemory.delete(chatId);
  try {
    const stored = window.sessionStorage.getItem(key(chatId));
    window.sessionStorage.removeItem(key(chatId));
    return stored ?? remembered;
  } catch {
    return remembered;
  }
}
