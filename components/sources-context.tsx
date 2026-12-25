"use client";

import { createContext, useContext } from "react";
import type { getFiles } from "@/app/files/actions";

export type SourceRow = Extract<Awaited<ReturnType<typeof getFiles>>, { ok: true }>["data"][number];

export type Sources = {
  /** The last good list. A failed refresh keeps it, so an error never looks like "no sources". */
  files: SourceRow[];
  /** The first load has finished, well or badly. */
  loaded: boolean;
  /** The last refresh failed. */
  error: string | null;
  refresh: () => Promise<void>;
  /** Hides these sources, deletes them, and brings back the ones the server refused. Returns the ids it refused. */
  remove: (ids: number[]) => Promise<number[]>;
};

/** Filled by SourcesProvider. Outside of one, nothing is known about the sources. */
export const SourcesContext = createContext<Sources>({
  files: [],
  loaded: false,
  error: null,
  refresh: async () => {},
  remove: async (ids) => ids,
});

export const useSources = () => useContext(SourcesContext);

export function isIndexing(status: string | null | undefined) {
  return ["uploading", "queued", "processing", "retrying"].includes(status ?? "ready");
}
