import { beforeEach, describe, expect, it, vi } from "vitest";

const WORKSPACE = "11111111-1111-4111-8111-111111111111";
const m = vi.hoisted(() => ({ resolveWorkspace: vi.fn(), execute: vi.fn() }));
vi.mock("@/lib/workspace", () => ({ resolveWorkspace: m.resolveWorkspace }));
vi.mock("@/lib/auth", () => ({ isNotAuthenticatedError: (e: unknown) => e instanceof Error && e.message === "Not authenticated" }));
vi.mock("@/lib/db-config", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const db = drizzle(async (sql, params) => ({ rows: await m.execute(sql, params) }));
  return { db: Object.assign(db, { batch: (queries: PromiseLike<unknown>[]) => Promise.all(queries) }) };
});

import { DELETE } from "@/app/api/chats/[id]/route";

const call = (id: string) => DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id }) });
const deletions = () => m.execute.mock.calls.filter(([sql]) => /^delete/i.test(sql));

beforeEach(() => {
  vi.clearAllMocks();
  m.resolveWorkspace.mockResolvedValue({ userId: "user_1", workspaceId: WORKSPACE });
  m.execute.mockImplementation(async (sql: string) => (/^delete/i.test(sql) ? [["chat-1"]] : [[""]]));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("DELETE /api/chats/[id]", () => {
  it("deletes only a conversation of the signed-in user in their workspace", async () => {
    const response = await call("chat-1");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    const [[sql, params]] = deletions();
    expect(sql).toMatch(/^delete from "chats" where \("chats"\."id" = \$1 and "chats"\."user_id" = \$2 and "chats"\."workspace_id" = \$3\)/);
    expect(params).toEqual(["chat-1", "user_1", WORKSPACE]);
    expect(m.execute.mock.calls[0][0]).toContain("set_config('app.workspace_id'"); // row-level security sees the workspace too
  });

  it("answers 404 for a conversation that is unknown, foreign or already deleted", async () => {
    m.execute.mockResolvedValue([]);
    expect((await call("chat-1")).status).toBe(404);
  });

  it("answers 401 when signed out, without touching the database", async () => {
    m.resolveWorkspace.mockRejectedValue(new Error("Not authenticated"));
    expect((await call("chat-1")).status).toBe(401);
    expect(m.execute).not.toHaveBeenCalled();
  });

  it("keeps the reason of a failure to itself", async () => {
    m.execute.mockRejectedValue(new Error("password authentication failed for user scribe"));
    const response = await call("chat-1");
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("password");
  });
});
