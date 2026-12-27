/**
 * Claim splitting for post-stream verification (T26, D14/D15).
 *
 * A claim is a Markdown sentence or bullet of the answer that asserts something, or a row of a table: what a cell says is
 * clear only from the first one of its row. Headings, table headers, code, questions, filler ("Summarized above.") and
 * refusal / insufficient-evidence / unavailable messages are NOT claims.
 * A sentence that carries an `[E#]` label is always a claim. A factual sentence without one is still a claim: the
 * service marks it UNCITED. Offsets point into the original text so badges can be placed after each claim.
 *
 * The evaluation has the same rules in Python (scribe_eval/answer.py). Both are tested with the same answers (claims.json).
 */

export type Claim = {
  index: number;
  /** The sentence as written, `[E#]` labels included. */
  text: string;
  /** Offset just after the claim in the source text (badge insertion point). */
  end: number;
  labels: string[];
};

const LABEL = /\[(E\d{1,6})\]/g;
const ABBREVIATIONS = new Set(["e.g", "i.e", "etc", "vs", "dr", "mr", "ms", "mrs", "inc", "ltd", "no", "approx", "fig", "st"]);

const NON_CLAIM_PATTERNS: RegExp[] = [
  /\binsufficient evidence\b/i,
  /\bnot enough (information|evidence)\b/i,
  /\b(documents?|sources?|files?|knowledge base|evidence)\b[^.]*\b(do(es)? not|don't|doesn't|did not|couldn't|could not|cannot|can't)\b[^.]*\b(contain|cover|include|provide|mention|address|answer|specify|state|name)\b/i,
  /\b(couldn't|could not|unable to|cannot|can't) find\b[^.]*\b(information|answer|anything|relevant)/i,
  /\bupload (some |more |your )?(documents?|files?|sources?)\b/i,
  /^\W*(no sources|search unavailable|verification unavailable)\b/i,
  /^\W*summarized above\b/i,
  /^\W*please (retry|try again)\b/i,
];

export function extractLabels(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(LABEL)) if (!out.includes(m[1])) out.push(m[1]);
  return out;
}

function plain(text: string): string {
  return text.replace(LABEL, " ").replace(/[*_`~>#|]/g, " ").replace(/\s+/g, " ").trim();
}

export function isClaimText(sentence: string): boolean {
  const labels = extractLabels(sentence);
  const p = plain(sentence);
  if (!/[\p{L}\p{N}]/u.test(p)) return false;
  if (labels.length > 0) return true;
  if (/\?\W*$/.test(p)) return false;
  if (NON_CLAIM_PATTERNS.some((re) => re.test(p))) return false;
  return p.split(" ").length >= 3;
}

/** Split one line segment [from, to) of `text` into sentences, keeping trailing `[E#]` with their sentence: "**25 days.** [E1]". */
function sentences(text: string, from: number, to: number): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  const seg = text.slice(from, to);
  const re = /[.!?]+["'”’»)\]*_]*(?:\s*\[E\d{1,6}\][*_]*)*/g;
  let start = 0;
  for (const m of seg.matchAll(re)) {
    const end = m.index! + m[0].length;
    const rest = seg.slice(end);
    if (rest.trim() !== "" && !/^\s+/.test(rest)) continue; // 3.5, a.b
    if (rest.trim() !== "" && /^\s+[a-z]/.test(rest)) continue; // lower-case continuation
    const word = seg.slice(start, m.index!).split(/\s+/).pop()?.toLowerCase().replace(/^\W+/, "") ?? "";
    if (m[0].startsWith(".") && (ABBREVIATIONS.has(word) || /^[a-z]$/.test(word))) continue;
    out.push([from + start, from + end]);
    start = end;
  }
  if (seg.slice(start).trim() !== "") out.push([from + start, to]);
  return out;
}

/** A heading, a quote, a list item or a dividing line begins. That ends a table, also without an empty line before it. */
const STARTS_BLOCK = /^\s{0,3}(?:#{1,6}(?:\s|$)|>|(?:[-*+]|\d{1,9}[.)])\s|(?:[-*_]\s*){3,}$)/;

/** The line between the header and the rows of a table: "|:--|--:|". */
const isTableRule = (line = "") => /^[\s|:-]+$/.test(line) && line.includes("|") && line.includes("-");

export function splitClaims(text: string): Claim[] {
  const claims: Claim[] = [];
  const lines = text.split("\n");
  let inFence = false;
  let inTable = false;
  let pos = 0;
  for (const [i, line] of lines.entries()) {
    const lineStart = pos;
    pos += line.length + 1;
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      inTable = false;
      continue;
    }
    if (inFence) continue;
    if (line.trim() === "" || STARTS_BLOCK.test(line)) inTable = false;
    if (line.trim() === "" || /^\s{0,3}#{1,6}(\s|$)/.test(line)) continue;
    if (!inTable && line.includes("|") && isTableRule(lines[i + 1])) {
      inTable = true; // this is the header
      continue;
    }
    if (/^[\s|:\-*_=]+$/.test(line)) continue; // a rule, or a row of empty cells
    const marker = (inTable ? /^\s*\|?\s*/ : /^\s*(?:>\s*)*(?:(?:[-*+]|\d+[.)])\s+)?/).exec(line)![0];
    const from = lineStart + marker.length;
    // The badge of a row belongs into its last cell. Behind the closing line it would be a cell too many, which is not shown.
    const to = lineStart + (inTable ? line.replace(/\|\s*$/, "") : line).trimEnd().length;
    if (to <= from) continue;
    const parts: Array<[number, number]> = inTable ? [[from, to]] : sentences(text, from, to);
    for (const [s, e] of parts) {
      const raw = text.slice(s, e);
      const sentence = raw.trim();
      if (!isClaimText(sentence)) continue;
      claims.push({ index: claims.length, text: sentence, end: s + raw.trimEnd().length, labels: extractLabels(sentence) });
    }
  }
  return claims;
}

/**
 * A claim is stored in the Markdown of its answer. This is the claim as the answer shows it: without the marks for bold, italic and code,
 * and on one line. What stands in code is text, also `<br>` and `**`. A star between two blanks or inside "2*3" marks nothing.
 * `border` replaces the lines between the cells of a table row.
 */
export const claimAsShown = (claim: string, border?: string) =>
  claim.replace(
    /`([^`]+)`|\\([!-/:-@[-`{-~])|<br\s*\/?>|(?<![\p{L}\p{N}])\*\*(?=\S)|(?<=\S)\*\*(?![\p{L}\p{N}])|(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*`]*[^\s*`])\*(?![\p{L}\p{N}*])|\s*\|\s*/giu,
    (mark: string, code?: string, escaped?: string, italic?: string) =>
      code ?? escaped ?? italic ?? (mark.startsWith("<") ? " " : mark.startsWith("**") ? "" : (border ?? mark)),
  );
