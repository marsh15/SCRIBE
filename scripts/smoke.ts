import { createClerkClient } from "@clerk/nextjs/server";
import { put } from "@vercel/blob/client";
import { splitClaims } from "../lib/evidence/claims";

type Fetcher = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type Uploader = (input: { pathname: string; token: string; file: File }) => Promise<void>;
type EvidenceItem = { id: string; label: string; sourceId: number; sourceName: string };

export type SmokeStep = { name: string; ok: boolean; detail: string; skipped?: boolean };

/** Its text is written here and holds nothing private, so the report shows it. Any other error is only reported as "failed". */
class StepFailure extends Error {}

const LOCKED = "On a protected preview set VERCEL_AUTOMATION_BYPASS_SECRET";

/** The answer to a signed-in request. */
function checked(response: Response) {
  if (response.status === 401) throw new StepFailure("HTTP 401: the session is not accepted (wrong, expired or of another Clerk instance)");
  if (!response.ok) throw new StepFailure(`HTTP ${response.status}`);
  return response;
}

async function checkedJson(response: Response) {
  return checked(response).json() as Promise<Record<string, unknown>>;
}

function parseChatSse(sse: string) {
  let answer = "";
  const evidence = new Map<string, EvidenceItem>();
  /** Sources that a search of the legacy engine found. It stores no passages, so its results have no `evidence` at all. */
  const legacySources = new Set<number>();
  /** How each search of the turn ended: "retrieved", "empty", "insufficient", "failed" or "unavailable". */
  const searches: unknown[] = [];
  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith("data: ") || line === "data: [DONE]") continue;
    try {
      const event = JSON.parse(line.slice(6)) as Record<string, unknown>;
      if (event.type === "text-delta" && typeof event.delta === "string") answer += event.delta;
      const candidates = [event.output, event.result, event];
      for (const candidate of candidates) {
        if (!candidate || typeof candidate !== "object") continue;
        const result = candidate as { type?: string; status?: unknown; chunks?: Array<{ fileId?: unknown }>; evidence?: { items?: Array<{
          id?: unknown; label?: unknown; source_id?: unknown; sourceId?: unknown; source_name?: unknown; sourceName?: unknown;
        }> } };
        if (result.type !== "rag_search_result") continue;
        searches.push(result.status);
        if (!result.evidence) for (const { fileId } of result.chunks ?? []) if (typeof fileId === "number") legacySources.add(fileId);
        for (const item of result.evidence?.items ?? []) {
          const id = item.id;
          const label = item.label;
          const sourceId = item.source_id ?? item.sourceId;
          const sourceName = item.source_name ?? item.sourceName;
          if (typeof id === "string" && typeof label === "string" && typeof sourceId === "number" && typeof sourceName === "string") {
            evidence.set(label, { id, label, sourceId, sourceName });
          }
        }
      }
    } catch {
      // Ignore malformed or non-JSON SSE data without exposing response content.
    }
  }
  return { answer, evidence, legacySources, searches };
}

