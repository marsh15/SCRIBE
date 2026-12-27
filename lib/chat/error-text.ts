const FALLBACK = "The AI response failed. Please try again.";

/** What to tell the user about a failed chat request. The AI SDK throws the raw response body, which may be JSON. */
export function chatErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!text.trim()) return FALLBACK;
  if (!text.trimStart().startsWith("{")) return text;
  try {
    const body = JSON.parse(text) as { message?: unknown; error?: unknown };
    if (typeof body.message === "string") return body.message;
    if (typeof body.error === "string") return body.error;
  } catch {
    // Not JSON after all.
  }
  return FALLBACK;
}
