// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { saveFirstQuestion, takeFirstQuestion } from "@/lib/chat/first-question";

afterEach(() => vi.restoreAllMocks());

it("hands a question over exactly once, to its own chat only", () => {
  saveFirstQuestion("c1", "What is the notice period?");
  expect(takeFirstQuestion("c2")).toBeNull();
  expect(takeFirstQuestion("c1")).toBe("What is the notice period?");
  expect(takeFirstQuestion("c1")).toBeNull();
});

it("still works when the browser blocks storage", () => {
  const blocked = () => {
    throw new DOMException("denied", "SecurityError");
  };
  vi.spyOn(Storage.prototype, "setItem").mockImplementation(blocked);
  vi.spyOn(Storage.prototype, "getItem").mockImplementation(blocked);
  saveFirstQuestion("c1", "hello");
  expect(takeFirstQuestion("c1")).toBe("hello");
  expect(takeFirstQuestion("c1")).toBeNull();
});
