import { expect, it } from "vitest";
import { beginning, preview } from "@/lib/text";

it("cuts a text to a length, but never an emoji in half", () => {
  expect(beginning("Notice period", 6)).toBe("Notice");
  expect(beginning("Notice", 50)).toBe("Notice");
  expect(beginning("Go 🚀!", 4)).toBe("Go ");
  expect(beginning("Go 🚀!", 5)).toBe("Go 🚀");
});

it("shows a passage as one line, with dots where it goes on", () => {
  expect(preview("  Leave\n\npolicy  ")).toBe("Leave policy");
  expect(preview("🚀".repeat(10), 12)).toBe(`${"🚀".repeat(4)}...`);
});
