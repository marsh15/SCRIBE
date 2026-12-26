// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

vi.mock("@/lib/env", () => ({ env: { RETRIEVAL_ENGINE: "python" }, requireEnv: () => "x" }));

import { RetrievalDetails, RAGInspector } from "@/components/rag-inspector";
import { buildPythonToolResult } from "@/lib/python-retrieval";
import type { RagRetrievalMeta, RagToolChunk } from "@/lib/rag-types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
(globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
  observe() {}
  unobserve() {}
  disconnect() {}
};

const retrieval: RagRetrievalMeta = {
  engine: "python",
  profile: "hybrid-rerank",
  configHash: "abcdef1234567890",
  degraded: ["rerank_unavailable"],
  stageMs: { dense: 12, lexical_plus_embed_wait: 30, fusion: 1, rerank: 9, pack: 2 },
  counts: { dense: 40, lexical: 40, fused: 55, reranked: 10, returned: 1 },
};
const chunk: RagToolChunk = {
  rank: 1, documentId: 0, fileId: 7, fileName: "Handbook.pdf", fileType: "", chunkIndex: 0,
  similarity: 0, metadata: null, contentPreview: "x", content: "x", section: "Leave policy",
  selected: true, stageRanks: { dense: 2, lexical: 1, fused: 1, reranked: null },
};

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  vi.unstubAllGlobals();
});

function mount(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}

it("renders stage timeline, candidate ranks, profile, hash and degraded badge", () => {
  const el = mount(<RetrievalDetails retrieval={retrieval} chunks={[chunk]} />);
  for (const s of ["dense", "lexical", "fused", "reranked", "selected"]) {
    expect(el.querySelector(`[data-testid="stage-${s}"]`)).not.toBeNull();
  }
  expect(el.querySelector('[data-testid="stage-dense"]')!.textContent).toContain("12ms");
  expect(el.querySelector('[data-testid="stage-lexical"]')!.textContent).toContain("30ms");
  expect(el.querySelector('[data-testid="stage-fused"]')!.textContent).toContain("1ms");
  expect(el.querySelector('[data-testid="stage-reranked"]')!.textContent).toContain("9ms");
  expect(el.querySelector('[data-testid="stage-selected"]')!.textContent).toContain("2ms");
  expect(el.textContent).toContain("hybrid-rerank");
  expect(el.textContent).toContain("cfg abcdef12");
  expect(el.querySelector('[data-testid="degraded-badge"]')!.textContent).toContain("rerank_unavailable");
  const cells = Array.from(el.querySelectorAll("tbody td")).map((c) => c.textContent);
  expect(cells).toContain("Handbook.pdf" + "Leave policy");
  expect(el.textContent).toContain("yes");
});

it("shows no degraded badge for a clean result", () => {
  const el = mount(<RetrievalDetails retrieval={{ ...retrieval, degraded: [] }} chunks={[]} />);
  expect(el.querySelector('[data-testid="degraded-badge"]')).toBeNull();
});

it("shows the search unavailable alert from a stored tool result", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ trace: null }))));
  const messages = [
    {
      id: "m1", role: "assistant",
      parts: [{
        type: "tool-invocation", toolName: "searchKnowledgeBase", toolCallId: "t",
        result: {
          type: "rag_search_result", query: "q", status: "unavailable", message: "Search unavailable.",
          context: "", timings: { embeddingMs: 0, retrievalMs: 0, totalMs: 0 }, topK: 0, threshold: 0, chunks: [],
        },
      }],
    },
  ] as never;
  const el = mount(<RAGInspector messages={messages} status="ready" />);
  expect(el.querySelector('[role="alert"]')!.textContent).toContain("Search unavailable");
});

