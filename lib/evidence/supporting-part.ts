import type { TextRange } from "@/lib/evidence/quote-match";

/**
 * Which part of a stored passage a sentence of the answer rests on. A passage can be a page long, and with all of it marked
 * the reader still has to look for the one line that matters.
 *
 * This only decides what to mark. The passage itself is the evidence, it is always shown as a whole, and the claim was checked
 * against all of it. It compares words, so it finds nothing when the answer uses other words or another language; then the
 * whole passage stays marked.
 */

const COMMON = new Set(
  ("a an and are as at be been but by can did do does for from had has have if in into is it its may must no not of on or " +
    "shall should so than that the their them then there these they this those to was were which will with would you your").split(" "),
);
const MAX_PARTS = 3;

function wordsOf(text: string): Set<string> {
  const found = text.toLowerCase().match(/\p{N}+(?:[.,:]\p{N}+)*|\p{L}+/gu) ?? [];
  // "days" and "day" are the same word here
  return new Set(found.filter((w) => !COMMON.has(w)).map((w) => (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w)));
}

/** Sentences and lines, without the white space around them. */
function partsOf(text: string): TextRange[] {
  const parts: TextRange[] = [];
  const add = (from: number, to: number) => {
    const piece = text.slice(from, to);
    const start = from + piece.length - piece.trimStart().length;
    const end = from + piece.trimEnd().length;
    if (end > start) parts.push({ start, end });
  };
  let from = 0;
  // A sentence ends at . ! or ? before a space and a capital letter or digit, unless a number stands before it ("2. Leave").
  for (const m of text.matchAll(/\n+|(?<=[^\s\d][.!?]["”')\]]{0,4})\s+(?=[\p{Lu}\p{Lo}\p{N}"“(])/gu)) {
    add(from, m.index);
    from = m.index + m[0].length;
  }
  add(from, text.length);
  return parts;
}

/**
 * Up to three parts of the passage, in its order. Empty when none of them stands out from the rest.
 *
 * Checked against the 129 labelled passages of the dev and validation questions (2026-12-25): what it marks overlaps the
 * labelled quote in 121, is another sentence in 3, and is the whole passage in 5. The limits below barely change that.
 */
export function supportingParts(claim: string, passage: string): TextRange[] {
  const wanted = wordsOf(claim.replace(/\[E\d+\]/g, " "));
  const parts = partsOf(passage).map((range) => ({ range, words: wordsOf(passage.slice(range.start, range.end)) }));
  if (parts.length < 2) return [];
  // A word in every part says nothing, a number or a name in one part says a lot.
  const weight = new Map<string, number>();
  for (const word of wanted) {
    const inParts = parts.filter((p) => p.words.has(word)).length;
    if (inParts > 0) weight.set(word, Math.log((parts.length + 1) / inParts) * (/^\p{N}/u.test(word) ? 2 : 1));
  }
  const total = [...weight.values()].reduce((sum, w) => sum + w, 0);
  if (weight.size < 2 || weight.size * 4 < wanted.size) return [];

  const open = new Map(weight);
  const chosen: TextRange[] = [];
  while (chosen.length < MAX_PARTS) {
    const gain = (p: (typeof parts)[number]) => [...open].reduce((sum, [word, w]) => sum + (p.words.has(word) ? w : 0), 0);
    const best = parts.reduce((a, b) => (gain(b) > gain(a) ? b : a));
    // The first part has to explain a good deal of the sentence, every further one a fact that is still missing.
    if (gain(best) < total * (chosen.length === 0 ? 0.4 : 0.25)) break;
    chosen.push(best.range);
    for (const word of best.words) open.delete(word);
  }
  return chosen.sort((a, b) => a.start - b.start);
}

type Offsets = { charStart: number | null; charEnd: number | null };

/**
 * Where the text of each block span is inside the passage, which is their texts one after the other with line breaks between
 * them. Null when it is not. Offsets count characters as the database does; JavaScript counts an emoji as two.
 */
export function spansInQuote(passage: string, spans: readonly Offsets[]): TextRange[] | null {
  const characters = Array.from(passage);
  const starts = [0];
  for (const c of characters) starts.push(starts[starts.length - 1] + c.length);
  const ranges: TextRange[] = [];
  let at = 0;
  for (const { charStart, charEnd } of spans) {
    if (charStart === null || charEnd === null) return null;
    while (ranges.length > 0 && characters[at] === "\n") at += 1;
    const end = at + charEnd - charStart;
    if (end > characters.length) return null;
    ranges.push({ start: starts[at], end: starts[end] });
    at = end;
  }
  return at === characters.length ? ranges : null;
}
