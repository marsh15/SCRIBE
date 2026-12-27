const underWay = new Set<Promise<boolean>>();

/** Long enough for a database that has to wake up first. Lists wait for deletions, so a server that hangs needs a limit. */
const LIMIT_MS = 20_000;

/**
 * Deletes what `url` names. True once the server has confirmed it.
 *
 * Not a server action: the browser sends those one after the other, so a deletion would wait behind a list that is loading,
 * and would be lost if the page were left meanwhile. With `keepalive` this request finishes even when the page is gone.
 *
 * Any other answer is a refusal. A 404 too: whether the thing is really gone shows in the list that is loaded next.
 */
export function deleteRequest(url: string): Promise<boolean> {
  const request = fetch(url, { method: "DELETE", keepalive: true, signal: AbortSignal.timeout(LIMIT_MS) }).then(
    (response) => response.ok,
    () => false,
  );
  underWay.add(request);
  return request.finally(() => underWay.delete(request));
}

/** Wait for this before loading a list: during a deletion the server may still return what is about to go. */
export const deletionsDone = () => Promise.all(underWay);
