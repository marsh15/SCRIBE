import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { Excerpt, isTable, PassageText } from "@/components/passage-text";
import type { EvidenceAvailable } from "@/lib/evidence/types";

const text = (html: string) => html.replace(/<[^>]+>/g, "").replaceAll("&#x27;", "'");
const marks = (html: string) => [...html.matchAll(/<mark[^>]*>(.*?)<\/mark>/g)].map(([, inside]) => inside);
const passage = (quote: string, headingPath: string[] = []) => ({ quote, headingPath, spans: [] }) as unknown as EvidenceAvailable;

const ROWS = "Table: benefits.csv · Row 5 · benefit: Gym pass · cap: 300\nTable: benefits.csv · Row 6 · benefit: Bicycle lease · cap: 1500";

it("shows a table passage as rows and keeps every character of what is stored", () => {
  expect(isTable(ROWS)).toBe(true);
  expect(isTable("Row 6 of the table says 1500.")).toBe(false);
  const html = renderToStaticMarkup(<PassageText text={ROWS} parts={[{ start: ROWS.indexOf("Bicycle"), end: ROWS.length }]} />);
  expect(text(html)).toBe(ROWS);
  expect(marks(html)).toEqual(["Bicycle lease", "1500"]);
});

it("marks the parts that decide and leaves the rest of the passage as it is", () => {
  const quote = "One. Two. Three. Four.";
  const html = renderToStaticMarkup(<PassageText text={quote} parts={[{ start: 5, end: 9 }, { start: 17, end: 22 }]} />);
  expect(text(html)).toBe(quote);
  expect(marks(html)).toEqual(["Two.", "Four."]);
});

it("begins an excerpt shortly before the words that decide, and does not repeat its heading", () => {
  const long = `${"The policy is long and says many other things first. ".repeat(8)}Unused days lapse.`;
  const start = long.indexOf("Unused");
  const late = text(renderToStaticMarkup(<Excerpt passage={passage(long)} parts={[{ start, end: long.length }]} />));
  expect(late.startsWith("… ")).toBe(true);
  expect(late.endsWith("Unused days lapse.")).toBe(true);
  expect(late.length).toBeLessThan(130);

  const headed = "5. Leave\n\nAnnual leave follows the policy."; // as the engine stores it
  expect(text(renderToStaticMarkup(<Excerpt passage={passage(headed, ["5. Leave"])} parts={[]} />)).trim()).toBe("Annual leave follows the policy.");
});

it("does not take the first words of a passage for its heading, and never cuts into the words that decide", () => {
  const shown = (quote: string, decides: string, headings: string[] = []) => {
    const start = quote.indexOf(decides);
    const html = renderToStaticMarkup(<Excerpt passage={passage(quote, headings)} parts={[{ start, end: start + decides.length }]} />);
    return { text: text(html), marks: marks(html) };
  };
  const refunds = "Refunds are paid within 14 days of the request.";
  expect(shown(refunds, refunds, ["Terms", "Refunds"])).toEqual({ text: refunds, marks: [refunds] });
  expect(shown("Refunds", "Refunds", ["Refunds"]).text).toBe("Refunds"); // nothing but its heading
  const behindAnAddress = `See https://example.com/${"x".repeat(120)}/notice\nNotice period: 30 days.`;
  expect(shown(behindAnAddress, "Notice period: 30 days.")).toEqual({ text: "… Notice period: 30 days.", marks: ["Notice period: 30 days."] });
});
