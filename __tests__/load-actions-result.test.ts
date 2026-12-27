import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ resolveWorkspace: vi.fn(), batch: vi.fn(), findMany: vi.fn(() => ({})) }));

vi.mock("@/lib/env", () => ({ env: { INGEST_ENGINE: "node" } }));
vi.mock("@/lib/db-config", () => ({
  db: {
    select: () => ({ from: () => ({ innerJoin: () => ({ where: () => ({ orderBy: () => ({}) }) }) }) }),
    query: { files: { findMany: mocks.findMany } },
  },
}));
vi.mock("@/lib/scoped", () => ({ scoped: () => ({ batch: mocks.batch }) }));
vi.mock("@/lib/workspace", () => ({ resolveWorkspace: mocks.resolveWorkspace }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: vi.fn() }));
vi.mock("@/lib/ingestion/source-intake", () => ({ deleteSource: vi.fn() }));
vi.mock("@/lib/ingestion/python-queue", () => ({ requeueFailedSource: vi.fn() }));
vi.mock("@/lib/ingestion/tick", () => ({ fireTick: vi.fn() }));
vi.mock("@/lib/ingestion/source-versions", () => ({ listSourceVersions: vi.fn(async () => ({ items: [] })) }));
vi.mock("@/lib/evidence/verification", () => ({ readStoredVerifications: vi.fn(async () => ({})) }));

import { getChatMessages, getChatVerifications } from "@/app/chat/actions";
import { getFiles, getSourceVersions } from "@/app/files/actions";
import { listSourceVersions } from "@/lib/ingestion/source-versions";

beforeEach(() => {
  mocks.resolveWorkspace.mockReset().mockResolvedValue({ userId: "user_1", workspaceId: "ws_1" });
  mocks.batch.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("load actions report failure instead of an empty list", () => {
  it("getFiles: an empty workspace is ok, a failed query is not", async () => {
    mocks.batch.mockResolvedValueOnce([[]]);
    expect(await getFiles()).toEqual({ ok: true, data: [] });

    mocks.batch.mockRejectedValueOnce(new Error("db down"));
    expect(await getFiles()).toEqual({ ok: false, error: "Could not load your sources." });
  });

  it("getFiles: asks for what the rows show, never for the text or the bytes of every document", async () => {
    mocks.batch.mockResolvedValueOnce([[]]);
    await getFiles();
    const [{ columns }] = mocks.findMany.mock.calls.at(-1) as unknown as [{ columns: Record<string, boolean> }];
    expect(Object.values(columns).every(Boolean)).toBe(true);
    expect(columns).toMatchObject({ id: true, name: true, status: true });
    expect(Object.keys(columns)).not.toEqual(expect.arrayContaining(["extractedText"]));
    expect(Object.keys(columns)).not.toEqual(expect.arrayContaining(["fileData"]));
  });

  it("getFiles: a failed session lookup is a failure, still going through resolveWorkspace", async () => {
    mocks.resolveWorkspace.mockRejectedValueOnce(new Error("not signed in"));
    expect(await getFiles()).toMatchObject({ ok: false });
    expect(mocks.resolveWorkspace).toHaveBeenCalledTimes(1);
  });

  it("getChatMessages: an empty chat is ok, a failed query is not", async () => {
    mocks.batch.mockResolvedValueOnce([[]]);
    expect(await getChatMessages("chat-1")).toEqual({ ok: true, data: [] });

    mocks.batch.mockRejectedValueOnce(new Error("db down"));
    expect(await getChatMessages("chat-1")).toEqual({ ok: false, error: "Could not load this conversation." });
    expect(mocks.resolveWorkspace).toHaveBeenCalledTimes(2);
  });

  it("getChatVerifications stays empty (no badges) when the history cannot be read", async () => {
    mocks.batch.mockRejectedValueOnce(new Error("db down"));
    expect(await getChatVerifications("chat-1")).toEqual({});
  });

  it("getSourceVersions: invalid ids are an empty ok, a failed lookup is not", async () => {
    expect(await getSourceVersions(0)).toEqual({ ok: true, data: [] });
    vi.mocked(listSourceVersions).mockRejectedValueOnce(new Error("db down"));
    expect(await getSourceVersions(5)).toEqual({ ok: false, error: "Could not load the version history." });
    expect(mocks.resolveWorkspace).toHaveBeenCalledTimes(2);
  });
});