it("says in words why the sources may not answer, and lists what came closest instead of claiming that it was read", () => {
  const insufficient = buildPythonToolResult("q", {
    profile: "hybrid-rrf-rerank",
    candidates: ["Leave policy", null].map((heading_text, i) => ({
      rank: i + 1, chunk_id: `c${i}`, doc_name: "Handbook.pdf", source_id: 7, content: `Passage text ${i}`, heading_text,
    })),
    context: { entries: [{ chunk_id: "c0", text: "Passage text 0", doc_name: "Handbook.pdf", source_id: 7, label: "E1", evidence_item_id: "i1" }] },
    answerability: { state: "INSUFFICIENT_EVIDENCE", reason: "below_tau", top_rerank_score: 0.1, tau: 0.654, tau_calibrated: true },
    evidence: { bundle_id: "b", next_label: 2, items: [{ id: "i1", label: "E1", source_id: 7, source_name: "Handbook.pdf" }] },
  }, 1);
  const found = { ...insufficient, status: "retrieved", answerability: { ...insufficient.answerability, state: "ANSWERABLE", reason: "ok" } };
  const answer = (...outputs: unknown[]) => [{
    id: "a1", role: "assistant", parts: [
      ...outputs.map((output, i) => ({ type: "tool-searchKnowledgeBase", toolCallId: `t${i}`, state: "output-available", input: {}, output })),
      { type: "text", text: "Your documents do not contain enough information to answer this." },
    ],
  }] as never;
  const el = mount(<RAGInspector messages={answer(insufficient)} status="ready" />);
  const passages = () => [...el.querySelectorAll('[aria-labelledby="passages-heading"] li')].map((li) => li.textContent);
  expect(el.querySelector('[role="note"]')?.textContent).toBe(
    "Your sources may not answer thisThe passages that came closest are listed below. None is close enough to answer from.",
  );
  expect(passages()).toEqual(["Handbook.pdf#1Leave policyPassage text 0", "Handbook.pdf#2Passage text 1"]);
  expect(el.textContent).not.toContain("Read but not cited");
  expect(el.textContent).not.toContain("p1"); // the engine does not number the passages of a file

  // One search of an answer that finds nothing says little when another one did.
  act(() => root!.render(<RAGInspector messages={answer(found, insufficient)} status="ready" />));
  expect(el.querySelector('[role="note"]')).toBeNull();
});

it("says what is really happening to the question, from the messages themselves", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ trace: null }))));
  const question = { id: "u1", role: "user", parts: [{ type: "text", text: "q" }] };
  const answer = (part: Record<string, unknown>) => ({
    id: "a1", role: "assistant", parts: [{ type: "tool-searchKnowledgeBase", toolCallId: "t", ...part }],
  });
  const output = { type: "rag_search_result", query: "q", status: "ok", context: "", timings: { embeddingMs: 0, retrievalMs: 0, totalMs: 0 }, topK: 0, threshold: 0, chunks: [] };
  const el = mount(<RAGInspector messages={[question] as never} status="submitted" />);
  expect(el.textContent).toContain("Reading the question");
  act(() => root!.render(<RAGInspector messages={[question, answer({ state: "input-available", input: {} })] as never} status="streaming" />));
  expect(el.textContent).toContain("Searching your sources");
  act(() => root!.render(<RAGInspector messages={[question, answer({ state: "output-available", input: {}, output })] as never} status="streaming" />));
  expect(el.textContent).toContain("Writing the answer");
  act(() => root!.render(<RAGInspector messages={[question, answer({ state: "output-available", input: {}, output })] as never} status="ready" />));
  expect(el.textContent).not.toContain("Writing the answer");
});

it("does not promise a judge result for an answer that no judge will read", () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ trace: null }))));
  const messages = [{
    id: "m1", role: "assistant",
    parts: [{
      type: "tool-searchKnowledgeBase", toolCallId: "t", state: "output-available", input: {},
      output: { type: "rag_search_result", query: "q", status: "ok", context: "c", timings: { embeddingMs: 0, retrievalMs: 0, totalMs: 0 }, topK: 0, threshold: 0, retrieval, chunks: [chunk] },
    }],
  }] as never;
  expect(mount(<RAGInspector messages={messages} status="ready" />).textContent).not.toContain("Evaluation pending");
});

it("asks for the stored trace of a legacy answer, and never for one of the Python engine, which has none", async () => {
  const fetched = vi.fn(async (_url: string) => new Response(JSON.stringify({ trace: null })));
  vi.stubGlobal("fetch", fetched);
  const answer = (engine: string) => [{
    id: "m1", role: "assistant",
    parts: [{
      type: "tool-searchKnowledgeBase", toolCallId: "t", state: "output-available", input: {},
      output: { type: "rag_search_result", query: "q", status: "ok", context: "c", timings: { embeddingMs: 0, retrievalMs: 0, totalMs: 0 }, topK: 0, threshold: 0, engine, chunks: [chunk] },
    }],
  }] as never;
  mount(<RAGInspector messages={[]} status="ready" chatId="c1" />);
  await act(async () => root!.render(<RAGInspector messages={answer("python")} status="ready" chatId="c1" />));
  expect(fetched).not.toHaveBeenCalled();
  await act(async () => root!.render(<RAGInspector messages={answer("legacy")} status="ready" chatId="c1" />));
  expect(fetched.mock.calls.map(([url]) => url)).toEqual(["/api/rag/latest?chatId=c1"]);
});

