import { expect, it } from "vitest";
import { citedFileUrl } from "@/lib/evidence/open-plan";

it("opens the version that was cited, not the current one", () => {
  expect(citedFileUrl({ sourceId: 7, versionNumber: 2 })).toBe("/api/files/7/view?version=2");
});

it("falls back to the current file when the citation has no version", () => {
  expect(citedFileUrl({ sourceId: 7, versionNumber: null })).toBe("/api/files/7/view");
});
