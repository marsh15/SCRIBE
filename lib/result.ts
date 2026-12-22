/**
 * Result of a server action that loads data. A failed load is distinguishable from an empty one, so the UI can
 * show a retryable error and keep the last good data instead of rendering "no sources" or an empty chat.
 */
export type Result<T> = { ok: true; data: T } | { ok: false; error: string };

export const ok = <T>(data: T): Result<T> => ({ ok: true, data });
export const fail = (error: string): Result<never> => ({ ok: false, error });
