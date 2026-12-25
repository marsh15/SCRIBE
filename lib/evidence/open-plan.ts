import { isValidBbox, type Bbox } from "@/lib/evidence/geometry";
import {
  OCR_NOTICE,
  PAGE_UNAVAILABLE,
  type EvidenceAvailable,
} from "@/lib/evidence/types";

export type EvidenceFormat = "pdf" | "docx" | "md" | "txt" | "csv" | "other";

export type Highlight =
  | { kind: "bbox"; boxes: Bbox[] }
  | { kind: "text" } // match the quote inside the rendered text
  | { kind: "csv-row"; rowNumber: number }
  | { kind: "none" };

export type OpenPlan = {
  format: EvidenceFormat;
  page: number | null;
  /** "Page 3", "page unavailable" (never estimated, INV-7), or null for a format that has no pages. */
  pageLabel: string | null;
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

export function planOpen(ev: EvidenceAvailable): OpenPlan {
  const format = detectFormat(ev.mimeType, ev.sourceName);
  const page = typeof ev.page === "number" && ev.page > 0 ? ev.page : null;
  const ocr = ev.ocr || ev.spans.some((s) => s.ocr);
  let highlight: Highlight = { kind: "text" };

  if (format === "pdf") {
    // OCR text has no trustworthy geometry: never draw a box for it, match the quote instead.
    const boxes = ocr
      ? []
      : ev.spans
          .filter((s) => !s.ocr && s.page === page && isValidBbox(s.bbox))
          .map((s) => s.bbox as Bbox);
    highlight = page !== null && boxes.length ? { kind: "bbox", boxes } : { kind: "text" };
  } else if (format === "csv") {
    const row = ev.spans.find((s) => s.rowNumber !== null)?.rowNumber ?? null;
    highlight = row !== null ? { kind: "csv-row", rowNumber: row } : { kind: "text" };
  }

  return {
    format,
    page,
    pageLabel: pageLabel(page, format === "pdf" || format === "other"),
    highlight,
    ocrNotice: ocr ? (ev.ocrNotice ?? OCR_NOTICE) : null,
    accessibleName: citationAccessibleName(ev.sourceName, page, ev.label),
  };
}

/** The version that was cited: without it the route serves the current one, and quotes and highlight boxes stop matching. */
export function citedFileUrl({ sourceId, versionNumber }: Pick<EvidenceAvailable, "sourceId" | "versionNumber">) {
  return `/api/files/${sourceId}/view${versionNumber === null ? "" : `?version=${versionNumber}`}`;
}
