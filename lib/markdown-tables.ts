import { gfmTableFromMarkdown } from "mdast-util-gfm-table";
import { gfmTable } from "micromark-extension-gfm-table";

/** What remark-parse reads from the data of its processor. */
type ParserData = { micromarkExtensions?: unknown[]; fromMarkdownExtensions?: unknown[] };

type Node = { type: string; value?: string; children?: Node[] };

/** Markdown has no line break for the inside of a cell, so models write "<br>". Any other HTML of an answer is shown as text. */
function readLineBreaks(node: Node) {
  node.children?.forEach((child, i, all) => {
    if (child.type === "html" && /^<br\s*\/?>$/i.test(child.value ?? "")) all[i] = { type: "break" };
    else readLineBreaks(child);
  });
}

/**
 * Teaches the Markdown parser tables, and only tables. The usual package for them (remark-gfm) also makes a link of every
 * bare address, and the `[E1]` right behind an address would become a part of it.
 */
export function remarkTables(this: { data(): object }) {
  const data = this.data() as ParserData;
  (data.micromarkExtensions ??= []).push(gfmTable());
  (data.fromMarkdownExtensions ??= []).push(gfmTableFromMarkdown());
  return readLineBreaks;
}
