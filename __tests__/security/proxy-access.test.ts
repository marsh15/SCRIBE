/**
 * T27: which paths skip Clerk's session check. The Python service and the cron/tick endpoints are called server to
 * server without a Clerk session, so they MUST be public here (each authenticates itself); every other API path must
 * still be protected. A regression either way fails: a protected /api/py/* silently breaks retrieval in production, a
 * public /api/chat would be an open door.
 */
import { describe, expect, it, vi } from "vitest";

const protect = vi.fn();
vi.mock("@clerk/nextjs/server", () => ({
  // path-to-regexp style "(.*)" patterns are plain regular expressions for our purposes
  createRouteMatcher: (patterns: string[]) => (req: { nextUrl: { pathname: string } }) =>
    patterns.some((p) => new RegExp(`^${p}$`).test(req.nextUrl.pathname)),
  clerkMiddleware: (handler: unknown) => handler,
}));

import { SIGNED_OUT } from "@/lib/signed-out";
import proxy from "@/proxy";

const handler = proxy as unknown as (auth: { protect: () => Promise<void> }, req: unknown) => Promise<unknown>;
async function isProtected(pathname: string, method = "GET", headers: Record<string, string> = {}) {
  protect.mockClear();
  await handler({ protect }, { method, headers: new Headers(headers), nextUrl: { pathname } });
  return protect.mock.calls.length > 0;
}

describe("proxy.ts public paths", () => {
  it.each([
    "/api/py/retrieve", "/api/py/health", "/api/py/ingest/step", "/api/py/evidence/open", "/api/py/verify", "/api/py/compare",
    "/api/internal/ingest/tick", "/api/internal/ingest/sweep", "/api/internal/ingest/run",
    "/api/webhooks/razorpay", "/api/sources/upload-complete", "/api/health", "/sign-in", "/sign-up/x",
  ])("%s skips the Clerk session check (it authenticates itself)", async (p) => {
    expect(await isProtected(p, "POST")).toBe(false);
  });

  it.each([
    "/api/chat", "/api/compare", "/compare", "/eval", "/eval/compare", "/eval/22222222-2222-4222-8222-222222222222", "/api/evidence/22222222-2222-4222-8222-222222222222", "/api/files/1/view", "/api/rag/latest",
    "/api/sources/reserve", "/api/sources/process-now", "/api/sources/7/versions", "/api/billing/usage",
    "/api/billing/checkout", "/api/ingest/batch", "/api/uploads/sign", "/chat/abc", "/files/1", "/upload",
    "/api/pyx", "/api/internal/ingest/other", "/api/internal", "/api/internal/anything-else",
  ])("%s requires a signed-in user", async (p) => {
    expect(await isProtected(p, "POST")).toBe(true);
  });
});

describe("proxy.ts without a session", () => {
  const refusal = new Error("NEXT_HTTP_ERROR_FALLBACK;404"); // what Clerk throws; Next.js would turn it into our not-found page
  const ask = (pathname: string, headers: Record<string, string>) =>
    handler({ protect: () => Promise.reject(refusal) }, { method: "POST", headers: new Headers(headers), nextUrl: { pathname } });

  it("answers a request of the app with 401 and a sentence that can be shown", async () => {
    const response = (await ask("/api/chat", { accept: "*/*", "sec-fetch-dest": "empty" })) as Response;
    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ error: SIGNED_OUT });
  });

  it.each([
    ["a page", "/chat/abc", { accept: "*/*" }],
    ["a file that is opened in a new tab", "/api/files/1/view", { accept: "text/html,*/*" }],
    ["a file in a frame", "/api/files/1/view", { accept: "*/*", "sec-fetch-dest": "iframe" }],
  ])("leaves %s to Clerk, which leads to the sign-in page", async (_case, pathname, headers) => {
    await expect(ask(pathname, headers)).rejects.toBe(refusal);
  });
});

describe("proxy.ts Server Action skip (R16)", () => {
  const action = { "next-action": "abc123" };

  it("POST + next-action to a protected /api route still calls auth.protect()", async () => {
    expect(await isProtected("/api/chat", "POST", action)).toBe(true);
    expect(await isProtected("/api/billing/checkout", "POST", action)).toBe(true);
  });

  it("POST + next-action to a page path is passed through without auth.protect()", async () => {
    expect(await isProtected("/chat", "POST", action)).toBe(false);
  });

  it("POST + next-action to a public API route is still allowed", async () => {
    expect(await isProtected("/api/health", "POST", action)).toBe(false);
  });
});

it("forwards a unique report-only nonce for each opt-in preview page", async () => {
  vi.stubEnv("VERCEL_ENV", "preview");
  vi.stubEnv("SCRIBE_NONCE_PREVIEW", "true");
  try {
    const page = async () => await handler({ protect }, {
      method: "GET", nextUrl: { pathname: "/" }, headers: new Headers({ "x-nonce": "client-value" }),
    }) as Response;
    const a = await page();
    const b = await page();
    const nonce = a.headers.get("x-middleware-request-x-nonce");
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(b.headers.get("x-middleware-request-x-nonce")).not.toBe(nonce);
    const policy = a.headers.get("content-security-policy-report-only");
    expect(policy).toBe(a.headers.get("x-middleware-request-content-security-policy-report-only"));
    const script = policy?.split("; ").find((s) => s.startsWith("script-src"));
    expect(script).toContain(`'nonce-${nonce}'`);
    expect(script).not.toMatch(/unsafe-inline|unsafe-eval/);
    expect(a.headers.get("cache-control")).toContain("no-store");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(await page()).toBeUndefined();
  } finally {
    vi.unstubAllEnvs();
  }
});
