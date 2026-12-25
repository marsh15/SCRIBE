import { isValidBbox, type Bbox } from "@/lib/evidence/geometry";
import type { TextRange } from "@/lib/evidence/quote-match";
import { spansInQuote, supportingParts } from "@/lib/evidence/supporting-part";
import {
  OCR_NOTICE,
  PAGE_UNAVAILABLE,
  type EvidenceAvailable,
} from "@/lib/evidence/types";

export type EvidenceFormat = "pdf" | "docx" | "md" | "txt" | "csv" | "other";

export type Highlight =
  | { kind: "bbox"; boxes: { box: Bbox; supporting: boolean }[] }
  | { kind: "text"; lines: { first: number; last: number } | null }; // `lines` of the original file, when they are known

export type OpenPlan = {
  format: EvidenceFormat;
  page: number | null;
  /** "Page 3", "page unavailable" (never estimated, INV-7), or null for a format that has no pages. */
  pageLabel: string | null;
  /** Where the passage is in a file without pages: "row 3", "rows 3 to 9", "line 12". */
  placeLabel: string | null;
  /** The parts of the quote that back the sentence the reader came from. Empty: no part stands out, so all of it is marked. */
  supporting: TextRange[];
  highlight: Highlight;
  ocrNotice: string | null;
  /** Screen-reader name for the citation link and the viewer. */
  accessibleName: string;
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

export function pageLabel(page: number | null | undefined, paged = true): string | null {
  if (typeof page === "number" && Number.isInteger(page) && page > 0) return `Page ${page}`;
  return paged ? PAGE_UNAVAILABLE : null;
}

export function citationAccessibleName(sourceName: string, page: number | null | undefined, label?: string): string {
  const where = pageLabel(page, hasPages(sourceName))?.toLowerCase();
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
  const page = typeof ev.page === "number" && ev.page > 0 ? ev.page : null;
  const ocr = ev.ocr || ev.spans.some((s) => s.ocr);
  const supporting = claim ? supportingParts(claim, ev.quote) : [];
  // The blocks that hold those parts, or all blocks when no part stands out or the blocks do not add up to the quote.
  const inQuote = supporting.length > 0 ? spansInQuote(ev.quote, ev.spans) : null;
  const spans = ev.spans.filter((_, i) => !inQuote || supporting.some((p) => p.start < inQuote[i].end && p.end > inQuote[i].start));
  const lines = extent(spans.flatMap((s) => [s.lineStart, s.lineEnd]));
  const rows = extent(spans.map((s) => s.rowNumber));
  let highlight: Highlight = { kind: "text", lines };

  if (format === "pdf") {
    // OCR text has no trustworthy geometry: never draw a box for it, match the quote instead.
    const boxes = ocr
      ? []
      : ev.spans
          .filter((s) => !s.ocr && s.page === page && isValidBbox(s.bbox))
          .map((s) => ({ box: s.bbox as Bbox, supporting: spans.includes(s) }));
    if (page !== null && boxes.length) highlight = { kind: "bbox", boxes };
  }
  const [unit, place] = rows ? ["row", rows] : ["line", lines];

  return {
    format,
    page,
    pageLabel: pageLabel(page, format === "pdf" || format === "other"),
    placeLabel: place && (place.first === place.last ? `${unit} ${place.first}` : `${unit}s ${place.first} to ${place.last}`),
    supporting,
    highlight,
    ocrNotice: ocr ? (ev.ocrNotice ?? OCR_NOTICE) : null,
    accessibleName: citationAccessibleName(ev.sourceName, page, ev.label),
  };
}

/** The version that was cited: without it the route serves the current one, and quotes and highlight boxes stop matching. */
export function citedFileUrl({ sourceId, versionNumber }: Pick<EvidenceAvailable, "sourceId" | "versionNumber">) {
  return `/api/files/${sourceId}/view${versionNumber === null ? "" : `?version=${versionNumber}`}`;
}
