"use client";

import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import { planOpen } from "@/lib/evidence/open-plan";
import type { TextRange } from "@/lib/evidence/quote-match";
import type { EvidenceAvailable, EvidenceOpen } from "@/lib/evidence/types";
import { cn } from "@/lib/utils";

async function readPassage(itemId: string, signal: AbortSignal): Promise<EvidenceAvailable | null> {
  const response = await fetch(`/api/evidence/${itemId}`, { cache: "no-store", signal });
  const data = response.ok ? ((await response.json()) as EvidenceOpen) : null;
  if (!data || data.sourceDeleted || typeof data.quote !== "string" || !data.quote.trim()) return null;
  return { ...data, spans: data.spans ?? [], headingPath: data.headingPath ?? [] };
}

/**
 * Stored passages, read from the same access-checked endpoint that the viewer uses, each one once. A passage is missing while it loads and
 * null when there is nothing to show: a deleted source, a failed request. It is never guessed from a preview.
 */
export function usePassages(itemIds: readonly string[]): ReadonlyMap<string, EvidenceAvailable | null> {
  const [passages, setPassages] = useState<ReadonlyMap<string, EvidenceAvailable | null>>(new Map());
  const asked = useRef<{ ids: Set<string>; stop: AbortController } | null>(null);
  const wanted = [...new Set(itemIds)].join(" ");
  useEffect(() => {
    const { ids, stop } = (asked.current ??= { ids: new Set(), stop: new AbortController() });
    for (const id of wanted.split(" ")) {
      if (!id || ids.has(id)) continue;
      ids.add(id);
      readPassage(id, stop.signal)
        .catch(() => null)
        .then((found) => stop.signal.aborted || setPassages((known) => new Map(known).set(id, found)));
    }
  }, [wanted]);
  useEffect(
    () => () => {
      asked.current?.stop.abort();
      asked.current = null;
    },
    [],
  );
  return passages;
}

/** The parts of a passage that the sentences rest on, in its order and joined where they overlap. */
export function decidingParts(passage: EvidenceAvailable, claims: readonly string[]): TextRange[] {
  const parts = claims.flatMap((claim) => planOpen(passage, claim).supporting).sort((a, b) => a.start - b.start);
  const joined: TextRange[] = [];
  for (const { start, end } of parts) {
    const last = joined.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else joined.push({ start, end });
  }
  return joined;
}

/** How the engine stores the row of a table: "Table: benefits.csv · Row 6 · benefit: Bicycle lease · cap: 1500". */
const ROW = /^(Table: .*? · )(Row \d+)((?: · .*)?)$/;

export const isTable = (text: string) => text.split(/\n+/).every((line) => line.trim() === "" || ROW.test(line));

/** A row as a row: what the column is called on the left, what it says on the right. The text itself stays as it is stored. Where a row stands alone its number is said above it already. */
function TableRow({ line, marked, only, first }: { line: string; marked: boolean; only: boolean; first: boolean }) {
  const [, table, row, rest] = ROW.exec(line)!;
  return (
    <span data-row className={cn("grid grid-cols-[minmax(0,auto)_minmax(0,1fr)] gap-x-4 gap-y-0.5 font-sans text-xs text-quiet", !first && "mt-4")}>
      <span className="sr-only">{table}</span>
      <span className={only ? "sr-only" : "col-span-2"}>{row}</span>
      {rest
        .split(" · ")
        .slice(1)
        .map((field, i) => {
          const at = field.indexOf(": ");
          const value = field.slice(at + 2);
          return (
            <Fragment key={i}>
              <span className="sr-only"> · </span>
              {at > 0 && (
                <span className="[overflow-wrap:anywhere]">
                  {field.slice(0, at)}
                  <span className="sr-only">: </span>
                </span>
              )}
              <span className={at > 0 ? "text-print" : "col-span-2 text-print"}>
                {marked ? <mark className="marked px-1">{at > 0 ? value : field}</mark> : at > 0 ? value : field}
              </span>
            </Fragment>
          );
        })}
    </span>
  );
}

/** A passage with some of its parts marked. `children` of nothing marked is the plain text; `all` marks the whole of it. */
export function PassageText({ text, parts, all = false }: { text: string; parts: readonly TextRange[]; all?: boolean }) {
  if (isTable(text)) {
    const lines: ReactNode[] = [];
    const only = !text.trim().includes("\n");
    let at = 0;
    for (const line of text.split(/(\n+)/)) {
      const from = at;
      at += line.length;
      lines.push(
        line.trim() === "" ? <span key={from} className="sr-only">{line}</span> : <TableRow key={from} line={line} only={only} first={from === 0} marked={all || parts.some((part) => part.start < at && part.end > from)} />,
      );
    }
    return lines;
  }
  if (all) return <mark className="marked">{text}</mark>;
  if (parts.length === 0) return text;
  return parts.map(({ start, end }, i) => (
    <Fragment key={start}>
      {text.slice(parts[i - 1]?.end ?? 0, start)}
      <mark className="marked">{text.slice(start, end)}</mark>
      {i === parts.length - 1 && text.slice(end)}
    </Fragment>
  ));
}

const BEFORE = 90;

/** The piece of a long passage that is worth showing where there is little room: it begins shortly before the words that decide. */
export function Excerpt({ passage, parts }: { passage: EvidenceAvailable; parts: readonly TextRange[] }) {
  const { quote, headingPath } = passage;
  if (isTable(quote)) {
    const rows = quote.split(/(\n+)/);
    let at = 0;
    const wanted = rows.filter((row) => {
      const from = at;
      at += row.length;
      return row.trim() !== "" && parts.some((part) => part.start < at && part.end > from);
    });
    const shown = wanted.length > 0 ? wanted : rows.slice(0, 1);
    return shown.map((row, i) => <TableRow key={row} line={row} only={shown.length === 1} first={i === 0} marked={wanted.length > 0} />);
  }
  // Its heading stands above the slip already. A passage that only begins with the same words, "Refunds are paid ...", has none.
  const heading = headingPath.at(-1);
  let from = heading && quote.startsWith(`${heading}\n`) ? heading.length : 0;
  const first = parts[0]?.start ?? 0;
  const late = first - from > BEFORE;
  if (late) from = Math.min(first, quote.indexOf(" ", first - BEFORE) + 1 || first);
  const inside = parts.filter((part) => part.start >= from).map(({ start, end }) => ({ start: start - from, end: end - from }));
  return (
    <>
      {late && "… "}
      <PassageText text={quote.slice(from)} parts={inside} />
    </>
  );
}
