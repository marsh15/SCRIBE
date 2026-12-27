import { isValidBbox, type Bbox } from "@/lib/evidence/geometry";
import type { TextRange } from "@/lib/evidence/quote-match";
import { spansInQuote, supportingParts } from "@/lib/evidence/supporting-part";
import {
  OCR_NOTICE,
  PAGE_UNAVAILABLE,
  type EvidenceAvailable,
} from "@/lib/evidence/types";

export type EvidenceFormat = "pdf" | "docx" | "md" | "txt" | "csv" | "other";

/** What stands on one page of a PDF. Without boxes nothing says where on the page: then its text is looked for. */
export type PagePart = { page: number; text: string; boxes: { box: Bbox; supporting: boolean }[] };

export type OpenPlan = {
  format: EvidenceFormat;
  /** The page to open: the one with the part that backs the sentence, or the one on which the passage begins. */
  page: number | null;
  /** Every page of a PDF that the passage runs over, in order. */
  pages: PagePart[];
  /** "Page 3", "Pages 3 to 4", "page unavailable" (never estimated, INV-7), or null for a format that has no pages. */
  pageLabel: string | null;
  /** Lines of the original text file, when they are known. */
  lines: { first: number; last: number } | null;
  /** Where the passage is in a file without pages: "row 3", "rows 3 to 9", "line 12". */
  placeLabel: string | null;
  /** The parts of the quote that back the sentence the reader came from. Empty: no part stands out, so all of it is marked. */
  supporting: TextRange[];
  ocrNotice: string | null;
};

export function detectFormat(mimeType: string | null, name: string): EvidenceFormat {
  const ext = name.toLowerCase().split(".").pop() ?? "";
  const mime = (mimeType ?? "").toLowerCase();
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.includes("wordprocessingml") || ext === "docx") return "docx";
  if (mime === "text/csv" || ext === "csv") return "csv";
  if (mime === "text/markdown" || ext === "md" || ext === "markdown") return "md";
  if (mime === "text/plain" || ext === "txt") return "txt";
  return "other";
}

/** Word, Markdown, text and CSV files have no pages: they are located by section or row, so a missing page means nothing. */
export function hasPages(sourceName: string, mimeType: string | null = null): boolean {
  return ["pdf", "other"].includes(detectFormat(mimeType, sourceName));
}

/** `pageEnd`: the page on which the passage ends, when it is known. */
export function pageLabel(page: number | null | undefined, paged = true, pageEnd?: number | null): string | null {
  if (typeof page === "number" && Number.isInteger(page) && page > 0) return pageEnd && pageEnd > page ? `Pages ${page} to ${pageEnd}` : `Page ${page}`;
  return paged ? PAGE_UNAVAILABLE : null;
}

export function citationAccessibleName(sourceName: string, page: number | null | undefined, label?: string, pageEnd?: number | null): string {
  const where = pageLabel(page, hasPages(sourceName), pageEnd)?.toLowerCase();
  return `${label ? `Citation ${label}: ` : "Open citation: "}${sourceName}${where ? `, ${where}` : ""}`;
}

/** First and last of the numbers that are known. */
function extent(numbers: (number | null)[]): { first: number; last: number } | null {
  const known = numbers.filter((n) => n !== null);
  return known.length ? { first: Math.min(...known), last: Math.max(...known) } : null;
}

/** `claim`: the sentence of the answer that the citation was opened from, when it was opened from one. */
export function planOpen(ev: EvidenceAvailable, claim?: string): OpenPlan {
  const format = detectFormat(ev.mimeType, ev.sourceName);
  const begins = typeof ev.page === "number" && ev.page > 0 ? ev.page : null;
  const ocr = ev.ocr || ev.spans.some((s) => s.ocr);
  const supporting = claim ? supportingParts(claim, ev.quote) : [];
  const inQuote = spansInQuote(ev.quote, ev.spans);
  // The blocks that hold those parts, or all blocks when no part stands out or the blocks do not add up to the quote.
  const backs = ev.spans.map((_, i) => !inQuote || !supporting.length || supporting.some((p) => p.start < inQuote[i].end && p.end > inQuote[i].start));
  const spans = ev.spans.filter((_, i) => backs[i]);
  const lines = extent(spans.flatMap((s) => [s.lineStart, s.lineEnd]));
  const rows = extent(spans.map((s) => s.rowNumber));
  const [unit, place] = rows ? ["row", rows] : ["line", lines];

  let pages: PagePart[] = [];
  if (format === "pdf" && begins !== null) {
    const known = [...new Set(ev.spans.map((s) => s.page))].filter((n) => n !== null).sort((a, b) => a - b);
    pages = (known.includes(begins) ? known : [begins]).map((page) => {
      const here = ev.spans.map((_, i) => i).filter((i) => ev.spans[i].page === page);
      return {
        page,
        text: inQuote && here.length ? here.map((i) => ev.quote.slice(inQuote[i].start, inQuote[i].end)).join("\n") : ev.quote,
        // OCR text has no trustworthy geometry: never draw a box for it, look for the text instead.
        boxes: ocr ? [] : here.filter((i) => isValidBbox(ev.spans[i].bbox)).map((i) => ({ box: ev.spans[i].bbox as Bbox, supporting: backs[i] })),
      };
    });
  }

  return {
    format,
    page: spans.find((s) => pages.some((p) => p.page === s.page))?.page ?? begins,
    pages,
    pageLabel: pageLabel(pages[0]?.page ?? begins, format === "pdf" || format === "other", pages.at(-1)?.page),
    lines,
    placeLabel: place && (place.first === place.last ? `${unit} ${place.first}` : `${unit}s ${place.first} to ${place.last}`),
    supporting,
    ocrNotice: ocr ? (ev.ocrNotice ?? OCR_NOTICE) : null,
  };
}

/** The version that was cited: without it the route serves the current one, and quotes and highlight boxes stop matching. */
export function citedFileUrl({ sourceId, versionNumber }: Pick<EvidenceAvailable, "sourceId" | "versionNumber">) {
  return `/api/files/${sourceId}/view${versionNumber === null ? "" : `?version=${versionNumber}`}`;
}
