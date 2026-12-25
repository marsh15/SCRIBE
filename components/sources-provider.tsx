"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { deleteFile, getFiles } from "@/app/files/actions";
import { isIndexing, SourcesContext, type Sources } from "@/components/sources-context";

const POLL_MS = 5000;
const LOAD_FAILED = "Could not load your sources.";

/** The signed-in user's sources. One list and one poll, shared by the rail and the page beside it. */
export function SourcesProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Pick<Sources, "files" | "loaded" | "error">>({ files: [], loaded: false, error: null });
  const [removing, setRemoving] = useState<ReadonlySet<number>>(new Set());
  // Only the newest request may write the list, so a slow older answer cannot undo a newer one.
  const newest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++newest.current;
    const result = await getFiles().catch(() => ({ ok: false as const, error: LOAD_FAILED }));
    if (mine !== newest.current) return;
    setList((current) =>
      result.ok ? { files: result.data, loaded: true, error: null } : { ...current, loaded: true, error: result.error },
    );
  }, []);

  const remove = useCallback(
    async (ids: number[]) => {
      setRemoving((current) => new Set([...current, ...ids]));
      const refused: number[] = [];
      for (const id of ids) {
        const result = await deleteFile(id).catch(() => null);
        if (!result?.success) refused.push(id);
      }
      const deleted = new Set(ids.filter((id) => !refused.includes(id)));
      setList((current) => ({ ...current, files: current.files.filter((file) => !deleted.has(file.id)) }));
      setRemoving((current) => new Set([...current].filter((id) => !ids.includes(id))));
      await refresh();
      return refused;
    },
    [refresh],
  );

  useEffect(() => {
    const onFocus = () => void refresh();
    onFocus();
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      newest.current += 1;
    };
  }, [refresh]);

  // Poll while something is being indexed, or while the list is known to be out of date.
  const polling = list.error !== null || list.files.some((file) => isIndexing(file.status));
  useEffect(() => {
    if (!polling) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const wait = () => {
      timer = setTimeout(async () => {
        if (!document.hidden) await refresh();
        if (!stopped) wait();
      }, POLL_MS);
    };
    wait();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [polling, refresh]);

  const value = useMemo<Sources>(
    () => ({ ...list, files: list.files.filter((file) => !removing.has(file.id)), refresh, remove }),
    [list, removing, refresh, remove],
  );
  return <SourcesContext value={value}>{children}</SourcesContext>;
}
