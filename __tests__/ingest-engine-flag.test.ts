import { beforeEach, describe, expect, it, vi } from "vitest";

const envMock = vi.hoisted(() => ({ INGEST_ENGINE: "legacy", BLOB_READ_WRITE_TOKEN: "blob" }));
const mocks = vi.hoisted(() => ({
  sqlCalls: 0,
  batches: [] as unknown[][],
  extract: vi.fn(),
  chunk: vi.fn(),
  embed: vi.fn(),
  download: vi.fn(),
  source: {
    id: 7,
    name: "a.md",
    type: "text/markdown",
    userId: "user_1",
    workspaceId: "11111111-1111-4111-8111-111111111111",
    storageUrl: "https://blob/a.md",
    fileData: null,
  } as Record<string, unknown>,
}));

vi.mock("@/lib/env", () => ({
  env: envMock,
  requireEnv: (k: keyof typeof envMock) => envMock[k],
}));
vi.mock("@vercel/blob/client", () => ({ generateClientTokenFromReadWriteToken: vi.fn() }));
vi.mock("@/lib/billing/usage", () => ({ getUsageSummary: vi.fn(), recordUsageEvent: vi.fn() }));
vi.mock("@/lib/uploads/limits", () => ({ getUserMaxUploadBytes: vi.fn() }));
vi.mock("@/lib/ingestion/extract", () => ({ extractTextFromBuffer: mocks.extract }));
vi.mock("@/lib/chunking", () => ({ chunkContent: mocks.chunk }));
vi.mock("@/lib/embeddings", () => ({ generateEmbeddings: mocks.embed }));
vi.mock("@/lib/storage/blob", () => ({ deleteBlob: vi.fn(), downloadBlobToBuffer: mocks.download }));
vi.mock("@/lib/workspace", () => ({ ensurePersonalWorkspace: vi.fn() }));
vi.mock("@/lib/db-config", () => {
  const chain = (tag: string) => {
    const node: Record<string, unknown> = { tag };
    node.set = (v: unknown) => ((node.v = v), node);
    node.values = (v: unknown) => ((node.v = v), node);
    node.where = () => node;
    return node;
  };
  // The scope-less run is the cron worker: its four statements go through the owner connection.
  const adminSql = vi.fn(async () => {
    mocks.sqlCalls += 1;
    // 1 stale uploads, 2 abandoned legacy, 3 recovered, 4 claimed
    return mocks.sqlCalls === 4 ? [{ id: 1, file_id: 7, workspace_id: "22222222-2222-4222-8222-222222222222", attempts: 1 }] : [];
  });
  const db = {
    query: { files: { findFirst: vi.fn(async () => mocks.source) } },
    update: vi.fn(() => chain("update")),
    delete: vi.fn(() => chain("delete")),
    insert: vi.fn(() => chain("insert")),
    batch: vi.fn(async (q: unknown[]) => void mocks.batches.push(q)),
  };
  return { db, adminSql };
});
vi.mock("@/lib/scoped", async () => {
  const { db } = await import("@/lib/db-config");
  return {
    scoped: () => ({
      // batches of write builders are recorded by db.batch; a read batch just resolves its queries
      batch: async (queries: Array<{ tag?: string }>) => {
        if (queries.some((q) => q?.tag)) await db.batch(queries as never);
        return Promise.all(queries);
      },
    }),
  };
});

import { runQueuedSourceIntake } from "@/lib/ingestion/source-intake";

function lastBatchValues() {
  return (mocks.batches.at(-1) as Array<{ v?: Record<string, unknown> }>).map((q) => q.v);
}

beforeEach(() => {
  mocks.sqlCalls = 0;
  mocks.batches.length = 0;
  vi.clearAllMocks();
  mocks.download.mockResolvedValue(Buffer.from("hello"));
  mocks.extract.mockResolvedValue({ extractedText: "hello", numPages: 1 });
  mocks.chunk.mockResolvedValue([{ content: "hello", metadata: { chunkIndex: 0 } }]);
  mocks.embed.mockResolvedValue([[0.1]]);
});

// The Python engine has its own queue worker (leased steps, see ingest-tick.test.ts); this one belongs to the legacy engine.
describe("the legacy queue worker", () => {
  it("uses the TypeScript pipeline and never calls the Python service", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const out = await runQueuedSourceIntake(1);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mocks.extract).toHaveBeenCalledOnce();
    expect(mocks.embed).toHaveBeenCalledOnce();
    expect(out.ready).toBe(1);
    expect(lastBatchValues().some((v) => v && v.extractedText === "hello")).toBe(true);
  });

  it("keeps the existing retry policy for a failing legacy extraction", async () => {
    mocks.extract.mockRejectedValue(new Error("network blip"));
    const out = await runQueuedSourceIntake(1);
    expect(out.retrying).toBe(1);
    mocks.sqlCalls = 0;
    mocks.extract.mockRejectedValue(new Error("No text extracted"));
    const permanent = await runQueuedSourceIntake(1);
    expect(permanent.failed).toBe(1);
  });
});
