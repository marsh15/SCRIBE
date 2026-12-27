import { execFile, execFileSync } from "node:child_process";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

// A dedicated local test database and a real non-owner LOGIN role; never use a deployment URL.
const appUrl = process.env.CHAT_RLS_DATABASE_URL;
const adminUrl = process.env.CHAT_RLS_ADMIN_URL;
const localTestUrl = (url: string) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname) && new URL(url).pathname.endsWith("_test");
const enabled = !!appUrl && !!adminUrl && localTestUrl(appUrl) && localTestUrl(adminUrl) && new URL(appUrl).pathname === new URL(adminUrl).pathname;
// beforeAll seeds through the Python bridge (one subprocess per statement), which can exceed vitest's 10 s default hook limit
// on a slow machine; the tests below already set 60 s.
vi.setConfig({ hookTimeout: 60_000 });
const workspaceA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const workspaceB = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const h = vi.hoisted(() => ({ user: "user_a", workspace: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", contextAfter: "", run: (_queries: { sql: string; params: unknown[] }[], _admin = false): unknown[][][] => [], queued: null as null | Array<{ sql: string; params: unknown[]; resolve: (result: { rows: unknown[] }) => void; reject: (err: Error) => void }> }));
vi.mock("@/lib/auth", () => ({ getUserId: async () => h.user, isNotAuthenticatedError: () => false }));
vi.mock("@/lib/workspace", () => ({ resolveWorkspace: async () => ({ userId: h.user, workspaceId: h.workspace }) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/embeddings", () => ({ generateEmbedding: async () => Array(3072).fill(0.1) }));
vi.mock("@/lib/db-config", async () => {
  const { drizzle } = await import("drizzle-orm/pg-proxy");
  const schema = await import("@/lib/db-schema");
  const db = drizzle(async (sql, params) => {
    if (!h.queued) return { rows: h.run([{ sql, params }])[0] };
    return new Promise((resolve, reject) => h.queued!.push({ sql, params, resolve, reject }));
  }, { schema });
  Object.assign(db, { batch: async (queries: PromiseLike<unknown>[]) => {
    const pending: NonNullable<typeof h.queued> = [];
    h.queued = pending;
    const promises = queries.map((q) => Promise.resolve(q));
    await new Promise((resolve) => setImmediate(resolve));
    h.queued = null;
    try {
      const results = h.run(pending);
      pending.forEach((q, i) => q.resolve({ rows: results[i] }));
    } catch (error) {
      pending.forEach((q) => q.reject(error as Error));
    }
    return Promise.all(promises);
  }});
  return { db };
});
import { DELETE } from "@/app/api/chats/[id]/route";
import { getChats, getChatMessages, createChat } from "@/app/chat/actions";

/** False for the 404 of a conversation that the user does not have. Anything else that is not a success fails the test. */
async function deleteChat(id: string) {
  const { status } = await DELETE(new Request("http://x", { method: "DELETE" }), { params: Promise.resolve({ id }) });
  expect([200, 404]).toContain(status);
  return status === 200;
}

async function listChats() {
  const result = await getChats();
  if (!result.ok) throw new Error(result.error);
  return result.data;
}
import { saveUserTurn } from "@/lib/chat/save-turn";
import { activatePurchase } from "@/lib/billing/paid-order";
import { isSupersededSubscriptionEvent } from "@/lib/billing/store";
import { RATE_LIMITS, takeRateLimit } from "@/lib/rate-limit";
import { scoped } from "@/lib/scoped";
import { completeRagTrace, getLatestRagTraceView, recordRagEvaluation, recordRagTrace } from "@/lib/rag-observability";
import { db } from "@/lib/db-config";
import { sql } from "drizzle-orm";
import { searchDocuments } from "@/lib/search";

h.run = (queries, admin = false) => {
  const input = JSON.stringify({ dsn: admin ? adminUrl : appUrl, queries });
  const output = execFileSync("intelligence/.venv/bin/python", ["__tests__/support/pg_parameterized.py"], { input, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  const result = JSON.parse(output);
  h.contextAfter = result.context_after;
  if (result.error) throw new Error(result.error);
  return result.results;
};
const run = (statement: string, params: unknown[] = [], admin = false) => h.run([{ sql: statement, params }], admin)[0];

describe.skipIf(!enabled)("chat lifecycle under RLS with a non-owner login", () => {
  beforeAll(() => {
    const role = run("select current_user, r.rolsuper, r.rolbypassrls, (select tableowner = current_user from pg_tables where schemaname='public' and tablename='chats') from pg_roles r where r.rolname=current_user")[0];
    expect(role).toEqual([new URL(appUrl!).username, false, false, false]);
    run("insert into workspaces(id,kind,owner_user_id) values ($1,'personal','user_a'),($2,'personal','user_b')", [workspaceA, workspaceB], true);
    run("insert into chats(id,title,user_id,workspace_id) values ('foreign-chat','Private','user_b',$1)", [workspaceB], true);
    run("insert into chat_messages(id,chat_id,role,content) values ('foreign-message','foreign-chat','assistant','secret')", [], true);
  });
  afterAll(() => { run("delete from chats where workspace_id in ($1,$2)", [workspaceA, workspaceB], true); run("delete from files where workspace_id in ($1,$2)", [workspaceA, workspaceB], true); run("delete from workspaces where id in ($1,$2)", [workspaceA, workspaceB], true); });
  it("isolates reads and writes and runs the exported chat actions", async () => {
    expect(run("select id from chats")).toEqual([]);
    expect(() => run("insert into chats(id,title,user_id,workspace_id) values ('unscoped','x','user_a',$1)", [workspaceA])).toThrow();
    expect(await getChats()).toEqual({ ok: true, data: [] });
    expect(await getChatMessages("foreign-chat")).toEqual({ ok: true, data: [] });
    expect(await deleteChat("foreign-chat")).toBe(false);
    const chat = await createChat("Mine");
    expect(h.contextAfter).toBe("");
    expect(chat.title).toBe("Mine");
    expect((await listChats()).map((c) => c.id)).toEqual([chat.id]);
    h.user = "user_b"; h.workspace = workspaceB;
    expect((await listChats()).map((c) => c.id)).toEqual(["foreign-chat"]);
    expect(await deleteChat(chat.id)).toBe(false);
    h.user = "user_a"; h.workspace = workspaceA;
    expect(await deleteChat(chat.id)).toBe(true);
  }, 60_000);
  it("persists messages and trace lifecycle only in the owning workspace", async () => {
    h.user = "user_a"; h.workspace = workspaceA;
    const chat = await createChat("Trace test");
    const file = run("insert into files(name,type,size,user_id,workspace_id,status) values ('trace.txt','text/plain',1,'user_a',$1,'ready') returning id", [workspaceA], true)[0][0];
    await scoped(workspaceA).batch([db.execute(sql`insert into chat_messages(id,chat_id,role,content) values ('trace-message',${chat.id},'assistant','answer')`)]);
    const result = await recordRagTrace({ chatId: chat.id, userId: h.user, workspaceId: workspaceA, search: {
      query: "q", documents: [{ id: 1, content: "Stored passage", metadata: { chunkIndex: 0 }, similarity: 0.8,
        file: { id: Number(file), name: "trace.txt", type: "text/plain" } }],
      timings: { embeddingMs: 1, retrievalMs: 2, totalMs: 3 }, topK: 5, threshold: 0.3,
    } });
    await completeRagTrace({ traceId: result.traceId!, workspaceId: workspaceA, assistantMessageId: "trace-message", generationMs: 4, totalMs: 7 });
    await recordRagEvaluation({ traceId: result.traceId!, status: "completed", judgeModel: "test" }, workspaceA);
    const trace = await getLatestRagTraceView({ userId: h.user, workspaceId: workspaceA, chatId: chat.id });
    expect(trace?.trace.assistantMessageId).toBe("trace-message");
    expect(trace?.evaluation?.status).toBe("completed");
    expect(trace?.chunks).toHaveLength(1);
    expect(trace?.chunks[0].contentPreview).toBe("Stored passage");
    expect(await getChatMessages(chat.id)).toMatchObject({ ok: true, data: [{ id: "trace-message" }] });
    h.user = "user_b"; h.workspace = workspaceB;
    expect(await getLatestRagTraceView({ userId: h.user, workspaceId: workspaceB, chatId: chat.id })).toBeNull();
    expect(await getChatMessages(chat.id)).toEqual({ ok: true, data: [] });
    await expect(recordRagEvaluation({ traceId: result.traceId!, status: "completed", judgeModel: "test" }, workspaceB)).rejects.toThrow();
    await completeRagTrace({ traceId: result.traceId!, workspaceId: workspaceB, assistantMessageId: "trace-message", generationMs: 99, totalMs: 99 });
    h.user = "user_a"; h.workspace = workspaceA;
    expect((await getLatestRagTraceView({ userId: h.user, workspaceId: workspaceA, chatId: chat.id }))?.trace.generationMs).toBe(4);
    expect(await deleteChat(chat.id)).toBe(true);
  }, 60_000);

  it("builds the model's history from stored messages, survives a retry and refuses a foreign message id", async () => {
    h.user = "user_a"; h.workspace = workspaceA;
    const chat = await createChat("History");
    const say = (messageId: string, text: string) => saveUserTurn({ workspaceId: workspaceA, chatId: chat.id, messageId, text });
    const seen = async (turn: ReturnType<typeof say>) => (await turn)?.map((m) => [m.role, m.parts.map((p) => p.text).join("")]);
    expect(await seen(say("h1", "first"))).toEqual([["user", "first"]]);
    run(`insert into chat_messages(id,chat_id,role,content,parts) values ('h2',$1,'assistant','reply','[{"type":"text","text":"reply"},{"type":"tool-invocation","result":"x"}]')`, [chat.id], true);
    expect(await seen(say("h3", "second"))).toEqual([["user", "first"], ["assistant", "reply"], ["user", "second"]]);
    expect(await seen(say("h1", "edited on retry"))).toEqual([["user", "first"]]);
    expect(await say("foreign-message", "hijack")).toBeNull();
    expect(await say("h2", "speak as the assistant")).toBeNull();
    expect(run("select content from chat_messages where id = 'foreign-message'", [], true)).toEqual([["secret"]]);
    expect(await deleteChat(chat.id)).toBe(true);
  }, 60_000);

  it("deletes the questions and quotes of a conversation's searches with it, and no others", async () => {
    h.user = "user_a"; h.workspace = workspaceA;
    const [goes, stays] = [await createChat("Goes"), await createChat("Stays")];
    const record = (chatId: string | null, workspace: string) => run(`with t as (insert into retrieval_traces(workspace_id,chat_id,query) values ($1,$2,'asked') returning id),
      b as (insert into evidence_bundles(workspace_id,trace_id,answerability) select $1,id,'ANSWERABLE' from t returning id)
      insert into evidence_items(workspace_id,bundle_id,label,quote,quote_hash) select $1,id,'E1','quoted','hash' from b`, [workspace, chatId], true);
    const recorded = () => run(`select coalesce(t.chat_id,'none'), count(*), count(i.quote) from retrieval_traces t left join evidence_bundles b on b.trace_id = t.id
      left join evidence_items i on i.bundle_id = b.id group by 1`, [], true).toSorted();
    record(goes.id, workspaceA); record(goes.id, workspaceA); record(stays.id, workspaceA); record(null, workspaceA); record("foreign-chat", workspaceB);
    const others = [["foreign-chat", 1, 1], ["none", 1, 1], [stays.id, 1, 1]].toSorted();
    expect(recorded()).toEqual([...others, [goes.id, 2, 2]].toSorted());
    expect(await deleteChat("foreign-chat")).toBe(false);
    expect(await deleteChat(goes.id)).toBe(true);
    expect(recorded()).toEqual(others);
    expect(run("select (select count(*) from evidence_bundles), (select count(*) from evidence_items)", [], true)).toEqual([[3, 3]]);
    run("delete from retrieval_traces", [], true);
    expect(await deleteChat(stays.id)).toBe(true);
  }, 60_000);

  it("recognises a subscription event that arrives after a newer one", async () => {
    const payload = (created_at: number) => JSON.stringify({ created_at, payload: { subscription: { entity: { id: "sub_order" } } } });
    run("insert into payment_events(gateway,event_id,processed,payload) values ('razorpay','order-1',true,$1::text::jsonb)", [payload(200)], true);
    const superseded = (createdAt: number, subscriptionId = "sub_order") => isSupersededSubscriptionEvent({ subscriptionId, createdAt });
    expect([await superseded(100), await superseded(200), await superseded(300), await superseded(100, "sub_other")]).toEqual([true, false, false, false]);
    run("delete from payment_events where event_id = 'order-1'", [], true);
  }, 60_000);

  describe("a paid month", () => {
    const pay = (paymentId: string, planCode: "pro" | "team" = "pro", paidAt = 1_790_000_000) =>
      activatePurchase({ userId: "buyer", planCode }, { orderId: `order_${paymentId}`, paymentId, paidAt });
    const plans = () => run("select plan_code, status, provider_subscription_id, current_period_end::text from subscriptions where user_id = 'buyer'", [], true);
    const sameDayNextMonth = (months: number) => {
      const day = new Date();
      for (let i = 0; i < months; i += 1) day.setUTCMonth(day.getUTCMonth() + 1);
      return day.toISOString().slice(0, 10);
    };
    const until = () => (plans()[0][3] as string).slice(0, 10);
    const running = (end: string, status = "active") =>
      run("insert into subscriptions(user_id,plan_code,gateway,status,current_period_end) values ('buyer','pro','razorpay',$1,$2::text::timestamp)", [status, end], true);
    beforeEach(() => {
      run("delete from subscriptions where user_id = 'buyer'", [], true);
      run("delete from payment_events", [], true);
    });

    it("begins today, and another payment for the same plan adds a month; each payment counts once", async () => {
      expect(await pay("A")).toBe("activated");
      expect(plans()).toEqual([["pro", "active", "A", expect.stringContaining(sameDayNextMonth(1))]]);
      expect(await pay("A")).toBe("duplicate");
      expect(await pay("B")).toBe("activated");
      expect(plans()).toEqual([["pro", "active", "B", expect.stringContaining(sameDayNextMonth(2))]]);
    }, 60_000);

    it("moves a day that the next month does not have into the month after it", async () => {
      running("2091-01-31 10:20:30");
      await pay("A");
      expect(plans()[0][3]).toBe("2091-03-03 10:20:30");
    }, 60_000);

    it.each([
      ["another plan", "2091-01-31", "active", "team"],
      ["a period that has ended", "2020-01-31", "active", "pro"],
      ["a cancelled subscription", "2091-01-31", "cancelled", "pro"],
    ] as const)("begins today after %s", async (_case, end, status, plan) => {
      running(end, status);
      await pay("A", plan);
      expect(plans()).toEqual([[plan, "active", "A", expect.stringContaining(sameDayNextMonth(1))]]);
    }, 60_000);

    it("does not replace a plan that was paid for after it, when its report comes late", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      expect(await pay("later", "team", 200)).toBe("activated");
      const team = plans();
      expect(await pay("earlier", "pro", 100)).toBe("superseded");
      expect(plans()).toEqual(team);
      expect(run("select count(*) from payment_events where processed", [], true)).toEqual([[2]]);
      expect(logged.mock.calls).toEqual([[expect.stringMatching(/earlier.*refund/)]]);
      logged.mockRestore();
      expect(await pay("earlier", "pro", 100)).toBe("duplicate");

      expect(await pay("same plan", "team", 150)).toBe("activated"); // its month is added, whenever it is reported
      expect(until()).toBe(sameDayNextMonth(2));
      expect(await pay("last", "pro", 300)).toBe("activated");
      expect(plans()).toEqual([["pro", "active", "last", expect.stringContaining(sameDayNextMonth(1))]]);
    }, 60_000);

    it("is taken back when its payment cannot be marked, and comes with the next report", async () => {
      const real = h.run;
      h.run = (queries, admin) => real(queries.length > 1 ? [...queries, { sql: "select 1/0", params: [] }] : queries, admin);
      await expect(pay("A")).rejects.toThrow();
      h.run = real;
      expect(plans()).toEqual([]);
      run("update payment_events set processed_at = processed_at - interval '11 minutes'", [], true);
      expect(await pay("A")).toBe("activated");
      expect(until()).toBe(sameDayNextMonth(1));
    }, 60_000);

    it("is given for each of two payments that are written at the same moment", async () => {
      const real = h.run, writes: Parameters<typeof h.run>[0][] = [];
      h.run = (queries, admin) => (queries.length > 1 ? (writes.push(queries), queries.map(() => [])) : real(queries, admin));
      await pay("A");
      await pay("B");
      h.run = real;
      expect(writes).toHaveLength(2);
      const slowly = (queries: (typeof writes)[number]) =>
        new Promise<void>((done, fail) => {
          const wait = { sql: "select pg_sleep(1)", params: [] }; // both transactions are open at the same time
          const python = execFile("intelligence/.venv/bin/python", ["__tests__/support/pg_parameterized.py"], (error, out) =>
            error || JSON.parse(out).error ? fail(error ?? new Error(JSON.parse(out).error)) : done(),
          );
          python.stdin!.end(JSON.stringify({ dsn: appUrl, queries: [...queries.slice(0, -1), wait, queries.at(-1)] }));
        });
      await Promise.all(writes.map(slowly));
      expect(plans()).toHaveLength(1);
      expect(until()).toBe(sameDayNextMonth(2));
      expect(run("select count(*) from payment_events where processed", [], true)).toEqual([[2]]);
    }, 60_000);
  });

  it("limits requests per user and action, and starts again in a new window", async () => {
    const setCount = (count: number, start = "window_start") => run(`update rate_limits set count = $1, window_start = ${start} where user_id = 'user_a' and action = 'compare'`, [count], true);
    expect(await takeRateLimit("user_a", "compare")).toBeNull();
    expect(run("select count(*) from rate_limits where user_id = 'user_a'", [], true)).toEqual([[2]]);
    setCount(RATE_LIMITS.compare[1][1]);
    expect(await takeRateLimit("user_a", "compare")).toBeGreaterThan(0);
    expect(await takeRateLimit("user_b", "compare")).toBeNull();
    expect(await takeRateLimit("user_a", "chat")).toBeNull();
    setCount(10_000, "window_start - interval '2 days'");
    expect(await takeRateLimit("user_a", "compare")).toBeNull();
    run("delete from rate_limits where user_id in ('user_a','user_b')", [], true);
  }, 60_000);

  it("rolls back failed batches and does not leak context", async () => {
    await expect(scoped(workspaceA).batch([
      db.execute(sql`insert into chats(id,title,user_id,workspace_id) values ('rollback-chat','x','user_a',${workspaceA})`),
      db.execute(sql`insert into chats(id,title,user_id,workspace_id) values ('wrong-workspace','x','user_b',${workspaceB})`),
    ])).rejects.toThrow();
    expect(h.contextAfter).toBe("");
    expect(run("select id from chats where id = $1", ["rollback-chat"], true)).toEqual([]);
    expect(run("select current_setting('app.workspace_id', true)")[0][0]).toBeNull();
  }, 60_000);

  it("retrieves legacy documents only from the authenticated workspace", async () => {
    for (const [workspace, user] of [[workspaceA, "user_a"], [workspaceB, "user_b"]]) {
      run("with f as (insert into files(name,type,size,user_id,workspace_id,status) values ('policy.txt','text/plain',1,$1,$2,'ready') returning id) insert into documents(file_id,chunk_index,content,embeddings) select id,0,$1,array_fill(0.1::real,array[3072])::vector from f", [user, workspace], true);
    }
    const a = await searchDocuments("policy", "user_a", workspaceA);
    expect(a.documents.map((document) => document.content)).toEqual(["user_a"]);
    expect(h.contextAfter).toBe("");
    const b = await searchDocuments("policy", "user_b", workspaceB);
    expect(b.documents.map((document) => document.content)).toEqual(["user_b"]);
    expect(run("select content from documents")).toEqual([]);
  }, 60_000);
});
