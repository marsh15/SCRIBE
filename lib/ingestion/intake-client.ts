/** Browser side of the indexing queue: asking for a source to be indexed, and saying honestly what came of it. */

export type IntakeCounts = {
  claimed?: number;
  ready?: number;
  retrying?: number;
  failed?: number;
  ticked?: boolean;
};

export type IntakeOutcome = "ready" | "processing" | "retrying" | "failed" | "queued";

/**
 * Reads a process-now response honestly. Failures and retries are checked before "claimed": a claimed job that
 * errored is counted under `failed` or `retrying`, and must not be reported as "indexing started".
 */
export function describeIntake(counts: IntakeCounts): { status: IntakeOutcome; message: string } {
  if ((counts.ready ?? 0) > 0) return { status: "ready", message: "Source indexed and ready to cite." };
  if ((counts.failed ?? 0) > 0) {
    return { status: "failed", message: "Indexing failed. Open the source and use Retry, or check the error shown on it." };
  }
  if ((counts.retrying ?? 0) > 0) {
    return { status: "retrying", message: "Indexing hit an error and will be retried. The source list will refresh while it does." };
  }
  if ((counts.claimed ?? 0) > 0 || counts.ticked) {
    return { status: "processing", message: "Indexing started. This page will refresh while it finishes." };
  }
  return { status: "queued", message: "Source is queued. Use Process now if it does not start shortly." };
}

/** The server said no, in words meant for the user. Any other error is a broken connection. */
export class Refused extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

export async function postJson<T>(url: string, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = (await response.json()) as T & { error?: string; code?: string };
  if (!response.ok) throw new Refused(data.error ?? "Scribe could not do that right now. Try again in a moment.", data.code);
  return data;
}

/** Ask for this source to be indexed now. The queue also gets to it by itself. */
export async function processSourceNow(sourceId: number): Promise<IntakeCounts> {
  for (let attempt = 1; ; attempt += 1) {
    const counts = await postJson<IntakeCounts>("/api/sources/process-now", { sourceId });
    if ((counts.claimed ?? 0) > 0 || counts.ticked || attempt === 3) return counts;
    await new Promise((resolve) => setTimeout(resolve, attempt * 1200));
  }
}
