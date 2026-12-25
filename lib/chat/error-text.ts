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

/**
 * What to tell the reader when the model provider fails in the middle of a turn. The question is already stored by then.
 * Provider messages can name keys, projects and internal URLs, so they go to the server log only.
 */
export function providerErrorText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  if (/quota|rate.?limit|resource.?exhausted|\b429\b/i.test(text)) {
    return "The AI model's rate limit was reached. Your question is saved; try again in a few minutes.";
  }
  if (/api[_\s-]?key|unauthorized|authentication|permission.?denied|\b40[13]\b/i.test(text)) {
    return "The AI model refused this site's credentials. Your question is saved; the site owner needs to check the model key.";
  }
  if (/model.*not.*(found|supported)|not found.*model|\b404\b/i.test(text)) {
    return "The AI model this site uses is not available. Your question is saved; the site owner needs to choose another model.";
  }
  return "The AI model failed before it finished the answer. Your question is saved; please try again.";
}
