/**
 * What indexing could not read from a file, in words. The codes come from the parsers (intelligence/src/scribe_ingest) and are
 * stored with the index that was built (index_generations.warnings).
 */
const MAX_CSV_ROWS = 5000; // csv_rows.py, DESIGN D21

const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString("en-US")} ${n === 1 ? one : many}`;

const NOTES: Record<string, (detail: string) => string> = {
  CSV_ROWS_TRUNCATED: (left) =>
    `Only the first ${MAX_CSV_ROWS.toLocaleString("en-US")} rows can be searched. ${count(Number(left), "row was", "rows were")} left out.`,
  PICTURE_PAGES_NOT_READ: (pages) =>
    `${count(Number(pages), "page is a picture", "pages are pictures")} with little text on top. What the pictures show was not read.`,
  ENCODING_GUESSED: (encoding) =>
    `The file does not say how its text is stored, so Scribe read it as ${encoding}. If letters look wrong, save it as UTF-8 and add it again.`,
};

export function describeWarnings(warnings: readonly string[] | null | undefined): string[] {
  return (warnings ?? []).map((warning) => {
    const [code, ...detail] = warning.split(":");
    return NOTES[code]?.(detail.join(":")) ?? "Part of this file could not be read.";
  });
}
