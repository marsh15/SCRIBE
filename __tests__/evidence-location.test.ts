import { describe, expect, it } from "vitest";
import { bboxToViewportRect, normalizeRotation } from "@/lib/evidence/geometry";
import {
  findLineRange,
  findQuoteInTextItems,
  findQuoteRange,
  splitAroundQuote,
  splitAtPassage,
} from "@/lib/evidence/quote-match";
import { citationAccessibleName, detectFormat, pageLabel, planOpen } from "@/lib/evidence/open-plan";
import type { EvidenceAvailable } from "@/lib/evidence/types";

describe("bboxToViewportRect", () => {
  const g = { pageWidth: 600, pageHeight: 800, scale: 2 };
  it("scales top-left-origin points to pixels", () => {
    expect(bboxToViewportRect([10, 20, 110, 40], g)).toEqual({ left: 20, top: 40, width: 200, height: 40 });
  });
  it("rotates 90/180/270 clockwise within the page frame", () => {
    const b = [10, 20, 110, 40] as const;
    expect(bboxToViewportRect(b, { ...g, scale: 1, rotation: 90 })).toEqual({ left: 760, top: 10, width: 20, height: 100 });
    expect(bboxToViewportRect(b, { ...g, scale: 1, rotation: 180 })).toEqual({ left: 490, top: 760, width: 100, height: 20 });
    expect(bboxToViewportRect(b, { ...g, scale: 1, rotation: 270 })).toEqual({ left: 20, top: 490, width: 20, height: 100 });
    expect(bboxToViewportRect(b, { ...g, scale: 1, rotation: -90 })).toEqual(bboxToViewportRect(b, { ...g, scale: 1, rotation: 270 }));
    expect(normalizeRotation(450)).toBe(90);
  });
  it("refuses degenerate input instead of guessing", () => {
    expect(bboxToViewportRect([10, 20, 5, 40], g)).toBeNull();
    expect(bboxToViewportRect([10, 20, 110, 40], { ...g, scale: 0 })).toBeNull();
    expect(bboxToViewportRect([10, 20, 110, NaN], g)).toBeNull();
    expect(bboxToViewportRect([10, 20, 110, 40], { ...g, pageWidth: 0 })).toBeNull();
  });
});

describe("quote matching", () => {
  it("keeps offsets correct after a character whose lower-case form is longer (U+0130)", () => {
    const text = "\u0130stanbul is big";
    const r = findQuoteRange(text, "big");
    expect(r).toEqual({ start: 12, end: 15 });
    expect(text.slice(r!.start, r!.end)).toBe("big");
    expect(splitAroundQuote(text, "is big")).toEqual(["\u0130stanbul ", "is big", ""]);
  });
  it("matches across wrapped lines, indentation and typographic quotes, and maps back to original offsets", () => {
    const text = "Intro.\n  Employees   get\n\t20 days of “paid” leave.\nMore.";
    const r = findQuoteRange(text, 'employees get 20 days of "paid" leave');
    expect(r).not.toBeNull();
    expect(text.slice(r!.start, r!.end)).toBe("Employees   get\n\t20 days of “paid” leave");
  });
  it("splits markdown/plain text around the quote and returns null when absent", () => {
    expect(splitAroundQuote("# H\n\nThe quick  brown fox.", "quick brown")).toEqual(["# H\n\nThe ", "quick  brown", " fox."]);
    expect(splitAroundQuote("nothing here", "quick brown")).toBeNull();
    expect(findQuoteRange("abc", "   ")).toBeNull();
  });
  it("finds the quote in pdf.js text items (text-match fallback)", () => {
    const items = [{ str: "Warsaw on-time" }, { str: "delivery was" }, { str: "" }, { str: "97.2% in Q3" }, { str: "Other" }];
    expect(findQuoteInTextItems(items, "on-time delivery was 97.2%")).toEqual([0, 1, 3]);
    expect(findQuoteInTextItems(items, "missing text")).toEqual([]);
  });
  it("finds the lines of a passage, whatever ends them", () => {
    const text = "one\r\ntwo\nthree\rfour";
    const lines = (first: number, last: number) => {
      const r = findLineRange(text, first, last);
      return r && text.slice(r.start, r.end);
    };
    expect([lines(1, 1), lines(2, 3), lines(4, 4), lines(3, 9)]).toEqual(["one", "two\nthree", "four", "three\rfour"]);
    expect([lines(5, 5), lines(0, 1), lines(3, 2)]).toEqual([null, null, null]);
    expect(findLineRange("one\n", 2, 2)).toBeNull();
  });
  it("marks the cited row of a CSV that has no header row", () => {
    const csv = "HQ,Rotterdam,open\nD-LYS,Lyon,closed\nD-MIL,Milan,open\n";
    // row 2 used to open at Milan: the first record was always skipped as a header
    expect(splitAtPassage(csv, "Table: offices.csv · Row 2 · column_1: D-LYS", { first: 2, last: 2 })).toEqual([
      "HQ,Rotterdam,open\n", "D-LYS,Lyon,closed", "\nD-MIL,Milan,open\n",
    ]);
  });
  it("marks the exact words inside the cited lines, not an earlier copy of them", () => {
    const text = "Fee: 5 EUR.\n\nPremium plan\nFee: 5 EUR. Paid monthly.";
    expect(splitAtPassage(text, "Fee: 5 EUR.", { first: 4, last: 4 })).toEqual(["Fee: 5 EUR.\n\nPremium plan\n", "Fee: 5 EUR.", " Paid monthly."]);
    expect(splitAtPassage(text, "Fee: 5 EUR.", null)?.[0]).toBe("");
  });
  it("marks a list whose markers are not part of the stored passage", () => {
    const text = "# Shutdown\n\n1. Close valve A.\n2. Open valve B.\n\nDone.";
    expect(splitAroundQuote(text, "Close valve A.\n\nOpen valve B.")).toBeNull();
    expect(splitAtPassage(text, "Close valve A.\n\nOpen valve B.", { first: 3, last: 4 })?.[1]).toBe("1. Close valve A.\n2. Open valve B.");
  });
});

