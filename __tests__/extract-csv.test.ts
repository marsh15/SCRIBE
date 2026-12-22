import { expect, it, vi } from "vitest";

// pdf-parse 1.1.1 opens a sample file when it is imported outside CommonJS; this test only covers CSV.
vi.mock("pdf-parse", () => ({ default: vi.fn() }));

import { extractTextFromBuffer } from "@/lib/ingestion/extract";

it("extracts CSV cells, honouring quotes and skipping blank lines", async () => {
  const { extractedText } = await extractTextFromBuffer({
    buffer: Buffer.from('name,note\n\n"Rao, A.","said ""hi"""\n'),
    fileName: "people.csv",
    mimeType: "text/csv",
  });
  expect(extractedText).toBe('name note\nRao, A. said "hi"');
});
