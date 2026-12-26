import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveWorkspace: vi.fn(),
  resolveVersionBlob: vi.fn(),
  getSourceHeader: vi.fn(),
  openBlob: vi.fn(),
  row: undefined as Record<string, unknown> | undefined,
}));
vi.mock("@/lib/workspace", () => ({ resolveWorkspace: mocks.resolveWorkspace }));
vi.mock("@/lib/db-config", () => ({ db: { query: { files: { findFirst: () => mocks.row } } }, sql: vi.fn() }));
vi.mock("@/lib/scoped", () => ({ scoped: () => ({ batch: async (queries: unknown[]) => queries }) }));
vi.mock("@/lib/files/source-detail", () => ({ resolveVersionBlob: mocks.resolveVersionBlob, getSourceHeader: mocks.getSourceHeader }));
vi.mock("@/lib/storage/blob", () => ({ openBlob: mocks.openBlob }));

import { GET } from "@/app/api/files/[id]/view/route";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const get = (qs: string, id = "7") => GET(new Request(`https://scribe.example/api/files/${id}/view${qs}`), ctx(id));
const stored = (text: string) => new Response(text).body!;

beforeEach(() => {
  vi.resetAllMocks();
  mocks.row = undefined;
  mocks.resolveWorkspace.mockResolvedValue({ userId: "user_1", workspaceId: "w-1" });
});

describe("GET /api/files/[id]/view?version=", () => {
  it("serves a duplicate version from the blob it resolves to, scoped to the session workspace and user", async () => {
    mocks.resolveVersionBlob.mockResolvedValue({
      url: "https://blob.example/v2.md", mimeType: "text/markdown", fileName: "a b.md", versionNumber: 3, blobVersionNumber: 2,
    });
    mocks.openBlob.mockResolvedValue(stored("hi"));
    const res = await get("?version=3");
    expect(res.status).toBe(200);
    expect(mocks.resolveVersionBlob).toHaveBeenCalledWith("w-1", "user_1", 7, 3);
    expect(mocks.openBlob).toHaveBeenCalledWith("https://blob.example/v2.md");
    expect(res.headers.get("Content-Type")).toBe("text/markdown; charset=utf-8");
    expect(res.headers.get("Content-Security-Policy")).toContain("sandbox");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
    expect(await res.text()).toBe("hi");
  });

  it("does not sandbox PDFs: the browser's viewer would not open", async () => {
    mocks.resolveVersionBlob.mockResolvedValue({ url: "https://blob.example/a.pdf", mimeType: "application/pdf", fileName: "a.pdf" });
    mocks.openBlob.mockResolvedValue(stored("%PDF"));
    const res = await get("?version=1");
    expect(res.headers.get("Content-Security-Policy")).toBeNull();
    expect(res.headers.get("Content-Type")).toBe("application/pdf");
  });

  it.each([
    ["Windows-1252", Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x35]), [], "windows-1252"],
    ["the encoding that the parser recognised", Uint8Array.from([0xd1, 0xf0, 0xee, 0xea]), ["ENCODING_GUESSED:cp1251"], "cp1251"],
  ])("tells the browser that a text file is %s", async (_name, bytes, warnings, charset) => {
    mocks.resolveVersionBlob.mockResolvedValue({ url: "https://blob.example/a.txt", mimeType: "text/plain", fileName: "a.txt", warnings });
    mocks.openBlob.mockResolvedValue(new Response(bytes).body!);
    const res = await get("?version=1");
    expect(res.headers.get("Content-Type")).toBe(`text/plain; charset=${charset}`);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(bytes);
  });

  it("passes on every part of a file that arrives in parts", async () => {
    const parts = ["one, ", "two, ", "three"].map((part) => new TextEncoder().encode(part));
    mocks.resolveVersionBlob.mockResolvedValue({ url: "https://blob.example/a.txt", mimeType: "text/plain", fileName: "a.txt", warnings: [] });
    mocks.openBlob.mockResolvedValue(new ReadableStream({ pull: (c) => (parts.length ? c.enqueue(parts.shift()) : c.close()) }));
    expect(await (await get("?version=1")).text()).toBe("one, two, three");
  });

  it("serves an empty text file", async () => {
    mocks.resolveVersionBlob.mockResolvedValue({ url: "https://blob.example/a.txt", mimeType: "text/plain", fileName: "a.txt", warnings: [] });
    mocks.openBlob.mockResolvedValue(new ReadableStream({ start: (c) => c.close() }));
    const res = await get("?version=1");
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe("");
  });

  it("is 404 when the version cannot be resolved (foreign, deleted or unknown)", async () => {
    mocks.resolveVersionBlob.mockResolvedValue(null);
    mocks.getSourceHeader.mockResolvedValue({ activeVersionNumber: 1 });
    mocks.row = { storageUrl: "https://blob.example/v1.md", type: "text/markdown", name: "a.md", fileData: null };
    expect((await get("?version=3")).status).toBe(404);
    expect(mocks.openBlob).not.toHaveBeenCalled();
  });

  it.each(["?version=0", "?version=abc", "?version=1.5", "?version=-2"])("is 404 for a malformed version (%s) without a lookup", async (qs) => {
    expect((await get(qs)).status).toBe(404);
    expect(mocks.resolveVersionBlob).not.toHaveBeenCalled();
  });

  it.each(["abc", "0", "-3", "1.5"])("is 404 for a malformed file id (%s) without any lookup", async (id) => {
    expect((await get("", id)).status).toBe(404);
    expect((await get("?version=2", id)).status).toBe(404);
    expect(mocks.resolveVersionBlob).not.toHaveBeenCalled();
  });
});