const base: EvidenceAvailable = {
  sourceDeleted: false, itemId: "i", label: "E1", sourceId: 1, sourceName: "Handbook.pdf", sourceVersionId: "v",
  versionNumber: 1, mimeType: "application/pdf", quote: "q", headingPath: [], page: 3, ocr: false, ocrNotice: null,
  spans: [{ blockIndex: 0, page: 3, bbox: [1, 2, 3, 4], ocr: false, rowNumber: null, charStart: 0, charEnd: 1, lineStart: null, lineEnd: null }],
};
/** The passage is looked for in the text of the page: nothing says where it stands. */
const WORDS_ONLY = [{ page: 3, text: "q", boxes: [] }];

describe("planOpen", () => {
  it("draws the bbox for a text-layer PDF page", () => {
    const p = planOpen(base);
    expect(p.pages).toEqual([{ page: 3, text: "q", boxes: [{ box: [1, 2, 3, 4], supporting: true }] }]);
    expect(p.pageLabel).toBe("Page 3");
    expect(p.ocrNotice).toBeNull();
  });
  it("never draws a bbox for OCR spans, falls back to text match and shows the notice", () => {
    const p = planOpen({ ...base, ocr: true, spans: [{ ...base.spans[0], ocr: true }] });
    expect(p.pages).toEqual(WORDS_ONLY);
    expect(p.ocrNotice).toBe("OCR text — verify against original");
    // even if one span claims no OCR but the item is OCR, or a bbox slipped through
    expect(planOpen({ ...base, ocr: true }).pages).toEqual(WORDS_ONLY);
    expect(planOpen({ ...base, spans: [{ ...base.spans[0], ocr: true }] }).pages).toEqual(WORDS_ONLY);
  });
  it("falls back to text match when there is no bbox, ignoring boxes that contradict the page of the passage", () => {
    expect(planOpen({ ...base, spans: [{ ...base.spans[0], bbox: null }] }).pages).toEqual(WORDS_ONLY);
    expect(planOpen({ ...base, spans: [{ ...base.spans[0], page: 9 }] }).pages).toEqual(WORDS_ONLY);
    expect(planOpen({ ...base, spans: [] }).pages).toEqual(WORDS_ONLY);
  });
  it("says 'page unavailable' and never estimates a page (INV-7)", () => {
    const p = planOpen({ ...base, page: null });
    expect(p.pageLabel).toBe("page unavailable");
    expect(p.page).toBeNull();
    expect(p.pages).toEqual([]); // no page: no box either
    expect(pageLabel(0)).toBe("page unavailable");
    expect(pageLabel(null)).toBe("page unavailable");
    expect(pageLabel(2.5)).toBe("page unavailable");
    expect(citationAccessibleName("Handbook.pdf", null, "E1")).toBe("Citation E1: Handbook.pdf, page unavailable");
  });
  it("shows no page at all for formats that have none, instead of a page that is 'unavailable'", () => {
    for (const name of ["notes.md", "notes.txt", "prices.csv", "contract.docx"]) {
      const p = planOpen({ ...base, sourceName: name, mimeType: null, page: null, spans: [] });
      expect(p.pageLabel).toBeNull();
      expect(citationAccessibleName(name, null, "E1")).toBe(`Citation E1: ${name}`);
    }
  });
  it("picks the highlight per format", () => {
    const span = { ...base.spans[0], page: null, bbox: null };
    const at = (name: string, spans: Partial<typeof span>[]) =>
      planOpen({ ...base, sourceName: name, mimeType: null, page: null, spans: spans.map((s) => ({ ...span, ...s })) });
    // a passage of several rows is marked and named as a whole, not only its first row
    const csv = at("prices.csv", [{ rowNumber: 12, lineStart: 14, lineEnd: 14 }, { rowNumber: 13, lineStart: 15, lineEnd: 17 }]);
    expect(csv).toMatchObject({ lines: { first: 14, last: 17 }, placeLabel: "rows 12 to 13" });
    expect(at("prices.csv", [{ rowNumber: 12, lineStart: 14, lineEnd: 14 }]).placeLabel).toBe("row 12");
    expect(at("notes.md", [{ lineStart: 3, lineEnd: 3 }]).placeLabel).toBe("line 3");
    expect(planOpen(base).placeLabel).toBeNull();
    for (const [name, mime, fmt] of [["a.md", "text/markdown", "md"], ["a.txt", "text/plain", "txt"],
      ["a.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "docx"]] as const) {
      const p = planOpen({ ...base, sourceName: name, mimeType: mime, page: null, spans: [] });
      expect(p.format).toBe(fmt);
      expect([p.lines, p.pages]).toEqual([null, []]);
    }
    expect(detectFormat(null, "x.PDF")).toBe("pdf");
    expect(detectFormat(null, "x.bin")).toBe("other");
  });
  it("marks what backs the sentence the reader came from, in the quote, on the page and in the file", () => {
    const [heading, fees, term] = ["Terms", "The storage fee is 14 euros a month.", "The notice period is ninety days."];
    const quote = [heading, fees, term].join("\n\n");
    let line = 1;
    const spans = [heading, fees, term].map((text, i) => ({
      blockIndex: i, page: 3, bbox: [i, 10, i + 1, 20] as [number, number, number, number], ocr: false, rowNumber: null,
      charStart: 0, charEnd: text.length, lineStart: (line += 2), lineEnd: line,
    }));
    const claim = "Notice must be given ninety days ahead [E1].";
    const pdf = planOpen({ ...base, quote, spans }, claim);
    expect(pdf.supporting.map((r) => quote.slice(r.start, r.end))).toEqual([term]);
    expect(pdf.pages[0].boxes).toMatchObject([{ supporting: false }, { supporting: false }, { supporting: true }]);
    const text = planOpen({ ...base, sourceName: "terms.md", mimeType: null, page: null, quote, spans }, claim);
    expect(text).toMatchObject({ lines: { first: 7, last: 7 }, placeLabel: "line 7" });

    // opened from the list of exhibits, or when no part stands out: the whole passage
    for (const plan of [planOpen({ ...base, quote, spans }), planOpen({ ...base, quote, spans }, "Etwas ganz anderes.")]) {
      expect(plan.supporting).toEqual([]);
      expect(plan.pages[0].boxes).toMatchObject([{ supporting: true }, { supporting: true }, { supporting: true }]);
    }
    // the stored blocks do not add up to the quote: mark the words, but keep every box
    const odd = planOpen({ ...base, quote, spans: spans.slice(1) }, claim);
    expect(odd.supporting).toHaveLength(1);
    expect(odd.pages[0].boxes).toMatchObject([{ supporting: true }, { supporting: true }]);
  });
  it("opens the page that holds the sentence when a passage runs over a page break", () => {
    // It opened on the first page of the passage, where nothing was marked and the sentence does not stand.
    const blocks = [["Payment", 7], ["Invoices are issued on the first working day.", 7], ["Late payment costs nine percent interest a year.", 8]] as const;
    const quote = blocks.map(([text]) => text).join("\n\n");
    const spans = blocks.map(([text, page], i) => ({ ...base.spans[0], blockIndex: i, page, bbox: [i, 10, i + 1, 20] as [number, number, number, number], charEnd: text.length }));
    const ev = { ...base, page: 7, quote, spans };
    const late = planOpen(ev, "Interest of nine percent a year is due on late payment [E1].");
    expect([late.page, late.pageLabel]).toEqual([8, "Pages 7 to 8"]);
    expect(late.pages).toEqual([
      { page: 7, text: `${blocks[0][0]}\n${blocks[1][0]}`, boxes: [{ box: [0, 10, 1, 20], supporting: false }, { box: [1, 10, 2, 20], supporting: false }] },
      { page: 8, text: blocks[2][0], boxes: [{ box: [2, 10, 3, 20], supporting: true }] },
    ]);
    expect(planOpen(ev, "Invoices are issued on the first working day [E1].").page).toBe(7);
    expect(planOpen(ev).page).toBe(7); // opened as a whole: where it begins
    // read by OCR there are no boxes, but each page is still searched for its own words only
    expect(planOpen({ ...ev, ocr: true }).pages.map((p) => [p.page, p.text, p.boxes])).toEqual([[7, `${blocks[0][0]}\n${blocks[1][0]}`, []], [8, blocks[2][0], []]]);
  });
  it("names the citation for screen readers with source and page", () => {
    expect(citationAccessibleName("Handbook.pdf", 3)).toBe("Open citation: Handbook.pdf, page 3");
    expect(citationAccessibleName("Handbook.pdf", 3, "E1", 4)).toBe("Citation E1: Handbook.pdf, pages 3 to 4");
    expect(citationAccessibleName("Handbook.pdf", 3, "E1", 3)).toBe("Citation E1: Handbook.pdf, page 3");
  });
});
