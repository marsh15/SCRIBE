"use client";

import { useCallback, useState } from "react";
import { put } from "@vercel/blob/client";
import { sourceMimeTypeForName } from "@/lib/ingestion/source-intake-policy";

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
class Refused extends Error {
  constructor(message: string, readonly code?: string) {
    super(message);
  }
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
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

type Failure = { success: false; error: string; rateLimited?: true };
type Reservation = { uploadPath: string; clientToken: string };

export function useSourceUpload() {
  const [state, setState] = useState<{ status: "idle" | "reserving" | "uploading" | "error"; progress: number }>({
    status: "idle",
    progress: 0,
  });

  /** Reserve at `url`, then send the bytes straight to private storage with the token that came back. */
  const upload = useCallback(
    async <T extends Reservation>(url: string, file: File, onReserved?: (reservation: T) => void): Promise<T> => {
      const type = sourceMimeTypeForName(file.name);
      if (!type) throw new Refused("This file type is not supported. Use PDF, Word (.docx), Markdown, text or CSV.");
      if (file.size === 0) throw new Refused("This file is empty.");
      setState({ status: "reserving", progress: 0 });
      const reservation = await postJson<T>(url, { name: file.name, size: file.size, type });
      onReserved?.(reservation);
      setState({ status: "uploading", progress: 0 });
      await put(reservation.uploadPath, file, {
        access: "private",
        token: reservation.clientToken,
        contentType: type,
        multipart: file.size > 5 * 1024 * 1024,
        onUploadProgress: ({ percentage }) => setState({ status: "uploading", progress: Math.round(percentage) }),
      });
      return reservation;
    },
    [],
  );

  const fail = useCallback((error: unknown): Failure => {
    setState({ status: "error", progress: 0 });
    if (!(error instanceof Refused)) {
      console.error("Upload did not finish:", error);
      return { success: false, error: "The upload did not finish. Check your connection and try again." };
    }
    return { success: false, error: error.message, ...(error.code === "rate_limited" && { rateLimited: true }) };
  }, []);

  const uploadSource = useCallback(
    async (file: File): Promise<{ success: true; sourceId: number } | Failure> => {
      let sourceId: number | null = null;
      try {
        const { source } = await upload<Reservation & { source: { id: number } }>("/api/sources/reserve", file, (reservation) => {
          sourceId = reservation.source.id;
        });
        await processSourceNow(source.id).catch(() => null);
        setState({ status: "idle", progress: 0 });
        return { success: true, sourceId: source.id };
      } catch (error) {
        // Nothing was stored, so take the empty source back out of the list instead of leaving it "Uploading" for a day.
        if (sourceId !== null) await fetch(`/api/sources/${sourceId}`, { method: "DELETE" }).catch(() => null);
        return fail(error);
      }
    },
    [upload, fail],
  );

  /** The current version stays searchable the whole time; the server decides duplicates once the bytes are stored. */
  const uploadNewVersion = useCallback(
    async (sourceId: number, file: File): Promise<{ success: true; sourceId: number; versionNumber: number } | Failure> => {
      try {
        const { version } = await upload<Reservation & { version: { versionNumber: number } }>(`/api/sources/${sourceId}/versions`, file);
        await processSourceNow(sourceId).catch(() => null);
        setState({ status: "idle", progress: 0 });
        return { success: true, sourceId, versionNumber: version.versionNumber };
      } catch (error) {
        return fail(error);
      }
    },
    [upload, fail],
  );

  return { state, uploadSource, uploadNewVersion, processSourceNow };
}
