// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CitedMarkdown } from "@/components/cited-markdown";
import { SourcesContext, type SourceRow } from "@/components/sources-context";
import type { CitationEvidence } from "@/lib/evidence/citations";
import { FLAGS, sourceColours } from "@/lib/source-colour";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the colours of the sources", () => {
  it("never gives two of up to eight sources the same one", () => {
    const flags = [...sourceColours([3, 11, 19, 4, 12, 27, 100, 8]).values()];
    expect(new Set(flags).size).toBe(FLAGS);
    expect(Math.min(...flags)).toBe(1);
    expect(Math.max(...flags)).toBe(FLAGS);
  });

  it("keeps the colours of all others when a source is added", () => {
    const before = sourceColours([3, 11, 19]);
    const after = sourceColours([27, 19, 11, 3]);
    for (const [id, flag] of before) expect(after.get(id)).toBe(flag);
  });
});

it("gives a citation the flag of its own document when two have the same name, and none when the document is gone", () => {
  const files = [{ id: 1, name: "policy.pdf" }, { id: 2, name: "policy.pdf" }] as unknown as SourceRow[];
  const cited = (label: string, sourceId: number): [string, CitationEvidence] => [label, { itemId: label, label, sourceId, sourceName: "policy.pdf", page: 1 }];
  const evidence = new Map([cited("E1", 1), cited("E2", 2), cited("E3", 9)]);
  const sources = { files, loaded: true, error: null, removing: new Set<number>(), refresh: async () => {}, remove: async () => [] };
  act(() =>
    root.render(
      <SourcesContext value={sources}>
        <CitedMarkdown text="Leave is 27 days [E1]. It was 24 days [E2]. It was 20 days before [E3]." evidence={evidence} />
      </SourcesContext>,
    ),
  );
  const flags = sourceColours([1, 2]);
  const shown = [...host.querySelectorAll<HTMLElement>(".answer-prose .cite")].map(({ dataset }) => [dataset.source, dataset.flag]);
  expect(shown).toEqual([["1", String(flags.get(1))], ["2", String(flags.get(2))], ["9", "0"]]);
});
