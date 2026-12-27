import { parseJsonEventStream, readUIMessageStream, uiMessageChunkSchema, type UIMessage, type UIMessageChunk } from "ai";
import { MockLanguageModelV3, simulateReadableStream } from "ai/test";
import { beforeEach, expect, it, vi } from "vitest";

// Runs the real /api/chat route and the real AI SDK against a scripted model: only the database, auth and search are fake.
const S = vi.hoisted(() => ({
  model: undefined as unknown,
  engine: "legacy",
  searches: [] as Array<Record<string, unknown> | null>, // what the Python service answers, in order; null = it is down
  written: [] as string[], // what the batches change, in their order
  checked: [] as unknown[], // the answers that the Python service is asked to check
  inserted: [] as Array<Record<string, unknown>>,
  usage: [] as Array<{ metric: string; quantity: number }>,
  background: [] as Promise<unknown>[],
  rows: [] as Array<Record<string, unknown>>,
}));

vi.mock("next/server", async () => ({
  ...(await vi.importActual<typeof import("next/server")>("next/server")),
  after: (work: Promise<unknown>) => void S.background.push(work),
}));
vi.mock("@ai-sdk/google", () => ({ google: () => S.model }));
vi.mock("@supermemory/tools/ai-sdk", () => ({ withSupermemory: (m: unknown) => m }));
vi.mock("@/lib/env", () => ({ env: { GOOGLE_GENERATIVE_AI_API_KEY: "test-key", get RETRIEVAL_ENGINE() { return S.engine; } } }));
vi.mock("@/lib/intelligence-client", () => ({
  callIntelligence: async (path: string, _token: unknown, init: { body: string }) => {
    if (path === "/verify") {
      const { claims, answer } = JSON.parse(init.body) as { claims: Array<{ text: string }>; answer?: string };
      S.checked.push(answer);
      return Response.json({ claims: claims.map(({ text }) => ({ text, status: "VERIFIED", labels: ["E1"] })) });
    }
    const found = S.searches.shift();
    return found ? Response.json(found) : new Response("down", { status: 503 });
  },
}));
vi.mock("@/lib/workspace", () => ({ resolveWorkspace: async () => ({ userId: "u1", workspaceId: "w1" }) }));
vi.mock("@/lib/rate-limit", () => ({ takeRateLimit: async () => null, rateLimitMessage: () => "" }));
vi.mock("@/lib/billing/usage", () => ({
  getUsageSummary: async () => ({ allowOverage: true, projectedOverageInr: 0 }),
  recordUsageEvent: async (e: { metric: string; quantity: number }) => void S.usage.push(e),
}));
vi.mock("@/lib/search", () => ({ searchDocuments: async () => ({}) }));
vi.mock("@/lib/rag-eval", () => ({ evaluateRagAnswer: vi.fn() }));
vi.mock("@/lib/rag-observability", () => ({
  buildRagToolResult: () => ({ type: "rag_search_result", status: "ok", query: "q", context: "ctx", chunks: [], timings: { totalMs: 1 } }),
  recordRagTrace: async ({ search }: { search: unknown }) => ({ type: "rag_search_result", status: "ok", query: "q", context: "ctx", chunks: [], timings: { totalMs: 1 }, search }),
  completeRagTrace: vi.fn(),
  recordRagEvaluation: vi.fn(),
}));
vi.mock("@/lib/db-config", () => {
  const select = { from: () => select, where: () => select, orderBy: () => select, limit: () => ({ rows: true }) };
  return {
    db: {
      query: { chats: { findFirst: () => ({ id: "c1" }) } },
      select: () => select,
      delete: () => ({ where: () => ({ cleared: true }) }),
      insert: () => ({
        values: (v: Record<string, unknown>) => ({
          onConflictDoNothing: () => ({ insert: v }),
          onConflictDoUpdate: ({ set }: { set: object }) => ({ insert: v, set }),
        }),
      }),
    },
  };
});
vi.mock("@/lib/scoped", () => ({
  scoped: () => ({
    // Resolves each query of a batch: an insert is recorded, the history select returns the rows (newest first), the
    // chat lookup returns the chat.
    batch: async (queries: Array<{ insert?: Record<string, unknown>; set?: object; rows?: boolean; cleared?: boolean }>) =>
      queries.map((q) => {
        if (q.cleared) return void S.written.push("no verdicts");
        if (q.insert) {
          S.written.push(String(q.insert.role));
          const existing = S.rows.find((row) => row.id === q.insert!.id);
          if (existing) return void Object.assign(existing, q.set);
          S.inserted.push(q.insert);
          S.rows.unshift(q.insert);
          return undefined;
        }
        return q.rows ? [...S.rows] : [q];
      }),
  }),
}));

