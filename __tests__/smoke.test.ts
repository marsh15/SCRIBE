import { createClerkClient } from "@clerk/nextjs/server";
import { generateKeyPairSync, sign } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { unavailableResult } from "@/lib/python-retrieval";
import { runSmoke } from "@/scripts/smoke";

const evidenceId = "8c9eb29d-9f39-4f47-a328-1f9f7c6db001";
const sourceId = 15;

function response(body: unknown, status = 200, headers?: HeadersInit) {
  return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers });
}

describe("local smoke steps", () => {
  it("uses the real route sequence, treats Python 401 as expected, and confines the session token to Next", async () => {
    const requests: Array<{ url: string; session: string | null }> = [];
    const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = input instanceof Request ? input.url : input.toString();
      requests.push({ url, session: new Headers(init?.headers).get("authorization") });
      if (url.endsWith("/api/health")) return response({ ok: true });
      if (url.endsWith("/api/chats")) return response({ id: "chat-1" }, 201);
      if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
      if (url.endsWith("/api/sources/reserve")) return response({
        source: { id: sourceId }, uploadPath: "sources/user/15/scribe-smoke.txt", clientToken: "blob-capability",
      });
      if (url.endsWith("/api/sources/process-now")) return response({ ok: true, ticked: true });
      if (url.endsWith("/api/chat?chatId=chat-1")) return response([
        { type: "text-start", id: "text-1" },
        { type: "text-delta", id: "text-1", delta: "It allows 17 days [E1]." },
        { type: "tool-output-available", toolCallId: "call-1", output: { type: "rag_search_result", evidence: { items: [
          { id: evidenceId, label: "E1", source_id: sourceId, source_name: "scribe-smoke.txt" },
        ] } } },
        { type: "text-end", id: "text-1" },
      ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n");
      if (url.endsWith(`/api/evidence/${evidenceId}`)) return response({ itemId: evidenceId, sourceDeleted: false, sourceId, quote: "The policy allows 17 days of annual leave." });
      return response({ error: "unexpected request" }, 404);
    });
    const uploads: Array<{ pathname: string; token: string; file: File }> = [];
    const wait = vi.fn(async () => undefined);
    const steps = await runSmoke({
      baseUrl: "http://localhost:3000",
      sessionToken: "clerk-session-secret",
      fetcher,
      uploader: async (upload) => { uploads.push(upload); },
      wait,
    });

    expect(steps.map((step) => step.ok)).toEqual([true, true, true, true, true]);
    expect(steps[1].detail).toContain("expected 401");
    expect(steps[3].detail).toContain("answer states 17");
    expect(wait).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(1);
    expect(uploads[0].token).toBe("blob-capability");
    expect(uploads[0].file.name).toBe("scribe-smoke.txt");
    expect(requests.find((request) => request.url.endsWith("/api/py/health"))?.session).toBeNull();
    expect(requests.find((request) => request.url.endsWith("/api/health"))?.session).toBeNull();
    expect(requests.filter((request) => request.url.startsWith("http://localhost:3000") &&
      !request.url.endsWith("/api/health") && !request.url.endsWith("/api/py/health"))
      .every((request) => request.session === "Bearer clerk-session-secret")).toBe(true);
    expect(requests.some((request) => request.url.includes(evidenceId))).toBe(true);
    expect(requests.some((request) => new URL(request.url).origin !== "http://localhost:3000")).toBe(false);
  });

  it("fails steps on bad health or missing citations and keeps failure detail sanitized", async () => {
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith("/api/health")) return response({ ok: false }, 503);
      if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
      if (url.endsWith("/api/sources/reserve")) return response({ source: { id: 1 }, uploadPath: "p", clientToken: "b" });
      if (url.endsWith("/api/sources/process-now")) return response({ error: "not available" }, 503);
      if (url.endsWith("/api/chat?chatId=chat-1")) return response("data: [DONE]\n");
      return response({}, 404);
    });
    const steps = await runSmoke({ baseUrl: "http://localhost:3000", sessionToken: "private-token", fetcher,
      uploader: async () => undefined });
    expect(steps[0]).toMatchObject({ ok: false, detail: "HTTP 503" });
    expect(steps[2]).toMatchObject({ ok: false, detail: "HTTP 503" });
    expect(steps[3]).toMatchObject({ ok: false, detail: "skipped after upload or queue kick failed" });
    expect(steps[4]).toMatchObject({ ok: false, detail: "failed" });
    expect(fetcher.mock.calls.some(([input]) => String(input).endsWith("/api/chat"))).toBe(false);
    expect(JSON.stringify(steps)).not.toContain("private-token");
  });

  it("waits after a not-ready answer, then accepts only a cited answer from the uploaded source", async () => {
    let chatCalls = 0;
    const wait = vi.fn(async () => undefined);
    const answer = (text: string, id = evidenceId, citedSourceId = sourceId, name = "scribe-smoke.txt") => [
      { type: "text-start", id: "t" },
      { type: "text-delta", id: "t", delta: text },
      { type: "tool-output-available", toolCallId: "c", output: { type: "rag_search_result", evidence: { items: [
        { id, label: "E1", source_id: citedSourceId, source_name: name },
      ] } } },
      { type: "text-end", id: "t" },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith("/api/health")) return response({ ok: true });
      if (url.endsWith("/api/chats")) return response({ id: "chat-1" }, 201);
      if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
      if (url.endsWith("/api/sources/reserve")) return response({ source: { id: sourceId }, uploadPath: "p", clientToken: "b" });
      if (url.endsWith("/api/sources/process-now")) return response({ ok: true, ticked: true });
      if (url.endsWith("/api/chat?chatId=chat-1")) {
        chatCalls += 1;
        return response(chatCalls === 1 ? answer("No sources are ready yet.") : answer("It allows 17 days [E1]."));
      }
      if (url.endsWith(`/api/evidence/${evidenceId}`)) return response({ itemId: evidenceId, sourceDeleted: false, sourceId, quote: "17 days of annual leave" });
      return response({}, 404);
    });
    const steps = await runSmoke({ baseUrl: "http://localhost:3000", sessionToken: "session", fetcher, wait,
      uploader: async () => undefined });
    expect(chatCalls).toBe(2);
    expect(wait).toHaveBeenCalledTimes(1);
    expect(steps[3].ok).toBe(true);
    expect(steps[4].ok).toBe(true);
  });

  it("bounds not-ready retries and rejects citations to another source", async () => {
    let chatCalls = 0;
    const wait = vi.fn(async () => undefined);
    const fetched: string[] = [];
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      fetched.push(url);
      if (url.endsWith("/api/health")) return response({ ok: true });
      if (url.endsWith("/api/chats")) return response({ id: "chat-1" }, 201);
      if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
      if (url.endsWith("/api/sources/reserve")) return response({ source: { id: sourceId }, uploadPath: "p", clientToken: "b" });
      if (url.endsWith("/api/sources/process-now")) return response({ ok: true });
      if (url.endsWith("/api/chat?chatId=chat-1")) {
        chatCalls += 1;
        return response(`data: ${JSON.stringify({ type: "text-delta", id: "t", delta: "17 days [E1]" })}\n\ndata: ${JSON.stringify({
          type: "tool-output-available", toolCallId: "c", output: { type: "rag_search_result", evidence: { items: [
            { id: evidenceId, label: "E1", source_id: 999, source_name: "other.txt" },
          ] } },
        })}\n\ndata: [DONE]\n`);
      }
      return response({}, 404);
    });
    const steps = await runSmoke({ baseUrl: "http://localhost:3000", sessionToken: "session", fetcher, wait,
      uploader: async () => undefined });
    expect(chatCalls).toBe(4);
    expect(wait).toHaveBeenCalledTimes(3);
    expect(steps[3]).toMatchObject({ ok: false, detail: expect.stringMatching(/^no answer that states 17 and cites the uploaded source/) });
    expect(steps[4]).toMatchObject({ ok: false, detail: "failed" });
    expect(fetched.some((url) => url.includes("/api/evidence/"))).toBe(false);
  });

  it("stops after the bounded readiness attempts when answers abstain or omit citations", async () => {
    let chatCalls = 0;
    const wait = vi.fn(async () => undefined);
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith("/api/health")) return response({ ok: true });
      if (url.endsWith("/api/chats")) return response({ id: "chat-1" }, 201);
      if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
      if (url.endsWith("/api/sources/reserve")) return response({ source: { id: sourceId }, uploadPath: "p", clientToken: "b" });
      if (url.endsWith("/api/sources/process-now")) return response({ ok: true, ticked: true });
      if (url.endsWith("/api/chat?chatId=chat-1")) {
        chatCalls += 1;
        return response(`data: ${JSON.stringify({ type: "text-delta", id: "t", delta: "No indexed source is available yet." })}\n\ndata: [DONE]\n`);
      }
      return response({}, 404);
    });
    const steps = await runSmoke({ baseUrl: "http://localhost:3000", sessionToken: "session", fetcher, wait,
      uploader: async () => undefined });
    expect(chatCalls).toBe(4);
    expect(wait).toHaveBeenCalledTimes(3);
    expect(steps[3]).toMatchObject({ ok: false, detail: "no answer that states 17 and cites the uploaded source, after 4 attempts" });
    expect(steps[4]).toMatchObject({ ok: false, detail: "failed" });
    expect(fetcher.mock.calls.some(([input]) => String(input).includes("/api/evidence/"))).toBe(false);
  });

  it("rejects an opened response for a different evidence item even when source and quote match", async () => {
    const answer = [
      { type: "text-delta", id: "t", delta: "It allows 17 days [E1]." },
      { type: "tool-output-available", toolCallId: "c", output: { type: "rag_search_result", evidence: { items: [
        { id: evidenceId, label: "E1", source_id: sourceId, source_name: "scribe-smoke.txt" },
      ] } } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    const fetcher = vi.fn(async (input: string | URL | Request) => {
      const url = input instanceof Request ? input.url : input.toString();
      if (url.endsWith("/api/health")) return response({ ok: true });
      if (url.endsWith("/api/chats")) return response({ id: "chat-1" }, 201);
      if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
      if (url.endsWith("/api/sources/reserve")) return response({ source: { id: sourceId }, uploadPath: "p", clientToken: "b" });
      if (url.endsWith("/api/sources/process-now")) return response({ ok: true });
      if (url.endsWith("/api/chat?chatId=chat-1")) return response(answer);
      if (url.endsWith(`/api/evidence/${evidenceId}`)) return response({
        itemId: "a1d6e319-7c02-4e36-a91d-875f1d3cbaaa", sourceDeleted: false, sourceId,
        quote: "The policy allows 17 days of annual leave.",
      });
      return response({}, 404);
    });
    const steps = await runSmoke({ baseUrl: "http://localhost:3000", sessionToken: "session", fetcher,
      uploader: async () => undefined, wait: async () => undefined });
    expect(steps[3].ok).toBe(true);
    expect(steps[4]).toMatchObject({ ok: false, detail: "failed" });
  });

  describe("getting past the front door of a deployment", () => {
    type Sent = { url: URL; headers: Headers };
    /** What the script sends to a deployment that answers `answers`, and nothing useful otherwise. */
    async function sentTo(answers: (url: URL, call: number) => Response | undefined, options: Partial<Parameters<typeof runSmoke>[0]> = {}) {
      const sent: Sent[] = [];
      const wait = vi.fn(async () => undefined);
      const steps = await runSmoke({
        baseUrl: "https://preview.example.com", sessionToken: "session", uploader: async () => undefined, wait,
        fetcher: async (input, init) => {
          const url = new URL(String(input));
          sent.push({ url, headers: new Headers(init?.headers) });
          const call = sent.filter((request) => request.url.pathname === url.pathname).length;
          return answers(url, call) ?? ({
            "/api/health": response({ ok: true }),
            "/api/chats": response({ id: "chat-1" }, 201),
            "/api/py/health": response({ detail: "unauthorized" }, 401),
            "/api/sources/reserve": response({ source: { id: sourceId }, uploadPath: "p", clientToken: "b" }),
            "/api/sources/process-now": response({ ok: true }),
          }[url.pathname] ?? response({}, 404));
        },
        ...options,
      });
      return { sent, steps, wait };
    }

    it.each(["pk_test", "pk_live"])("sends a session that Clerk accepts without a browser (%s)", async (kind) => {
      const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
      const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
      const now = Math.floor(Date.now() / 1000);
      const unsigned = `${part({ alg: "RS256", typ: "JWT", kid: "test" })}.${part({ sub: "user_1", sid: "sess_1", iss: "https://clerk.example.com", iat: now - 5, nbf: now - 5, exp: now + 55 })}`;
      const token = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), privateKey).toString("base64url")}`;
      const clerk = createClerkClient({
        publishableKey: `${kind}_${Buffer.from("clerk.example.com$").toString("base64")}`,
        secretKey: kind.replace("pk", "sk") + "_not_a_real_key",
        jwtKey: publicKey.export({ type: "spki", format: "pem" }).toString(),
      });
      const signedIn = async (headers: HeadersInit) =>
        (await clerk.authenticateRequest(new Request("https://preview.example.com/api/sources/reserve", { method: "POST", headers }))).isAuthenticated;

      const { sent } = await sentTo(() => undefined, { sessionToken: token });
      const reserve = sent.find(({ url }) => url.pathname === "/api/sources/reserve")!;
      expect(await signedIn(reserve.headers)).toBe(true);
      expect(await signedIn({ cookie: `__session=${token}` })).toBe(false); // why the token is not sent as the cookie it came from
    });

    it("asks for a new session token before every request, because Clerk's live for a minute", async () => {
      let minted = 0;
      const { sent } = await sentTo(() => undefined, { sessionToken: async () => `token-${(minted += 1)}` });
      const used = sent.map(({ headers }) => headers.get("authorization")).filter(Boolean);
      expect(used.length).toBeGreaterThan(2);
      expect(used).toEqual(used.map((_, i) => `Bearer token-${i + 1}`));
    });

    it("opens a protected preview with its bypass secret, and says so when the page of the protection answers instead", async () => {
      const { sent, steps } = await sentTo(() => undefined, { bypassSecret: "door-key" });
      expect(sent.every(({ url, headers }) => url.origin === "https://preview.example.com" && headers.get("x-vercel-protection-bypass") === "door-key")).toBe(true);
      expect(steps[1].ok).toBe(true);
      expect(JSON.stringify(steps)).not.toContain("door-key");

      const locked = await sentTo(() => response("<html>Authentication Required</html>", 401));
      for (const step of locked.steps.slice(0, 2)) { // neither request carries a session, so the session is not to blame
        expect(step.ok).toBe(false);
        expect(step.detail).toContain("VERCEL_AUTOMATION_BYPASS_SECRET");
        expect(step.detail).not.toContain("session is not accepted");
      }
    });

    it("accepts an answer of the legacy engine, which has no stored passages, and says what it could not check", async () => {
      const legacy = (fileId: number, evidence?: object) => (url: URL) => url.pathname === "/api/chat" ? response([
        { type: "text-delta", id: "t", delta: "It allows 17 days [scribe-smoke.txt](/api/files/15)." },
        { type: "tool-output-available", toolCallId: "c", output: { type: "rag_search_result", chunks: [{ fileId, fileName: "scribe-smoke.txt" }], evidence } },
      ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("")) : undefined;
      const { steps } = await sentTo(legacy(sourceId));
      expect(steps[3]).toMatchObject({ ok: true });
      expect(steps[4]).toMatchObject({ ok: false, skipped: true });
      // another source, or a Python answer without a label, is no proof
      expect((await sentTo(legacy(999), { attempts: 1 })).steps[3].ok).toBe(false);
      expect((await sentTo(legacy(sourceId, { items: [] }), { attempts: 1 })).steps[3].ok).toBe(false);
    });

    it("names a session that is not accepted", async () => {
      const { steps } = await sentTo((url) => (url.pathname.startsWith("/api/sources") ? response({ error: "x" }, 401) : undefined));
      expect(steps[2]).toMatchObject({ ok: false });
      expect(steps[2].detail).toMatch(/^HTTP 401.*session/);
    });

    it("waits as long as the limit for questions says, but not for a daily limit", async () => {
      const limited = (seconds: string) => (url: URL) =>
        url.pathname === "/api/chat" ? response("Too many requests", 429, { "retry-after": seconds }) : undefined;
      const minute = await sentTo(limited("42"), { attempts: 3 });
      expect(minute.sent.filter(({ url }) => url.pathname === "/api/chat")).toHaveLength(3);
      expect(minute.wait.mock.calls).toEqual([[42_000], [42_000]]);
      const day = await sentTo(limited("30000"), { attempts: 3 });
      expect(day.wait).not.toHaveBeenCalled();
      expect(day.steps[3].detail).toContain("limit");
    });

    it("asks in a conversation of its own, and asks again as a retry of the same question", async () => {
      const asked: Array<{ chat: string | null; id: string }> = [];
      const run = () => sentTo(() => undefined, {
        attempts: 2,
        fetcher: async (input, init) => {
          const url = new URL(String(input));
          if (url.pathname === "/api/chats") return response({ id: "chat-1" }, 201);
          if (url.pathname !== "/api/chat") return url.pathname === "/api/sources/reserve"
            ? response({ source: { id: sourceId }, uploadPath: "p", clientToken: "b" }) : response({ ok: true });
          asked.push({ chat: url.searchParams.get("chatId"), id: JSON.parse(String(init?.body)).messages[0].id });
          return response("data: [DONE]\n");
        },
      });
      await run();
      await run();
      const [first, again, nextRun] = asked;
      expect(first.chat).toBe("chat-1"); // the route refuses a question without a conversation
      expect(again).toEqual(first);
      expect(nextRun.id).not.toBe(first.id); // message ids are unique in the whole database, so a fixed one works only once
    });
  });

  describe("lifecycle steps (update and delete)", () => {
    const evidenceV2 = "5d3c1f10-7b7a-4c6e-9a0f-3f6a9d2e7b22";
    const sse = (text: string, id: string, source = sourceId) => [
      { type: "text-delta", id: "t", delta: text },
      { type: "tool-output-available", toolCallId: "c", output: { type: "rag_search_result", evidence: { items: [
        { id, label: "E1", source_id: source, source_name: "scribe-smoke.txt" },
      ] } } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n";

    /** The answer after a search with this result, or without any search. */
    const answered = (text: string, output?: object) => [
      ...(output ? [{ type: "tool-output-available", toolCallId: "c", output }] : []),
      { type: "text-delta", id: "t", delta: text },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("") + "data: [DONE]\n";
    const NOTHING_FOUND = answered("Your documents do not say.", { type: "rag_search_result", status: "insufficient", chunks: [] });
    function app(opts: { engine409?: boolean; afterDelete?: string; deletedQuoteLeak?: boolean } = {}) {
      const state = { version2: false, deleted: false, requests: [] as string[] };
      const fetcher = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString();
        state.requests.push(`${init?.method ?? "GET"} ${new URL(url).pathname}`);
        if (url.endsWith("/api/health")) return response({ ok: true });
        if (url.endsWith("/api/chats")) return response({ id: "chat-1" }, 201);
        if (url.endsWith("/api/py/health")) return response({ detail: "unauthorized" }, 401);
        if (url.endsWith("/api/sources/reserve")) return response({ source: { id: sourceId }, uploadPath: "sources/u/15/scribe-smoke.txt", clientToken: "t1" });
        if (url.endsWith("/api/sources/process-now")) return response({ ok: true });
        if (url.endsWith(`/api/sources/${sourceId}/versions`)) {
          if (opts.engine409) return response({ code: "engine_unsupported" }, 409);
          state.version2 = true;
          return response({ ok: true, version: { id: "v2", versionNumber: 2 }, uploadPath: "sources/u/15/v2/scribe-smoke.txt", clientToken: "t2" });
        }
        if (url.endsWith("/api/chats/chat-1") && init?.method === "DELETE") return response({ ok: true });
        if (url.endsWith(`/api/sources/${sourceId}`) && init?.method === "DELETE") {
          state.deleted = true;
          return response({ ok: true });
        }
        if (url.endsWith("/api/chat?chatId=chat-1")) {
          if (state.deleted) return response(opts.afterDelete ?? NOTHING_FOUND);
          return state.version2 ? response(sse("It allows 21 days [E1].", evidenceV2)) : response(sse("It allows 17 days [E1].", evidenceId));
        }
        if (url.endsWith(`/api/evidence/${evidenceId}`)) {
          if (state.deleted) return opts.deletedQuoteLeak
            ? response({ itemId: evidenceId, sourceDeleted: true, quote: "leaked" })
            : response({ itemId: evidenceId, sourceDeleted: true, notice: "deleted" });
          return response({ itemId: evidenceId, sourceDeleted: false, sourceId, quote: "The policy allows 17 days of annual leave." });
        }
        if (url.endsWith(`/api/evidence/${evidenceV2}`)) {
          return state.deleted ? response({ error: { code: "NOT_FOUND" } }, 404)
            : response({ itemId: evidenceV2, sourceDeleted: false, sourceId, versionNumber: 2, quote: "The policy allows 21 days of annual leave." });
        }
        return response({}, 404);
      });
      return { fetcher, state };
    }
    const run = (fetcher: Fetcher, extra: Record<string, unknown> = {}) => runSmoke({
      baseUrl: "http://localhost:3000", sessionToken: "session", fetcher, uploader: async () => undefined, wait: async () => undefined,
      lifecycle: true, ...extra,
    });
    type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

    it("adds update and delete steps in order, and every one passes against a well-behaved deployment", async () => {
      const { fetcher, state } = app();
      const steps = await run(fetcher);
      expect(steps.map((s) => s.name).slice(5)).toEqual([
        "update: upload version 2", "update: answer reflects version 2", "update: citation opens at version 2",
        "delete: remove the Source", "delete: citation withheld", "delete: answers no longer cite it",
        "delete: remove the conversations",
      ]);
      expect(steps.map((s) => s.ok)).toEqual(Array(12).fill(true));
      expect(state.requests).toContain(`DELETE /api/sources/${sourceId}`);
      // nothing of the run stays behind: one conversation for each of the three questions
      expect(state.requests.filter((request) => request === "DELETE /api/chats/chat-1")).toHaveLength(3);
      expect(JSON.stringify(steps)).not.toContain("session");
    });

    it("is off unless requested, so the local run stays five steps", async () => {
      const { fetcher } = app();
      const steps = await runSmoke({ baseUrl: "http://localhost:3000", sessionToken: "session", fetcher, uploader: async () => undefined, wait: async () => undefined });
      expect(steps).toHaveLength(5);
    });

    it("marks update as SKIPPED (not passed) when the deployment is not on the Python engine, and still tests delete", async () => {
      const { fetcher } = app({ engine409: true });
      const steps = await run(fetcher);
      const update = steps.filter((s) => s.name.startsWith("update"));
      expect(update).toHaveLength(3);
      expect(update.every((s) => s.skipped === true && s.ok === false && s.detail.startsWith("SKIPPED"))).toBe(true);
      expect(steps.filter((s) => s.name.startsWith("delete")).every((s) => s.ok)).toBe(true);
    });

    it("does not call it a failure that the legacy engine has no citation to withhold, and still tests delete", async () => {
      const found = (text: string, chunks: object[]) => answered(text, { type: "rag_search_result", status: chunks.length ? "retrieved" : "empty", chunks });
      const { fetcher, state } = app({ engine409: true, afterDelete: found("Your documents do not say.", []) });
      const steps = await run(async (input, init) =>
        String(input).includes("/api/chat?") && !state.deleted ? response(found("It allows 17 days.", [{ fileId: sourceId }])) : fetcher(input, init));
      expect(steps.filter((s) => s.name.startsWith("delete")).map((s) => [s.name, s.ok ? "PASS" : s.skipped ? "SKIP" : "FAIL"])).toEqual([
        ["delete: remove the Source", "PASS"],
        ["delete: citation withheld", "SKIP"],
        ["delete: answers no longer cite it", "PASS"],
        ["delete: remove the conversations", "PASS"],
      ]);
    });

    it("treats a 409 that is not the engine flag as a failure, not a skip", async () => {
      const { fetcher } = app();
      const conflicting = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.endsWith(`/api/sources/${sourceId}/versions`)) return response({ code: "no_active_version" }, 409);
        return fetcher(input, init);
      });
      const steps = await run(conflicting as never);
      const upload = steps.find((s) => s.name === "update: upload version 2")!;
      expect(upload).toMatchObject({ ok: false, detail: "failed" });
      expect(upload.skipped).toBeUndefined();
    });

    it("is not disturbed by the file of a run that was interrupted, and has a text of its own", async () => {
      const uploaded: string[] = [];
      const { fetcher } = app();
      const withLeftover = async (input: string | URL | Request, init?: RequestInit) => {
        const result = await fetcher(input, init);
        if (!String(input).includes("/api/chat?")) return result;
        const leftover = sse("Another fixture allows 17 days [E7]. ", "00000000-0000-4000-8000-000000000000", 3).replaceAll('"E1"', '"E7"');
        return response(leftover.replace("data: [DONE]\n", "") + (await result.text()));
      };
      const uploader = async ({ file }: { file: File }) => void uploaded.push(await file.text());
      const steps = await run(withLeftover, { uploader });
      await run(app().fetcher, { uploader });
      expect(steps.filter((s) => !s.ok)).toEqual([]);
      expect(uploaded).toHaveLength(4);
      expect(uploaded[1]).toBe(uploaded[0].replace("17", "21"));
      expect(uploaded[2]).not.toBe(uploaded[0]);
    });

    it("does not call a delete proven when the citation never opened before it, but still deletes", async () => {
      const { fetcher, state } = app();
      const neverOpens = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.includes("/api/evidence/") && init?.method === undefined && url.includes(evidenceV2)) return response({ error: { code: "NOT_FOUND" } }, 404);
        return fetcher(input, init);
      });
      const steps = await run(neverOpens as never);
      expect(steps.find((s) => s.name === "delete: remove the Source")).toMatchObject({ ok: false, detail: expect.stringMatching(/^deleted, but/) });
      expect(state.requests).toContain(`DELETE /api/sources/${sourceId}`);
    });

    it("fails when a deleted Source still exposes its quote or is still cited in answers", async () => {
      const leak = await run(app({ deletedQuoteLeak: true }).fetcher);
      // after update the reopened citation is the v2 id, which 404s; the leak is checked on the v1 id when no v2 exists
      const leakNoUpdate = await run(app({ engine409: true, deletedQuoteLeak: true }).fetcher);
      expect(leakNoUpdate.find((s) => s.name === "delete: citation withheld")?.ok).toBe(false);
      expect(leak.find((s) => s.name === "delete: remove the Source")?.ok).toBe(true);
    });

    const legacyHit = [
      { type: "text-delta", id: "t", delta: "It allows 21 days." },
      { type: "tool-output-available", toolCallId: "c", output: { type: "rag_search_result", chunks: [{ fileId: sourceId, fileName: "scribe-smoke.txt" }] } },
    ].map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
    it.each([
      ["the deleted Source is still cited", sse("17 days [E1]", evidenceId), "still found"],
      ["the legacy engine still finds it", legacyHit, "still found"],
      ["the search did not work", answered("Search unavailable. Please retry.", unavailableResult("q", "timeout")), "no search"],
      ["the model answered without a search", answered("It allows 21 days."), "no search"],
      ["the model failed, so there was no answer", `data: ${JSON.stringify({ type: "error", errorText: "x" })}\n\ndata: [DONE]\n`, "no answer"],
    ])("does not pass the question after the delete when %s", async (_case, afterDelete, detail) => {
      const steps = await run(app({ afterDelete }).fetcher);
      expect(steps.find((s) => s.name === "delete: answers no longer cite it")).toMatchObject({ ok: false, detail: expect.stringContaining(detail) });
    });

    it.each([
      ["the upload breaks off", { uploader: async () => { throw new Error("connection lost"); } }, ""],
      ["the file cannot be queued", {}, "/api/sources/process-now"],
    ])("deletes the Source it reserved when %s, and says so", async (_case, extra, failing) => {
      const { fetcher, state } = app();
      const steps = await run(async (input, init) => {
        if (new URL(String(input)).pathname === failing) return response({ error: "x" }, 500);
        return fetcher(input, init);
      }, extra);
      expect(state.requests).toContain(`DELETE /api/sources/${sourceId}`);
      expect(steps.find((s) => s.name === "delete: remove the Source")).toMatchObject({ ok: false, detail: expect.stringMatching(/^deleted, but/) });
    });

    it("rejects an update whose answer still states the old value", async () => {
      const { fetcher } = app();
      const stale = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : input.toString();
        if (url.endsWith("/api/chat?chatId=chat-1")) return response(sse("It allows 17 days and 21 days [E1].", evidenceId));
        return fetcher(input, init);
      });
      const steps = await run(stale as never, { attempts: 2 });
      expect(steps.find((s) => s.name === "update: answer reflects version 2")?.ok).toBe(false);
    });
  });
});
