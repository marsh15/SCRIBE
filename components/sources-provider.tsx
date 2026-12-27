"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { getFiles } from "@/app/files/actions";
import { SourcesContext, type Sources } from "@/components/sources-context";
import { deleteRequest, deletionsDone } from "@/lib/delete-request";
import { postJson } from "@/lib/ingestion/intake-client";

/** A short document is ready within seconds, so look often at first. A long one is worth fewer requests. */
const pollDelay = (looked: number) => (looked < 10 ? 1500 : 5000);
const ASK_AGAIN_MS = 30_000;
const ASK_AGAIN_MAX_MS = 10 * 60_000;
const LOAD_FAILED = "Could not load your sources.";

/** The signed-in user's sources. One list and one poll, shared by the rail and the page beside it. */
export function SourcesProvider({ children }: { children: ReactNode }) {
  const [list, setList] = useState<Pick<Sources, "files" | "loaded" | "error">>({ files: [], loaded: false, error: null });
  const [removing, setRemoving] = useState<ReadonlySet<number>>(new Set());
  // Only the newest request may write the list, so a slow older answer cannot undo a newer one.
  const newest = useRef(0);
  const router = useRouter();

  /** Returns the list, or null when it could not be loaded. */
  const refresh = useCallback(async () => {
    const mine = ++newest.current;
    await deletionsDone();
    const result = await getFiles().catch(() => ({ ok: false as const, error: LOAD_FAILED }));
    if (mine === newest.current) {
      setList((current) =>
        result.ok ? { files: result.data, loaded: true, error: null } : { ...current, loaded: true, error: result.error },
      );
    }
    return result.ok ? result.data : null;
  }, []);

  const remove = useCallback(
    async (ids: number[]) => {
      setRemoving((current) => new Set([...current, ...ids]));
      const confirmed = await Promise.all(ids.map((id) => deleteRequest(`/api/sources/${id}`)));
      const deleted = ids.filter((_, i) => confirmed[i]);
      setList((current) => ({ ...current, files: current.files.filter((file) => !deleted.includes(file.id)) }));
      setRemoving((current) => new Set([...current].filter((id) => !ids.includes(id))));
      if (deleted.length > 0) router.refresh(); // the browser's Back button would otherwise still show the page of a deleted source
      const listed = await refresh();
      // Refused and not listed: it was removed in another window.
      return ids.filter((id) => !deleted.includes(id) && (listed?.some((file) => file.id === id) ?? true));
    },
    [refresh, router],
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

  // Nobody is working on an overdue source, so ask for it. One at a time, and less and less often while asking does not help.
  const asked = useRef(new Map<number, { times: number; againAt: number }>());
  useEffect(() => {
    const overdue = list.files.filter((file) => file.overdue).map((file) => file.id);
    for (const id of asked.current.keys()) if (!overdue.includes(id)) asked.current.delete(id);
    const now = Date.now();
    const sourceId = overdue.find((id) => now >= (asked.current.get(id)?.againAt ?? 0));
    if (sourceId === undefined) return;
    const times = asked.current.get(sourceId)?.times ?? 0;
    asked.current.set(sourceId, { times: times + 1, againAt: now + Math.min(ASK_AGAIN_MAX_MS, ASK_AGAIN_MS * 2 ** times) });
    postJson("/api/sources/process-now", { sourceId }).catch(() => undefined);
  }, [list.files]);

  // Poll while something is going to change, or while the list is known to be out of date.
  const polling = list.error !== null || list.files.some((file) => file.busy);
  useEffect(() => {
    if (!polling) return;
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const wait = (looked: number) => {
      timer = setTimeout(async () => {
        if (!document.hidden) await refresh();
        if (!stopped) wait(looked + 1);
      }, pollDelay(looked));
    };
    wait(0);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [polling, refresh]);

  const value = useMemo<Sources>(() => ({ ...list, removing, refresh, remove }), [list, removing, refresh, remove]);
  return <SourcesContext value={value}>{children}</SourcesContext>;
}