/** The callable flow is injected so tests exercise orchestration without Blob or provider traffic. */
export async function runSmoke(options: {
  baseUrl: string;
  /** A Clerk session token, or a way to get one. They live for 60 seconds, so a longer run needs the second. */
  sessionToken: string | (() => Promise<string>);
  /** Opens a preview that is behind Vercel's deployment protection. */
  bypassSecret?: string;
  fetcher?: Fetcher;
  uploader?: Uploader;
  wait?: (ms: number) => Promise<void>;
  /** Also exercise update (a second version) and delete. Needs INGEST_ENGINE=python for the update step. */
  lifecycle?: boolean;
  /** Readiness polls per question (default 4 for a local run; a preview that indexes through the tick chain needs more). */
  attempts?: number;
  waitMs?: number;
}): Promise<SmokeStep[]> {
  const base = new URL(options.baseUrl);
  const fetcher = options.fetcher ?? fetch;
  const steps: SmokeStep[] = [];
  const wait = options.wait ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
  const maxAttempts = options.attempts ?? 4;
  const waitMs = options.waitMs ?? 1000;
  // A run that was interrupted leaves its file behind. With a name of its own, this run does not ask about that one.
  const fixture = crypto.randomUUID().slice(0, 4);
  const fixtureFile = (days: number) =>
    new File([`Scribe smoke fixture ${fixture} allows ${days} days of annual leave.\n`], "scribe-smoke.txt", { type: "text/plain" });
  const question = `How many days of annual leave does smoke fixture ${fixture} allow? Cite the source.`;
  let uploadedSourceId: number | null = null;
  let uploadReady = false;
  const record = async (name: string, run: () => Promise<string>) => {
    try {
      steps.push({ name, ok: true, detail: await run() });
    } catch (error) {
      steps.push({ name, ok: false, detail: error instanceof StepFailure ? error.message : "failed" });
    }
  };
  /** A request to the deployment without a session. The secrets stay there: no other host, and no redirect to one. */
  const siteFetch = (path: string, init: RequestInit = {}) => {
    const target = new URL(path, base);
    if (target.origin !== base.origin) throw new Error("cross-origin app request refused");
    const headers = new Headers(init.headers);
    if (options.bypassSecret) headers.set("x-vercel-protection-bypass", options.bypassSecret);
    return fetcher(target, { ...init, headers, redirect: "manual" });
  };
  /** The same, signed in. Clerk ignores a lone `__session` cookie, because a browser sends others with it; a header is enough. */
  const appFetch = async (path: string, init: RequestInit = {}) => {
    const token = typeof options.sessionToken === "string" ? options.sessionToken : await options.sessionToken();
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${token}`);
    return siteFetch(path, { ...init, headers });
  };
  const appPost = (path: string, body: unknown) =>
    appFetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const chatIds: string[] = [];
  /**
   * The question in a conversation of its own, so that no earlier answer influences the next one. Calling the result again
   * asks again the way the app does after a failure: the same message, whose answer is replaced.
   */
  const newQuestion = async () => {
    const { id: chatId } = await checkedJson(await appPost("/api/chats", { title: "Smoke test" }));
    if (typeof chatId !== "string") throw new Error("no conversation");
    chatIds.push(chatId);
    const messages = [{ id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: question }] }];
    return () => appPost(`/api/chat?chatId=${encodeURIComponent(chatId)}`, { messages });
  };
  const evidenceUrl = (id: string) => `/api/evidence/${encodeURIComponent(id)}`;

  await record("Next health", async () => {
    const response = await siteFetch("/api/health");
    if (response.status === 401) throw new StepFailure(`HTTP 401, although this page needs no session. ${LOCKED}`);
    const body = await checkedJson(response);
    if (body.ok !== true) throw new Error("health unavailable");
    return "200 OK";
  });

  await record("Python health auth guard / reachability (expected 401)", async () => {
    const response = await siteFetch("/api/py/health");
    if (response.status !== 401) throw new StepFailure(`HTTP ${response.status} instead of 401`);
    const body = (await response.json().catch(() => null)) as { detail?: unknown } | null;
    if (body?.detail !== "unauthorized") {
      throw new StepFailure(`401, but not from the Python service. ${LOCKED}`);
    }
    return "expected 401; confirms Python route auth boundary/reachability, not authorized deep health";
  });

  await record("reserve, upload fixture, kick ingestion", async () => {
    const file = fixtureFile(17);
    const reservation = await checkedJson(await appPost("/api/sources/reserve", { name: file.name, size: file.size, type: file.type })) as {
      source?: { id?: number }; uploadPath?: string; clientToken?: string;
    };
    if (!reservation.source?.id || !reservation.uploadPath || !reservation.clientToken) throw new Error("bad reservation");
    uploadedSourceId = reservation.source.id;
    if (options.uploader) {
      await options.uploader({ pathname: reservation.uploadPath, token: reservation.clientToken, file });
    } else {
      // This follows the same client-token Blob upload used by useSourceUpload; no session is sent to Blob.
      await put(reservation.uploadPath, file, {
        access: "private", token: reservation.clientToken, contentType: file.type,
      });
    }
    const kicked = await checkedJson(await appPost("/api/sources/process-now", { sourceId: reservation.source.id }));
    if (kicked.ok !== true) throw new Error("ingestion kick failed");
    uploadReady = true;
    return `source ${reservation.source.id} uploaded`;
  });

  let evidenceId: string | null = null;
  let legacyEngine = false;
  /**
   * Ask until a sentence of the answer states `days`, not `former`, and cites the uploaded source. Returns the cited evidence item, which only
   * the legacy engine lacks.
   */
  const askUntil = async (days: number, former?: number) => {
    const states = (text: string) => new RegExp(`\\b${days}\\b`).test(text) && !(former && new RegExp(`\\b${former}\\b`).test(text));
    const ask = await newQuestion();
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const response = await ask();
      if (response.status === 429) {
        const seconds = Number(response.headers.get("retry-after")) || 60;
        if (seconds > 60) throw new StepFailure("HTTP 429: the daily limit for questions is used up");
        if (attempt < maxAttempts) await wait(seconds * 1000);
        continue;
      }
      const parsed = parseChatSse(await checked(response).text());
      const cited = splitClaims(parsed.answer).flatMap(({ text, labels }) => {
        const item = labels.map((label) => parsed.evidence.get(label)).find((found) => found?.sourceId === uploadedSourceId);
        return item?.sourceName === "scribe-smoke.txt" ? [{ text, item }] : [];
      });
      if (cited.length > 0 && states(cited.map(({ text }) => text).join("\n"))) {
        const { item } = cited[0];
        return { item, detail: `answer states ${days}${former ? `, not ${former},` : ""} and cites the uploaded source (${item.label})` };
      }
      if (states(parsed.answer) && uploadedSourceId !== null && parsed.legacySources.has(uploadedSourceId)) {
        legacyEngine = true;
        return { item: null, detail: `answer states ${days}, found in the uploaded source (legacy engine)` };
      }
      if (attempt < maxAttempts) await wait(waitMs);
    }
    throw new StepFailure(`no answer that states ${days}${former ? `, not ${former},` : ""} and cites the uploaded source, after ${maxAttempts} attempts`);
  };
  if (!uploadReady || uploadedSourceId === null) {
    steps.push({ name: "ask question (chat UI message SSE)", ok: false, detail: "skipped after upload or queue kick failed" });
  } else await record("ask question (chat UI message SSE)", async () => {
    const { item, detail } = await askUntil(17);
    evidenceId = item?.id ?? null;
    return detail;
  });

  if (legacyEngine) {
    steps.push({ name: "open returned citation", ok: false, skipped: true, detail: "SKIPPED: the legacy engine stores no passages to open" });
  } else await record("open returned citation", async () => {
    if (!uploadReady || !evidenceId || uploadedSourceId === null) throw new Error("citation unavailable");
    const body = await checkedJson(await appFetch(evidenceUrl(evidenceId)));
    if (body.itemId !== evidenceId || body.sourceDeleted !== false || body.sourceId !== uploadedSourceId || typeof body.quote !== "string" || !/\b17 days\b/i.test(body.quote)) {
      throw new Error("opened evidence did not match fixture");
    }
    return "citation opened";
  });


  /** Update (a second version while the first stays searchable) and delete, in the order a user would do them. */
  const lifecycle = async () => {
    const sourceId = uploadedSourceId;
    const deleteSource = async () => {
      if ((await checkedJson(await appFetch(`/api/sources/${sourceId}`, { method: "DELETE" }))).ok !== true) throw new Error("delete failed");
    };
    if (!uploadReady || sourceId === null) {
      for (const name of ["update: upload version 2", "update: answer reflects version 2", "update: citation opens at version 2",
        "delete: remove the Source", "delete: citation withheld", "delete: answers no longer cite it"]) {
        // Even without its file, a Source stands in the list from the reservation on.
        if (name === "delete: remove the Source" && sourceId !== null) await record(name, async () => {
          await deleteSource();
          throw new StepFailure("deleted, but its upload failed before, so nothing else was tested");
        });
        else steps.push({ name, ok: false, detail: "skipped after upload failed" });
      }
      return;
    }
    let newVersion: number | null = null;
    let updateSkipped = false;
    const updatedFile = fixtureFile(21);
    await record("update: upload version 2", async () => {
      const response = await appPost(`/api/sources/${sourceId}/versions`, { name: updatedFile.name, size: updatedFile.size, type: updatedFile.type });
      if (response.status === 409) {
        // only the engine flag is a legitimate skip; "no_active_version" and other conflicts are real failures
        const body = (await response.json().catch(() => ({}))) as { code?: string };
        if (body.code !== "engine_unsupported") throw new Error("version reservation conflict");
        updateSkipped = true;
        return "SKIPPED: versioned uploads need INGEST_ENGINE=python on this deployment";
      }
      const reservation = await checkedJson(response) as {
        version?: { versionNumber?: number }; uploadPath?: string; clientToken?: string;
      };
      if (!reservation.version?.versionNumber || !reservation.uploadPath || !reservation.clientToken) throw new Error("bad reservation");
      newVersion = reservation.version.versionNumber;
      if (options.uploader) {
        await options.uploader({ pathname: reservation.uploadPath, token: reservation.clientToken, file: updatedFile });
      } else {
        await put(reservation.uploadPath, updatedFile, { access: "private", token: reservation.clientToken, contentType: updatedFile.type });
      }
      if ((await checkedJson(await appPost("/api/sources/process-now", { sourceId }))).ok !== true) throw new Error("ingestion kick failed");
      return `version ${newVersion} uploaded`;
    });
    if (steps.at(-1)?.detail.startsWith("SKIPPED")) Object.assign(steps.at(-1)!, { skipped: true, ok: false }); // a skip is never a pass

    let newEvidenceId: string | null = null;
    if (updateSkipped || newVersion === null) {
      const detail = updateSkipped ? "SKIPPED: no version 2 was uploaded" : "skipped after the upload failed";
      steps.push({ name: "update: answer reflects version 2", ok: false, detail, skipped: updateSkipped });
      steps.push({ name: "update: citation opens at version 2", ok: false, detail, skipped: updateSkipped });
    } else {
      await record("update: answer reflects version 2", async () => {
        const { item, detail } = await askUntil(21, 17);
        newEvidenceId = item?.id ?? null;
        return detail;
      });
      await record("update: citation opens at version 2", async () => {
        if (!newEvidenceId) throw new Error("no citation");
        const body = await checkedJson(await appFetch(evidenceUrl(newEvidenceId)));
        if (body.sourceDeleted !== false || body.sourceId !== sourceId || body.versionNumber !== newVersion ||
          typeof body.quote !== "string" || !/\b21 days\b/i.test(body.quote)) throw new Error("opened evidence is not version 2");
        return `citation opens at version ${newVersion}`;
      });
    }

    await record("delete: remove the Source", async () => {
      const target = newEvidenceId ?? evidenceId;
      const before = target ? await appFetch(evidenceUrl(target)).then(checkedJson).catch(() => null) : null;
      await deleteSource();
      // The citation must have opened before, or "withheld" afterwards would prove nothing. The Source is deleted either way.
      if (!legacyEngine && (before?.sourceDeleted !== false || typeof before.quote !== "string")) throw new StepFailure("deleted, but no citation opened before it");
      return `source ${sourceId} deleted`;
    });
    if (legacyEngine) steps.push({ name: "delete: citation withheld", ok: false, skipped: true, detail: "SKIPPED: the legacy engine stores no passages to withhold" });
    else await record("delete: citation withheld", async () => {
      const target = newEvidenceId ?? evidenceId;
      if (!target) throw new Error("no citation to reopen");
      const response = await appFetch(evidenceUrl(target));
      if (response.status === 404) return "citation answers 404";
      const body = await checkedJson(response);
      if (body.sourceDeleted !== true || "quote" in body) throw new Error("deleted Source still exposes its quote");
      return "citation reports the Source as deleted, quote withheld";
    });
    await record("delete: answers no longer cite it", async () => {
      const ask = await newQuestion();
      const parsed = parseChatSse(await checked(await ask()).text());
      if (!parsed.answer.trim()) throw new StepFailure("no answer came, so this proves nothing");
      if (parsed.legacySources.has(sourceId) || [...parsed.evidence.values()].some((item) => item.sourceId === sourceId)) {
        throw new StepFailure("the deleted Source is still found");
      }
      if (parsed.searches.length === 0 || parsed.searches.some((status) => status === "failed" || status === "unavailable")) {
        throw new StepFailure("there was no search that worked, so this proves nothing");
      }
      return "no answer evidence comes from the deleted Source";
    });
    await record("delete: remove the conversations", async () => {
      for (const id of chatIds) await checkedJson(await appFetch(`/api/chats/${encodeURIComponent(id)}`, { method: "DELETE" }));
      return `${chatIds.length} deleted`;
    });
  };

  if (options.lifecycle) await lifecycle();
  return steps;
}

function args(argv: string[]) {
  const result: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const key = argv[i];
    if (key === "--base-url" || key === "--session" || key === "--session-token" || key === "--attempts" || key === "--wait-ms") result[key] = argv[++i] ?? "";
    else if (key === "--lifecycle" || key === "--allow-skip") result[key] = "1";
  }
  return result;
}

/** New tokens for the session of someone who is signed in: `Clerk.session.id` in the console of their browser. */
function tokensOf(sessionId: string, secretKey: string) {
  const { sessions } = createClerkClient({ secretKey });
  return async () => {
    try {
      return (await sessions.getToken(sessionId)).jwt;
    } catch {
      throw new StepFailure("Clerk gives no token for this session. It has ended, or CLERK_SECRET_KEY belongs to another instance");
    }
  };
}

async function main() {
  const parsed = args(process.argv.slice(2));
  const baseUrl = parsed["--base-url"];
  const { CLERK_SECRET_KEY: secretKey, VERCEL_AUTOMATION_BYPASS_SECRET: bypassSecret } = process.env;
  const sessionToken = parsed["--session"] && secretKey
    ? tokensOf(parsed["--session"], secretKey)
    : parsed["--session-token"] ?? process.env.SCRIBE_SESSION_TOKEN ?? "";
  if (!baseUrl || !sessionToken) {
    console.error(`Usage: npx tsx scripts/smoke.ts --base-url URL --session SESSION_ID [--lifecycle] [--allow-skip] [--attempts N] [--wait-ms MS]
  --session        Clerk.session.id of a signed-in browser. Needs CLERK_SECRET_KEY of the same Clerk instance.
  --session-token  Instead: one token (or SCRIBE_SESSION_TOKEN). Clerk's expire after 60 seconds, so only for a stack with its own tokens.
  VERCEL_AUTOMATION_BYPASS_SECRET opens a preview behind deployment protection.`);
    process.exitCode = 2;
    return;
  }
  const attempts = parsed["--attempts"] ? Number(parsed["--attempts"]) : undefined;
  const waitMs = parsed["--wait-ms"] ? Number(parsed["--wait-ms"]) : undefined;
  const steps = await runSmoke({ baseUrl, sessionToken, bypassSecret, lifecycle: parsed["--lifecycle"] === "1", attempts, waitMs });
  const width = Math.max(...steps.map((step) => step.name.length));
  console.log(`${"STEP".padEnd(width)}  RESULT  DETAIL`);
  for (const step of steps) console.log(`${step.name.padEnd(width)}  ${step.skipped ? "SKIP" : step.ok ? "PASS" : "FAIL"}    ${step.detail}`);
  const skipped = steps.some((step) => step.skipped);
  if (skipped) console.log("\nSKIPPED steps were NOT verified. Do not count them as passed.");
  if (steps.some((step) => !step.ok && !step.skipped)) process.exitCode = 1;
  else if (skipped && parsed["--allow-skip"] !== "1") {
    console.log("Exiting 3 because steps were skipped; pass --allow-skip once you have decided that is acceptable.");
    process.exitCode = 3;
  }
}

if (process.argv[1]?.endsWith("scripts/smoke.ts")) {
  void main().catch(() => {
    console.error("Smoke failed before step execution.");
    process.exitCode = 1;
  });
}
