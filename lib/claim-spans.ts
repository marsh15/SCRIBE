import type { Claim } from "@/lib/evidence/claims";

/** Where a sentence stands in the Markdown that is rendered: from its first character to just behind its last. */
export type ClaimSpan = { index: number; from: number; to: number };

// Two code points that no text may contain. They mark a sentence while the links of the answer are written into the text.
const FROM = "\uFDD0";
const TO = "\uFDD1";

/** Taken out of an answer before anything else: one that holds a mark itself would lose text. No reader can see them. */
export const withoutMarks = (text: string) => text.replaceAll(FROM, "").replaceAll(TO, "");

/** The text with a mark before and behind every claim, and the claims at their new places. The text must not hold a mark itself. */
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

const ENTITY = /^&(?:#\d{1,7}|#x[\da-f]{1,6}|[a-z][a-z\d]*);/i;

/**
 * For every place in the Markdown of a text, the place in the shown text. Markdown leaves characters out (the backslash of `\*`, the
 * indentation of a line that goes on in a list, the `>` of a quote) and shows one character for an entity such as `&amp;`; everything else
 * stands in both, in the same order. Null when the two do not fit together: then a sentence gets no underline, and never a wrong one.
 */
function placesIn(shown: string, written: string): number[] | null {
  const places: number[] = [];
  let at = 0;
  for (let i = 0; i < written.length; ) {
    const entity = written[i] === "&" ? ENTITY.exec(written.slice(i, i + 40))?.[0] : undefined;
    // An entity that nobody knows is shown as it is written.
    if (entity && (shown[at] !== "&" || /^&(?:amp|#0*38|#x0*26);$/i.test(entity))) {
      for (const end = i + entity.length; i < end; i += 1) places.push(at);
      at += (shown.codePointAt(at) ?? 0) > 0xffff ? 2 : 1;
      continue;
    }
    places.push(at);
    if (written[i] === shown[at]) at += 1;
    i += 1;
  }
  places.push(at);
  return at === shown.length ? places : null;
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
        const places = placesIn(shown, written);
        let at = 0;
        for (const { from: first, to: last, index } of places ? here : []) {
          const start = places![Math.max(0, first - from)];
          const end = places![Math.min(written.length, last - from)];
          if (start < at || end <= start) continue;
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

/**
 * Keeps a citation on one line with the word before it and the full stop behind it. Models write a space before a label, "a year [E1].", so
 * on a narrow screen the number and the stop could otherwise stand alone on the next line. The space, the citation and the punctuation go into
 * one unbreakable span. The text stays the same.
 */
export function rehypeKeepTags({ isTag }: { isTag: (href: unknown) => boolean }) {
  const keep = (parent: Node) => {
    const out: Node[] = [];
    for (const child of parent.children ?? []) {
      keep(child);
      const before = out.at(-1);
      if (child.tagName === "a" && isTag(child.properties?.href)) {
        const space = before?.type === "text" ? (/\s+$/.exec(before.value ?? "")?.[0] ?? "") : "";
        if (space) before!.value = before!.value!.slice(0, -space.length);
        if (before?.value === "") out.pop();
        out.push({ type: "element", tagName: "span", properties: { className: ["keep"] }, children: [...(space ? [{ type: "text", value: space }] : []), child] });
        continue;
      }
      const stop = child.type === "text" && before && isKeep(before) ? /^[.,;:!?)\]"'”’»…]+/.exec(child.value ?? "")?.[0] : undefined;
      if (stop) {
        before!.children!.push({ type: "text", value: stop });
        child.value = child.value!.slice(stop.length);
      }
      if (child.type !== "text" || child.value) out.push(child);
    }
    if (parent.children) parent.children = out;
  };
  return (tree: Node) => keep(tree);
}

const isKeep = (node: Node) => Array.isArray(node.properties?.className) && node.properties.className.includes("keep");
