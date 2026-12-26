"use client";

import { useEffect, useState } from "react";
import { decodeText } from "@/lib/files/text-encoding";

/** The charset in a Content-Type header. */
const charsetIn = (contentType: string | null) => /;\s*charset=([\w-]+)/i.exec(contentType ?? "")?.[1] ?? null;

export type StoredText = { status: "loading" } | { status: "failed" } | { status: "ready"; text: string };

/** Loads a text file from its view URL. Pass null when there is nothing to load. */
export function useStoredText(url: string | null): StoredText {
  const [loaded, setLoaded] = useState<{ url: string; result: StoredText } | null>(null);
  useEffect(() => {
    if (!url) return;
    const ctl = new AbortController();
    fetch(url, { signal: ctl.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`The file answered ${response.status}`);
        return decodeText(new Uint8Array(await response.arrayBuffer()), charsetIn(response.headers.get("content-type")));
      })
      .then(
        (text) => setLoaded({ url, result: { status: "ready", text } }),
        () => {
          if (!ctl.signal.aborted) setLoaded({ url, result: { status: "failed" } });
        },
      );
    return () => ctl.abort();
  }, [url]);
  return loaded && loaded.url === url ? loaded.result : { status: "loading" };
}