import { POST } from "@/app/api/chat/route";
import { answerText, getMessageRagResults } from "@/lib/chat-tools";
import { collectEvidenceByLabel } from "@/lib/evidence/citations";

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});
const step = (chunks: unknown[], delay = 0) => ({
  stream: simulateReadableStream({ chunks: [{ type: "stream-start", warnings: [] }, ...chunks] as never[], chunkDelayInMs: delay }),
});
const search = (n: number, tokens = 100) =>
  step([
    { type: "tool-call", toolCallId: `t${n}`, toolName: "searchKnowledgeBase", input: '{"query":"q"}' },
    { type: "finish", finishReason: { unified: "tool-calls", raw: "" }, usage: usage(tokens, 10) },
  ]);
/** A search that the model announces first. */
const announcedSearch = () =>
  step([
    { type: "text-start", id: "p" },
    { type: "text-delta", id: "p", delta: "Let me search your documents." },
    { type: "text-end", id: "p" },
    { type: "tool-call", toolCallId: "t1", toolName: "searchKnowledgeBase", input: '{"query":"q"}' },
    { type: "finish", finishReason: { unified: "tool-calls", raw: "" }, usage: usage(100, 10) },
  ]);
const answer = (text: string, tokens = 900, delay = 0) =>
  step([
    { type: "text-start", id: "a" },
    ...text.split(" ").map((w) => ({ type: "text-delta", id: "a", delta: `${w} ` })),
    { type: "text-end", id: "a" },
    { type: "finish", finishReason: { unified: "stop", raw: "" }, usage: usage(tokens, 20) },
  ], delay);

function script(...steps: Array<() => unknown>) {
  let i = 0;
  const model = new MockLanguageModelV3({ doStream: async () => (await steps[Math.min(i++, steps.length - 1)]()) as never });
  S.model = model;
  return model;
}
const send = (id = "m1") =>
  POST(new Request("http://x/api/chat?chatId=c1", {
    method: "POST",
    body: JSON.stringify({ messages: [{ id, role: "user", parts: [{ type: "text", text: "What is the notice period?" }] }] }),
  }));
const settle = () => Promise.allSettled(S.background);
/** The message that the page holds at the end of the stream. */
async function received(response: Response) {
  const chunks = parseJsonEventStream({ stream: response.body!, schema: uiMessageChunkSchema }).pipeThrough(
    new TransformStream({ transform: (chunk, out) => void (chunk.success && out.enqueue(chunk.value as UIMessageChunk)) }),
  );
  let last: UIMessage | undefined;
  for await (const message of readUIMessageStream({ stream: chunks })) last = message;
  return last!;
}
const saved = () => S.inserted.filter((r) => r.role === "assistant");
const total = (metric: string) => S.usage.filter((u) => u.metric === metric).reduce((n, u) => n + u.quantity, 0);

/** A search response with one stored evidence item, as POST /api/py/retrieve returns it. */
const evidence = (label = "E1") => ({
  profile: "hybrid-rrf-rerank",
  trace_id: "trace-1",
  candidates: [{ rank: 1, chunk_id: "c1", doc_name: "Handbook.pdf", source_id: 7, content: `${"Filler. ".repeat(80)}FULL PASSAGE` }],
  context: { entries: [{ chunk_id: "c1", text: "FULL PASSAGE", doc_name: "Handbook.pdf", source_id: 7, label, evidence_item_id: "item-1" }] },
  answerability: { state: "ANSWERABLE", reason: "ok", top_rerank_score: 0.9, tau: 0.654, tau_calibrated: true },
  evidence: {
    bundle_id: "bundle-1",
    next_label: 2,
    items: [{ id: "item-1", label, source_id: 7, source_name: "Handbook.pdf", page_start: 3, page_end: 3, heading_path: [] }],
  },
});

beforeEach(() => {
  S.engine = "legacy";
  S.searches.length = 0;
  S.written.length = S.checked.length = S.inserted.length = S.usage.length = S.background.length = S.rows.length = 0;
  vi.spyOn(console, "error").mockImplementation(() => {});
});

it("meters every model call of a turn, not only the last one", async () => {
  script(() => search(1), () => answer("Thirty days."));
  await (await send()).text();
  await settle();
  expect(total("model_input_tokens")).toBe(1000);
  expect(total("model_output_tokens")).toBe(30);
  expect(saved()).toHaveLength(1);
});

it("saves no empty answer when the provider fails after a search, and still meters the call that was made", async () => {
  script(() => search(1), () => Promise.reject(Object.assign(new Error("quota 429"), { isRetryable: false })));
  await (await send()).text();
  await settle();
  expect(saved()).toEqual([]);
  expect(total("model_input_tokens")).toBe(100);
});

it("leaves a stored empty answer out of what the model sees, so an affected chat works again", async () => {
  S.rows.push(
    { id: "a0", role: "assistant", content: "", parts: [{ type: "tool-invocation" }] },
    { id: "m0", role: "user", content: "Earlier question", parts: null },
  );
  const model = script(() => answer("Thirty days."));
  await (await send()).text();
  const prompt = model.doStreamCalls[0].prompt.filter((m) => m.role !== "system");
  expect(prompt.map((m) => m.role)).toEqual(["user", "user"]);
});

it("does not let the last step search again, so the turn always ends with an answer", async () => {
  const model = script(() => search(1), () => search(2), () => answer("Thirty days."));
  await (await send()).text();
  await settle();
  expect(model.doStreamCalls.map((c) => c.toolChoice?.type)).toEqual(["auto", "auto", "none"]);
  expect(saved()).toHaveLength(1);
});