it("counts and lists as cited only what the answer cites, and keeps the rest apart", async () => {
  const fetched = vi.fn(async (_url: string) => new Response(JSON.stringify({ trace: null, sourceDeleted: true })));
  vi.stubGlobal("fetch", fetched);
  const item = (label: string, sourceName: string, pageStart: number | null = null, headingPath: string[] = [], pageEnd = pageStart) => ({ id: `item-${label}`, label, sourceName, pageStart, pageEnd, headingPath });
  const items = [
    item("E1", "handbook.md"), item("E2", "notes.txt"), item("E3", "prices.csv"),
    item("E4", "lease.pdf", 2), item("E5", "lease.pdf", 2), item("E6", "lease.pdf", 3, [], 4), item("E7", "notes.txt"),
    item("E8", "handbook.md", null, ["Handbook", "Notice period"]), item("E9", "handbook.md", null, ["Handbook", "Leave"]),
  ];
  const messages = (text: string) => [
    { id: "u1", role: "user", parts: [{ type: "text", text: "q" }] },
    {
      id: "a1", role: "assistant",
      parts: [
        {
          type: "tool-searchKnowledgeBase", toolCallId: "t", state: "output-available", input: {},
          output: {
            type: "rag_search_result", query: "q", status: "ok", context: "c", timings: { embeddingMs: 0, retrievalMs: 0, totalMs: 0 }, topK: 0, threshold: 0,
            retrieval, chunks: [chunk], evidence: { bundleId: "b", items },
          },
        },
        { type: "text", text },
      ],
    },
  ] as never;
  const el = mount(<RAGInspector messages={messages("Thirty days [E1]. Taxis up to 40 euros [E3].")} status="ready" />);
  const cited = () => [...el.querySelectorAll('ol[aria-label="Exhibits cited in the latest answer"] li p[title]')].map((p) => p.textContent);
  const others = () => [...el.querySelectorAll('ul[aria-label="Passages that were read but not cited"] > li')].map((file) => ({
    [file.querySelector("p")!.textContent!]: [...file.querySelectorAll("li")].map((place) => place.textContent),
  }));
  const passagesLoaded = () => fetched.mock.calls.map(([url]) => url).filter((url) => url.startsWith("/api/evidence/"));
  expect(el.querySelector('[role="status"]')?.textContent).toBe("2 cited in the latest answer");
  expect(cited()).toEqual(["handbook.md", "prices.csv"]);
  // Like the index of a book: each file once, and under it its pages, or its sections when it has no pages. It is folded away,
  // and because a search can read 80 passages, none of them is loaded before it is opened.
  expect(others()).toEqual([
    { "notes.txt": ["[E2][E7]"] },
    { "lease.pdf": ["Page 2[E4][E5]", "Pages 3 to 4[E6]"] },
    { "handbook.md": ["Notice period[E8]", "Leave[E9]"] },
  ]);
  expect([...el.querySelectorAll("summary")].map((s) => s.textContent)).toContain("Read but not cited7 passages");
  expect(el.querySelector<HTMLDetailsElement>("details:has(ul)")?.open).toBe(false);
  expect(passagesLoaded()).toEqual(["/api/evidence/item-E1", "/api/evidence/item-E3"]);
  expect(el.querySelector('[data-evidence-item="item-E6"]')?.getAttribute("aria-label")).toBe("Citation E6: lease.pdf, pages 3 to 4");

  await act(async () => root!.render(<RAGInspector messages={messages("Your sources do not say.")} status="ready" />));
  expect(el.querySelector('[role="status"]')?.textContent).toBe("");
  expect(cited()).toEqual([]);
  expect(others()).toEqual([
    { "handbook.md": ["[E1]", "Notice period[E8]", "Leave[E9]"] },
    { "notes.txt": ["[E2][E7]"] },
    { "prices.csv": ["[E3]"] },
    { "lease.pdf": ["Page 2[E4][E5]", "Pages 3 to 4[E6]"] },
  ]);
  expect(passagesLoaded()).toHaveLength(2);
});
