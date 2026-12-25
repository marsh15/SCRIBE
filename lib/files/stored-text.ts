"use client";

import { useEffect, useState } from "react";

/** The bytes of a stored text file as text. Older Windows programs do not write UTF-8; those files are Windows-1252. */
export function decodeText(bytes: ArrayBuffer): string {
  const [first, second] = new Uint8Array(bytes, 0, Math.min(2, bytes.byteLength));
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (first === 0xfe && second === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}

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
        return decodeText(await response.arrayBuffer());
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
