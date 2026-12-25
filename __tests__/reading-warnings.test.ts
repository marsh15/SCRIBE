import { expect, it } from "vitest";
import { describeWarnings } from "@/lib/ingestion/reading-warnings";

it("says in words what could not be read", () => {
  expect(describeWarnings(["CSV_ROWS_TRUNCATED:2310"])).toEqual([
    "Only the first 5,000 rows can be searched. 2,310 rows were left out.",
  ]);
  expect(describeWarnings(["CSV_ROWS_TRUNCATED:1", "PICTURE_PAGES_NOT_READ:1"])).toEqual([
    "Only the first 5,000 rows can be searched. 1 row was left out.",
    "1 page is a picture with little text on top. What the pictures show was not read.",
  ]);
  expect(describeWarnings(["ENCODING_GUESSED:shift_jis"])[0]).toContain("Scribe read it as shift_jis");
});

it("never hides a warning it does not know, and is quiet without one", () => {
  expect(describeWarnings(["SOMETHING_NEW:3"])).toEqual(["Part of this file could not be read."]);
  expect(describeWarnings([])).toEqual([]);
  expect(describeWarnings(undefined)).toEqual([]);
});
