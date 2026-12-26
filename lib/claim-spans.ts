import type { Claim } from "@/lib/evidence/claims";

/** Where a sentence stands in the Markdown that is rendered: from its first character to just behind its last. */
export type ClaimSpan = { index: number; from: number; to: number };

// Two code points that no text may contain. They mark a sentence while the links of the answer are written into the text.
const FROM = "\uFDD0";
const TO = "\uFDD1";

/** The text with a mark before and behind every claim, and the claims at their new places. */
export function markClaims(text: string, claims: readonly Claim[]): { text: string; claims: Claim[] } {
  let out = "";
  let at = 0;
  const moved = claims.map((claim) => {
    out += text.slice(at, claim.end - claim.text.length) + FROM + claim.text + TO;
    at = claim.end;
    return { ...claim, end: out.length };
  });
  return { text: out + text.slice(at), claims: moved };
}

/** Takes the marks out again and says where they were. */
export function takeMarks(marked: string): { markdown: string; spans: ClaimSpan[] } {
  const spans: ClaimSpan[] = [];
  let markdown = "";
  for (const part of marked.split(FROM)) {
    const [claim, rest] = part.split(TO);
    if (rest !== undefined) spans.push({ index: spans.length, from: markdown.length, to: markdown.length + claim.length });
    markdown += claim + (rest ?? "");
  }
  return { markdown, spans };
}

type Point = { offset?: number };
type Node = {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
  position?: { start: Point; end: Point };
};

/** What can stand inside a sentence. A paragraph or a cell holds sentences and is never part of one. */
const INLINE = new Set(["a", "strong", "em", "code", "del", "br", "img", "span"]);

/** The place in the shown text that belongs to a place in its Markdown. They differ after an escape such as `\*`. */
function placeIn(shown: string, written: string, at: number): number | null {
  if (at === 0 || shown.length === written.length) return at;
  const next = written.slice(at, at + 12).replace(/[\\&].*/, "");
  const found = next.length > 3 ? shown.indexOf(next) : -1;
  return found >= 0 ? found : null;
}

/**
 * Puts every sentence of an answer into a `<span class="claim">` with its verdict, so that the page can underline it and light it up
 * together with its flag. Nothing is added to the text. A sentence that begins or ends inside bold text becomes two such spans.
 */
export function rehypeClaims({ markdown, spans, statusOf }: { markdown: string; spans: readonly ClaimSpan[]; statusOf: (index: number) => string | undefined }) {
  const wrapIn = (parent: Node) => {
    const out: Node[] = [];
    let open: { index: number; children: Node[] } | null = null;
    const put = (node: Node, index?: number) => {
      if (index === undefined) {
        open = null;
        out.push(node);
        return;
      }
      if (open?.index !== index) {
        const children: Node[] = [];
        open = { index, children };
        out.push({ type: "element", tagName: "span", properties: { className: ["claim"], dataClaim: index, dataStatus: statusOf(index) }, children });
      }
      open.children.push(node);
    };

    for (const child of parent.children ?? []) {
      const from = child.position?.start.offset;
      const to = child.position?.end.offset;
      if (from === undefined || to === undefined) {
        put(child, open ? (open as { index: number }).index : undefined); // the line break behind a <br>
        continue;
      }
      const here = spans.filter((span) => span.from < to && span.to > from);
      const inline = child.type === "text" || INLINE.has(child.tagName ?? "");
      if (inline && here.length === 1 && here[0].from <= from && here[0].to >= to) {
        put(child, here[0].index);
      } else if (child.type === "text" && here.length > 0) {
        const shown = child.value ?? "";
        const written = markdown.slice(from, to);
        const cuts = here.map((span) => [placeIn(shown, written, Math.max(0, span.from - from)), span.to >= to ? shown.length : placeIn(shown, written, span.to - from), span.index] as const);
        let at = 0;
        for (const [start, end, index] of cuts) {
          if (start === null || end === null || start < at || end <= start) continue;
          if (start > at) put({ type: "text", value: shown.slice(at, start) });
          put({ type: "text", value: shown.slice(start, end) }, index);
          at = end;
        }
        if (at < shown.length) put({ type: "text", value: shown.slice(at) });
      } else {
        if (here.length > 0) wrapIn(child);
        put(child);
      }
    }
    parent.children = out;
  };
  return (tree: Node) => {
    if (spans.length > 0) wrapIn(tree);
  };
}
