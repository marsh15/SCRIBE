"use client";

import { useCallback, useState } from "react";
import { put } from "@vercel/blob/client";
import { deleteRequest } from "@/lib/delete-request";
import { postJson, processSourceNow, Refused } from "@/lib/ingestion/intake-client";
import { sourceMimeTypeForName } from "@/lib/ingestion/source-intake-policy";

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
        if (sourceId !== null) await deleteRequest(`/api/sources/${sourceId}`);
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

  return { state, uploadSource, uploadNewVersion };
}
