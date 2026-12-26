"use client";

import { useCallback, useEffect, useLayoutEffect, type RefObject } from "react";
import { useSources, type SourceRow } from "@/components/sources-context";
import { sourceColours } from "@/lib/source-colour";

const flagsOf = new WeakMap<readonly SourceRow[], Map<number, number>>();

function flags(files: readonly SourceRow[]): Map<number, number> {
  let known = flagsOf.get(files);
  if (!known) flagsOf.set(files, (known = sourceColours(files.map((file) => file.id))));
  return known;
}

/** The flag of a source. 0, a flag without colour, while the sources are loading and for one that was deleted. */
export function useFlag() {
  const { files } = useSources();
  return useCallback((sourceId: number | undefined) => (sourceId === undefined ? 0 : (flags(files).get(sourceId) ?? 0)), [files]);
}

/** The number on a flag or a tag: "E12" is passage 12 of the answer. */
export const passageNumber = (label: string) => label.replace(/^\D+/, "");

const GAPS = [22, 16, 11, 8];

/**
 * Keeps the flags on the edge of a sheet, and the verdicts in its margin, from lying on top of each other. Each one stands at the height
 * of its sentence; when two want the same place, the second moves down. When there are too many for the sheet they overlap a little, as real
 * flags do.
 */
export function useSpacedMargin(ref: RefObject<HTMLElement | null>, content: unknown) {
  const arrange = useCallback(() => {
    const root = ref.current;
    if (!root) return;
    for (const kind of [".flag:not(.flag-left)", ".verdict"]) {
      const items = [...root.querySelectorAll<HTMLElement>(kind)];
      const tops = items.map((item) => item.offsetTop);
      const height = items[0]?.offsetHeight ?? 0;
      const sheet = items[0]?.offsetParent as HTMLElement | null;
      const place = (gap: number) => {
        let next = -Infinity;
        return tops.map((top) => {
          const at = Math.max(top, next);
          next = at + gap;
          return at;
        });
      };
      let places = place(GAPS[0]);
      for (const gap of GAPS) {
        places = place(gap);
        if (!sheet || (places.at(-1) ?? 0) + height <= sheet.offsetHeight) break;
      }
      items.forEach((item, i) => item.style.setProperty("--down", `${places[i] - tops[i]}px`));
    }
  }, [ref]);

  useLayoutEffect(arrange, [arrange, content]);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(arrange);
    observer.observe(ref.current);
    // The typeface can arrive later and move the words without changing the height of the text.
    document.fonts?.addEventListener("loadingdone", arrange);
    return () => {
      observer.disconnect();
      document.fonts?.removeEventListener("loadingdone", arrange);
    };
  }, [ref, arrange]);
}

/**
 * Points at one thing everywhere at once. The tag in an answer, its flag, the passage in the exhibits and the source in the list belong
 * together: pointing at one, or reaching it with the keyboard, marks the others (`data-lit`, see globals.css). A source in the list marks
 * everything that comes from it.
 */
export function useLitPassages(ref: RefObject<HTMLElement | null>, ready = true) {
  useEffect(() => {
    const root = ref.current;
    if (!ready || !root) return;
    let lit: string | null = null;
    const light = (event: Event) => {
      const at = event.type !== "pointerleave" && event.target instanceof Element ? event.target.closest<HTMLElement>("[data-source]") : null;
      const source = at?.dataset.source;
      const passage = at?.dataset.passage;
      const id = source === undefined ? null : `${passage}/${source}`;
      if (id === lit) return;
      lit = id;
      for (const el of root.querySelectorAll<HTMLElement>("[data-source]")) {
        const same = el.dataset.source === source && (!passage || !el.dataset.passage || el.dataset.passage === passage);
        el.toggleAttribute("data-lit", same);
      }
    };
    const events = ["pointerover", "pointerleave", "focusin"] as const;
    for (const type of events) root.addEventListener(type, light);
    return () => {
      for (const type of events) root.removeEventListener(type, light);
    };
  }, [ref, ready]);
}
