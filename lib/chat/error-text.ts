const FALLBACK = "The AI response failed. Please try again.";

/**
 * What to tell the user about a failed chat request. The AI SDK throws the raw response body: a sentence of ours, plain or
 * in JSON, or whatever a proxy or the host answered in our place. Ours stand on one line, end with a full stop and have no
 * address in them, unlike the errors of a library.
 */
export function chatErrorText(error: unknown): string {
  // How fetch reports a broken connection. Each browser words it differently.
  if (error instanceof TypeError) return "The connection to Scribe was lost. Check your network and try again.";
  const body = error instanceof Error ? error.message : "";
  let text: unknown = body;
  try {
    const json = JSON.parse(body) as { message?: unknown; error?: unknown };
    text = json.message ?? json.error;
  } catch {
    // Not JSON, so it is plain text.
  }
  return typeof text === "string" && /^[^<\n]+\.$/.test(text) && !text.includes("://") ? text : FALLBACK;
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
