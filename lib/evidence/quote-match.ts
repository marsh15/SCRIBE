/** Quote location inside rendered text (T23). Whitespace-normalised, so line wraps and indentation never break a match. */

const WS = /[\s ​]/;
const FOLD: Record<string, string> = { "‘": "'", "’": "'", "“": '"', "”": '"', "–": "-", "—": "-" };

/** Collapse whitespace runs to one space, fold typographic quotes/dashes, trim; keep a map to original offsets. */
function normalize(text: string): { norm: string; map: number[] } {
  let norm = "";
  const map: number[] = []; // map[i] = index in the original of normalized char i
  let pendingSpace = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (WS.test(ch)) {
      if (norm && pendingSpace < 0) pendingSpace = i;
      continue;
    }
    if (pendingSpace >= 0) {
      norm += " ";
      map.push(pendingSpace);
      pendingSpace = -1;
    }
    // toLowerCase can expand one character into several (U+0130 becomes "i" + a combining dot): keep one map entry
    // per output character so every later offset still points at the right original character.
    const folded = (FOLD[ch] ?? ch).toLowerCase();
    norm += folded;
    for (let k = 0; k < folded.length; k++) map.push(i);
  }
  return { norm, map };
}

export function normalizeForMatch(text: string): string {
  return normalize(text).norm;
}

export type TextRange = { start: number; end: number }; // [start, end) in the ORIGINAL text

/** First occurrence of `quote` in `text`, ignoring whitespace differences and letter case. Null if absent/blank. */
export function findQuoteRange(text: string, quote: string): TextRange | null {
  const q = normalize(quote).norm;
  if (!q) return null;
  const { norm, map } = normalize(text);
  const at = norm.indexOf(q);
  if (at < 0) return null;
  return { start: map[at], end: map[at + q.length - 1] + 1 };
}

/** Split text into [before, match, after] around the quote, or null when it is not found. */
export function splitAroundQuote(text: string, quote: string): [string, string, string] | null {
  const r = findQuoteRange(text, quote);
  return r ? [text.slice(0, r.start), text.slice(r.start, r.end), text.slice(r.end)] : null;
}

export type PdfTextItem = { str: string };

/**
 * Text-match fallback for PDFs without a bbox (OCR pages, missing geometry): the indices of the pdf.js text items
 * (one page, reading order) that overlap the quote. Empty when the quote is not on that page's text layer.
 */
export function findQuoteInTextItems(items: readonly PdfTextItem[], quote: string): number[] {
  let joined = "";
  const starts: number[] = [];
  items.forEach((it, i) => {
    starts.push(joined.length);
    joined += it.str + (i < items.length - 1 ? " " : "");
  });
  const r = findQuoteRange(joined, quote);
  if (!r) return [];
  const hit: number[] = [];
  items.forEach((it, i) => {
    const s = starts[i];
    const e = s + it.str.length;
    if (it.str.trim() && s < r.end && e > r.start) hit.push(i);
  });
  return hit;
}

/** Range of the lines `first` to `last` (from 1, both included) without the last line break, or null when there are none. */
export function findLineRange(text: string, first: number, last: number): TextRange | null {
  if (!Number.isInteger(first) || !Number.isInteger(last) || first < 1 || last < first) return null;
  const breaks = /\r\n|\r|\n/g;
  let line = 1;
  let start = first === 1 ? 0 : -1;
  for (let found = breaks.exec(text); found; found = breaks.exec(text)) {
    if (line === last) return { start, end: found.index };
    line += 1;
    if (line === first) start = found.index + found[0].length;
  }
  return start >= 0 && start < text.length ? { start, end: text.length } : null;
}

/**
 * Splits a stored text file into [before, passage, after]. The lines that the passage was read from decide where it is: the
 * quote alone could match an earlier copy of the same words, and it is not in the file word for word when it comes from a
 * list, a table or a CSV row. Inside those lines the exact words are marked where they can be found.
 */
export function splitAtPassage(
  text: string,
  quote: string,
  lines: { first: number; last: number } | null,
): [string, string, string] | null {
  const range = lines && findLineRange(text, lines.first, lines.last);
  if (!range) return splitAroundQuote(text, quote);
  const exact = findQuoteRange(text.slice(range.start, range.end), quote);
  const start = range.start + (exact?.start ?? 0);
  const end = exact ? range.start + exact.end : range.end;
  return [text.slice(0, start), text.slice(start, end), text.slice(end)];
}
