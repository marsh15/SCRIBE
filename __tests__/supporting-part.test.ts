import { describe, expect, it } from "vitest";
import { spansInQuote, supportingParts } from "@/lib/evidence/supporting-part";

const parts = (claim: string, quote: string) => supportingParts(claim, quote).map((r) => quote.slice(r.start, r.end));

const LEAVE = [
  "2. Annual leave",
  "2.1 Full-time employees are entitled to 27 working days of annual leave per calendar year. This entitlement is in addition to public holidays.",
  "2.2 During the first 12 months of employment, leave accrues at 2.25 days per completed month. Leave accrued during probation may be taken only with the written agreement of the line manager.",
  "2.3 Up to 8 unused days may be carried over and must be taken by 30 June of the following year. Days not taken by that date lapse without compensation.",
].join("\n\n");
const INVOICE = "Invoice 2026-0417\n\n| Item | Qty | Amount |\n| Pallet storage, March | 120 | 492.00 |\n| Weekend handling | 16 | 56.00 |\n\nPayment terms: 14 days net. 2% discount if paid within 7 days. Bank: IBAN DE89 3704 0044 0532 0130 00\n\nPlease quote the invoice number with your payment.";
const OFFICES = ["Row 5 · column_1: D-LYS · column_2: Lyon · column_5: Sophie Marchand", "Row 6 · column_1: D-MIL · column_2: Milan · column_5: Giulia Ferrara", "Row 7 · column_1: D-WAW · column_2: Warsaw · column_5: Piotr Nowak"]
  .map((row) => `Table: offices.csv · ${row}`).join("\n\n");

describe("the part of a passage that a sentence rests on", () => {
  it("finds the sentence, the table row or the CSV row", () => {
    expect(parts("Full-time staff get 27 working days of annual leave a year [E1].", LEAVE)).toEqual([
      "2.1 Full-time employees are entitled to 27 working days of annual leave per calendar year.",
    ]);
    expect(parts("Unused days can be carried over, but only 8 of them, until 30 June [E1].", LEAVE)).toEqual([
      "2.3 Up to 8 unused days may be carried over and must be taken by 30 June of the following year.",
    ]);
    expect(parts("The bank account is DE89 3704 0044 0532 0130 00 [E2].", INVOICE).join()).toContain("IBAN DE89 3704 0044 0532 0130 00");
    expect(parts("Weekend handling costs 56.00 [E2].", INVOICE)).toEqual(["| Weekend handling | 16 | 56.00 |"]);
    expect(parts("Sophie Marchand manages Lyon [E1].", OFFICES)).toEqual([OFFICES.split("\n\n")[0]]);
  });

  it("finds two parts when the sentence joins two facts, in the order of the passage", () => {
    expect(parts("Leave accrues at 2.25 days a month at first, and unused days lapse without compensation [E1].", LEAVE)).toEqual([
      "2.2 During the first 12 months of employment, leave accrues at 2.25 days per completed month.",
      "Days not taken by that date lapse without compensation.",
    ]);
  });

  it("does not guess: then the whole passage stays marked", () => {
    expect(parts("Der Urlaub beträgt siebenundzwanzig Tage [E1].", LEAVE)).toEqual([]); // another language
    expect(parts("The policy covers this topic [E1].", LEAVE)).toEqual([]); // nothing in common
    expect(parts("Employees get 27 days [E1].", "Employees get 27 days of leave.")).toEqual([]); // one sentence only
    expect(parts("", LEAVE)).toEqual([]);
  });

  it("reads a passage with thousands of quotes at once", () => {
    const start = performance.now();
    parts("Leave is 25 days.", `Leave is 25 days.${"'".repeat(30_000)}x. Sick pay is separate.`);
    expect(performance.now() - start).toBeLessThan(300);
  });

  it("marks whole parts and never a range outside the passage", () => {
    for (const quote of [LEAVE, INVOICE, OFFICES]) {
      for (const claim of [quote, quote.slice(0, 80), quote.slice(-80)]) {
        for (const { start, end } of supportingParts(claim, quote)) {
          expect(start).toBeGreaterThanOrEqual(0);
          expect(end).toBeGreaterThan(start);
          expect(end).toBeLessThanOrEqual(quote.length);
          expect(quote.slice(start, end)).toBe(quote.slice(start, end).trim());
        }
      }
    }
  });
});

describe("where the blocks of a passage are in its text", () => {
  const span = (charStart: number, charEnd: number) => ({ charStart, charEnd });
  it("follows the blocks one after the other", () => {
    const quote = "Title\n\nFirst part.\nSecond row";
    const ranges = spansInQuote(quote, [span(0, 5), span(10, 21), span(30, 40)])!;
    expect(ranges.map((r) => quote.slice(r.start, r.end))).toEqual(["Title", "First part.", "Second row"]);
  });
  it("counts characters like the database does, not like JavaScript", () => {
    const quote = "Price 🙂 list\n\nNext";
    expect(spansInQuote(quote, [span(0, 12), span(0, 4)])!.map((r) => quote.slice(r.start, r.end))).toEqual(["Price 🙂 list", "Next"]);
  });
  it("gives up when the text is not simply the blocks", () => {
    expect(spansInQuote("abc def", [span(0, 3)])).toBeNull();
    expect(spansInQuote("abc", [{ charStart: null, charEnd: null }])).toBeNull();
  });
});
