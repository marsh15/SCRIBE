// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { SourcesContext, type SourceRow, type Sources } from "@/components/sources-context";
import { AskEmptyState } from "@/components/workspace/thread";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const show = (statuses: string[], over: Partial<Sources> = {}) => {
  const files = statuses.map((status, id) => ({ id, name: `${id}.pdf`, status }) as SourceRow);
  const value: Sources = { files, loaded: true, error: null, removing: new Set(), refresh: async () => {}, remove: async () => [], ...over };
  act(() => root.render(<SourcesContext value={value}><AskEmptyState prompts={["What changed?"]} onPick={vi.fn()} /></SourcesContext>));
  return host.textContent ?? "";
};

it("points at the step that comes first while no source can be searched", () => {
  expect(show([])).toContain("Add a source first.");
  expect(host.querySelector('a[href="/upload"]')?.textContent).toContain("Add a source");
  expect(host.textContent).not.toContain("What changed?");

  expect(show(["failed", "processing"])).toContain("Your sources are being indexed.");
  expect(show(["failed"])).toContain("None of your sources can be searched.");
});

it("offers questions as soon as one source is ready, and never blocks on a list it does not have", () => {
  expect(show(["ready", "processing"])).toContain("What changed?");
  expect(show([], { loaded: false })).toContain("What changed?");
  expect(show([], { error: "Could not load your sources." })).toContain("What changed?");
});
