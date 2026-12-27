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

import { POST } from "@/app/api/chats/route";

const call = (body: unknown) => POST(new Request("http://x/api/chats", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.resolveWorkspace.mockResolvedValue({ userId: "user_1", workspaceId: WORKSPACE });
  m.execute.mockImplementation(async (sql: string, params: unknown[]) => (/^insert/i.test(sql) ? [[params[0], "Leave", "user_1", WORKSPACE, null, null]] : [[""]]));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("POST /api/chats", () => {
  it("opens a conversation of the signed-in user in their workspace, whatever else the request says", async () => {
    const response = await call({ title: "  Leave ", id: "chosen", userId: "other", workspaceId: "ws-B" });
    expect(response.status).toBe(201);
    const { id } = await response.json();
    const [sql, params] = m.execute.mock.calls.at(-1)!;
    expect(sql).toMatch(/^insert into "chats"/);
    expect(params).toEqual(expect.arrayContaining([id, "Leave", "user_1", WORKSPACE]));
    for (const foreign of ["chosen", "other", "ws-B"]) expect(params).not.toContain(foreign);
    expect(m.execute.mock.calls[0][0]).toContain("set_config('app.workspace_id'"); // row-level security sees the workspace too
  });

  it.each(["not json", {}, { title: "" }, { title: "   " }, { title: 7 }, { title: "x".repeat(201) }])("answers 400 without a usable title (%j)", async (body) => {
    expect((await call(body)).status).toBe(400);
    expect(m.execute).not.toHaveBeenCalled();
  });

  it("answers 401 when signed out, without touching the database", async () => {
    m.resolveWorkspace.mockRejectedValue(new Error("Not authenticated"));
    expect((await call({ title: "Leave" })).status).toBe(401);
    expect(m.execute).not.toHaveBeenCalled();
  });

  it("keeps the reason of a failure to itself", async () => {
    m.execute.mockRejectedValue(new Error("password authentication failed for user neon"));
    const response = await call({ title: "Leave" });
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("neon");
  });
});