describe("GET /api/files/[id]/view", () => {
  it("serves the active version, and makes the browser check again because that can change", async () => {
    mocks.resolveVersionBlob.mockResolvedValue({ url: "https://blob.example/v2.md", mimeType: "text/markdown", fileName: "a.md" });
    mocks.openBlob.mockResolvedValue(stored("version two"));
    mocks.row = { storageUrl: "https://blob.example/v1.md", type: "text/markdown", name: "a.md", fileData: null };
    const res = await get("");
    expect(mocks.resolveVersionBlob).toHaveBeenCalledWith("w-1", "user_1", 7, null);
    expect(await res.text()).toBe("version two");
    expect(res.headers.get("Cache-Control")).toBe("private, no-cache");
  });

  it("serves the Source row's file while there is no active version yet", async () => {
    mocks.resolveVersionBlob.mockResolvedValue(null);
    mocks.getSourceHeader.mockResolvedValue({ activeVersionNumber: null });
    mocks.row = { storageUrl: "https://blob.example/v1.md", type: "text/markdown", name: "a.md", fileData: null };
    mocks.openBlob.mockResolvedValue(stored("first"));
    expect(await (await get("")).text()).toBe("first");
  });

  it("serves a legacy file kept in the row", async () => {
    mocks.resolveVersionBlob.mockResolvedValue(null);
    mocks.getSourceHeader.mockResolvedValue({ activeVersionNumber: 1 });
    mocks.row = { storageUrl: null, type: "text/plain", name: "a.txt", fileData: `data:text/plain;base64,${btoa("legacy")}` };
    const res = await get("");
    expect(res.headers.get("Content-Type")).toBe("text/plain; charset=utf-8");
    expect(await res.text()).toBe("legacy");
  });

  it("never serves the first upload in place of a later active version whose file is missing", async () => {
    mocks.resolveVersionBlob.mockResolvedValue(null);
    mocks.getSourceHeader.mockResolvedValue({ activeVersionNumber: 2 });
    mocks.row = { storageUrl: "https://blob.example/v1.md", type: "text/markdown", name: "a.md", fileData: null };
    expect((await get("")).status).toBe(404);
    expect(mocks.openBlob).not.toHaveBeenCalled();
  });

  it("is 404 for a Source the caller does not own", async () => {
    mocks.resolveVersionBlob.mockResolvedValue(null);
    mocks.getSourceHeader.mockResolvedValue(null);
    mocks.row = { storageUrl: "https://blob.example/v1.md", type: "text/markdown", name: "a.md", fileData: null };
    expect((await get("")).status).toBe(404);
    expect(mocks.openBlob).not.toHaveBeenCalled();
  });
});
