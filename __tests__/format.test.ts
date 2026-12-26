import { describe, expect, it } from "vitest";
import { count, fileSize, shortQuestion } from "@/lib/format";

describe("shortQuestion", () => {
  it("ends a title that was cut after 50 characters at a whole word, without the comma before it", () => {
    const stored = "How many days of annual leave does a new joiner get, and what else?".slice(0, 50);
    expect(stored).toBe("How many days of annual leave does a new joiner ge");
    expect(shortQuestion(stored)).toBe("How many days of annual leave does a new joiner…");
    expect(shortQuestion("Which obligations and which deadlines are set, and for whom?".slice(0, 50))).toBe("Which obligations and which deadlines are set…");
  });

  it("leaves a title alone that was not cut", () => {
    expect(shortQuestion("Refund policy")).toBe("Refund policy");
    expect(shortQuestion("How long is the notice period for a senior driver?")).toBe("How long is the notice period for a senior driver?");
    expect(shortQuestion("")).toBe("Untitled question");
  });

  it("keeps a long word without a space whole", () => {
    expect(shortQuestion("x".repeat(50))).toBe(`${"x".repeat(50)}…`);
  });
});

it("writes sizes and amounts as people do", () => {
  expect([840, 12_698, 3_250_586].map(fileSize)).toEqual(["840 B", "12.4 KB", "3.1 MB"]);
  expect([count(1, "file"), count(0, "file"), count(12, "source")]).toEqual(["1 file", "0 files", "12 sources"]);
});