// Security: whatever a document says, the model has nothing to call but the search, and only so often.
it("offers the model one tool, the search, and stops a model that never stops searching", async () => {
  const model = script(() => search(1));
  await (await send()).text();
  await settle();
  expect(model.doStreamCalls).toHaveLength(3);
  for (const call of model.doStreamCalls) expect(call.tools?.map((tool) => tool.name)).toEqual(["searchKnowledgeBase"]);
});

it("saves and meters the answer when the reader closes the tab half way", async () => {
  script(() => answer("one two three four five six", 900, 5));
  const reader = (await send()).body!.getReader();
  await reader.read();
  await reader.cancel();
  await settle();
  expect(saved()[0]?.content).toContain("six");
  expect(total("model_input_tokens")).toBe(900);
});

it("does not save the words before a search as the answer when the provider then fails", async () => {
  script(announcedSearch, () => Promise.reject(Object.assign(new Error("quota 429"), { isRetryable: false })));
  await (await send()).text();
  await settle();
  expect(saved()).toEqual([]);
});

it.each([
  ["what it says before it searches", evidence(), "Notice is 30 days [E1]."],
  ["its answer when no search worked", null, "Search unavailable. Your documents could not be searched right now, so no answer can be given. Please retry shortly."],
])("shows the same answer live and after a reload, without %s", async (_case, found, expected) => {
  S.engine = "python";
  S.searches.push(found);
  script(announcedSearch, () => answer("Notice is 30 days [E1]."));
  const live = await received(await send());
  await settle();
  expect(answerText(live).trim()).toBe(expected);
  expect(answerText({ id: "a", role: "assistant", parts: saved()[0].parts } as UIMessage)).toBe(expected);
});

it("keeps one answer per question when the same question is sent again", async () => {
  script(() => answer("First."), () => answer("Second."));
  for (let i = 0; i < 2; i += 1) {
    await (await send("m1")).text();
    await settle();
  }
  const answers = S.rows.filter((r) => r.role === "assistant");
  expect(answers).toHaveLength(1);
  expect(answers[0].content).toContain("Second.");
  // The verdicts of the first answer do not survive it. They go after the message is locked: a check that is storing them
  // at this moment is finished by then.
  expect(S.written).toEqual(["user", "assistant", "no verdicts", "user", "assistant", "no verdicts"]);
  const keys = S.usage.map((u) => (u as unknown as { idempotencyKey: string }).idempotencyKey);
  expect(new Set(keys).size).toBe(4); // both requests were paid for, and each of their rows counts once
});

it.each(["python", "legacy"])("%s engine: a saved answer still has its evidence after a reload", async (engine) => {
  S.engine = engine;
  S.searches.push(evidence());
  script(() => search(1), () => answer("Notice is 30 days [E1]."));
  await (await send()).text();
  await settle();
  const { parts } = saved()[0] as { parts: unknown[] };

  const [result] = getMessageRagResults({ id: "a", role: "assistant", parts } as never);
  expect(result).toMatchObject({ type: "rag_search_result", query: "q" });
  expect(parts).toContainEqual(expect.objectContaining({ toolCallId: "t1", args: { query: "q" } }));
  if (engine === "python") {
    expect(collectEvidenceByLabel(parts).get("E1")).toEqual({ itemId: "item-1", label: "E1", sourceId: 7, sourceName: "Handbook.pdf", page: 3, pageEnd: 3, headingPath: [] });
  }
  // The chat keeps references and short previews, never a second full copy of the document text.
  expect(JSON.stringify(parts)).not.toContain("FULL PASSAGE");
});

it("tells the check which stored answer it judges", async () => {
  S.engine = "python";
  S.searches.push(evidence());
  script(() => search(1), () => answer("Notice is 30 days [E1].\n\n"));
  await (await send()).text();
  await settle();
  expect(S.checked).toEqual([saved()[0].content]);
});

it("keeps a cited answer when one of its two searches failed, and stores what the reader saw", async () => {
  S.engine = "python";
  S.searches.push(null, evidence());
  script(() => search(1), () => search(2), () => answer("Notice is 30 days [E1]."));
  await (await send()).text();
  await settle();
  expect(saved()[0].content).toBe("Notice is 30 days [E1].");
});

it("stores the outage notice when no search worked", async () => {
  S.engine = "python";
  script(() => search(1), () => answer("Notice is probably two weeks."));
  const streamed = await (await send()).text();
  await settle();
  expect(saved()[0].content).toMatch(/^Search unavailable/);
  expect(streamed).not.toContain("data-verification"); // there is nothing to verify
});

it.each(["python", "legacy"])("%s engine: tells the reader why the provider failed", async (engine) => {
  S.engine = engine;
  S.searches.push(evidence());
  script(() => search(1), () => Promise.reject(Object.assign(new Error("quota 429"), { isRetryable: false })));
  expect(await (await send()).text()).toContain("rate limit was reached");
});
