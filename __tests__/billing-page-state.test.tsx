// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }) }));
vi.mock("next/script", () => ({ default: () => null }));

import { BillingPage } from "@/app/settings/billing/billing-page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let razorpayOptions: Record<string, any> | null;
const open = vi.fn();

const usageBody = (planCode: string) => ({
  ok: true,
  planCode,
  billingEnabled: true,
  billingPortalAvailable: false,
  usage: { modelInputTokens: 1, modelOutputTokens: 1, embeddingTokens: 1, storageGbDay: 0 },
  included: { modelInputTokens: 10, modelOutputTokens: 10, embeddingTokens: 10, storageGb: 1 },
  projectedOverageInr: 0,
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const flush = () => act(async () => { await Promise.resolve(); });
const text = () => host.textContent ?? "";
const choose = (name: string) => [...host.querySelectorAll("button")].find((b) => b.textContent === `Choose ${name}`) as HTMLButtonElement;

beforeEach(() => {
  razorpayOptions = null;
  open.mockReset();
  (window as any).Razorpay = class {
    constructor(options: Record<string, unknown>) {
      razorpayOptions = options;
    }
    open = open;
    on = vi.fn();
  };
  window.history.replaceState(null, "", "/settings/billing");
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const order = { ok: true, order: { orderId: "o1", amount: 100, currency: "INR", keyId: "k", name: "n", description: "d", prefill: {} } };

it("does not pretend to know the plan, and does not spin forever, when usage fails to load", async () => {
  const fetchMock = vi.fn().mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(json(usageBody("team")));
  vi.stubGlobal("fetch", fetchMock);
  await act(async () => root.render(<BillingPage />));
  await flush();

  expect(text()).toContain("Could not load your usage.");
  expect(text()).toContain("Unavailable");
  expect(text()).not.toContain("Loading usage");
  expect(text()).not.toMatch(/Current Plan\s*Pro/);

  await act(async () => ([...host.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLButtonElement).click());
  await flush();
  expect(text()).toContain("Team");
  expect(text()).not.toContain("Could not load your usage.");
});

it("keeps every checkout button disabled while the Razorpay modal is open, and frees them only on dismiss", async () => {
  vi.stubGlobal("fetch", vi.fn(async (url: string) => (url.includes("usage") ? json(usageBody("free")) : json(order))));
  await act(async () => root.render(<BillingPage />));
  await flush();

  await act(async () => choose("Pro").click());
  await flush();
  expect(open).toHaveBeenCalledTimes(1);
  expect(choose("Pro").disabled).toBe(true);
  expect(choose("Team").disabled).toBe(true);

  await act(async () => choose("Team").click()); // ignored while busy
  expect(open).toHaveBeenCalledTimes(1);

  await act(async () => razorpayOptions!.modal.ondismiss());
  expect(choose("Pro").disabled).toBe(false);
  expect(choose("Team").disabled).toBe(false);
});

it("reports a verified payment as success even when the usage refresh afterwards fails", async () => {
  let usageCalls = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      if (url.includes("usage")) {
        usageCalls += 1;
        if (usageCalls > 1) throw new Error("offline");
        return json(usageBody("free"));
      }
      if (url.includes("verify")) return json({ ok: true, verified: true });
      return json(order);
    }),
  );
  await act(async () => root.render(<BillingPage />));
  await flush();
  await act(async () => choose("Pro").click());
  await flush();

  await act(async () => {
    await razorpayOptions!.handler({ razorpay_payment_id: "p", razorpay_order_id: "o1", razorpay_signature: "s" });
  });
  await flush();

  expect(text()).toContain("Payment successful");
  expect(text()).toContain("Usage figures could not be refreshed");
  expect(text()).not.toContain("Payment verification failed");
  expect(text()).toMatch(/Current Plan\s*Pro/);
  // a payment that was verified does not free the buttons through a late modal dismiss callback
  await act(async () => razorpayOptions!.modal.ondismiss());
  expect(text()).toContain("Payment successful");
});

it.each([
  ["Razorpay reported it to the server first", () => json({ error: "Payment is already being verified" }, 409)],
  ["the session has ended", () => json({ error: "Your session has ended. Try again, or reload the page and sign in." }, 401)],
  ["the server could not look up the order", () => json({ error: "Verification failed" }, 500)],
  ["the host answered with a page of its own", () => new Response("<!DOCTYPE html>", { status: 200 })],
  ["the connection was lost", () => Promise.reject(new TypeError("Failed to fetch"))],
])("does not call a payment failed when %s", async (_case, verify) => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => (url.includes("usage") ? json(usageBody("free")) : url.includes("verify") ? verify() : json(order))),
  );
  await act(async () => root.render(<BillingPage />));
  await flush();
  await act(async () => choose("Pro").click());
  await flush();
  await act(async () => {
    await razorpayOptions!.handler({ razorpay_payment_id: "p", razorpay_order_id: "o1", razorpay_signature: "s" });
  });
  expect(text()).toContain("Payment received. Your plan is being activated; reload the page in a moment to see it.");
  expect(text()).not.toContain("failed");
  expect(choose("Pro").disabled).toBe(true); // paying again would buy a second month
});

it("reports a refused verification as a verification failure", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      url.includes("usage") ? json(usageBody("free")) : url.includes("verify") ? json({ ok: false, error: "bad" }, 400) : json(order),
    ),
  );
  await act(async () => root.render(<BillingPage />));
  await flush();
  await act(async () => choose("Pro").click());
  await flush();
  await act(async () => {
    await razorpayOptions!.handler({ razorpay_payment_id: "p", razorpay_order_id: "o1", razorpay_signature: "s" });
  });
  expect(text()).toContain("Payment verification failed");
});

it("offers no plans and shows no meters when billing is off, because nothing is recorded", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => json({ ...usageBody("free"), billingEnabled: false })));
  await act(async () => root.render(<BillingPage />));
  await flush();
  expect(text()).toContain("Billing is switched off");
  expect(text()).not.toContain("Model Input Tokens");
  expect(text()).not.toContain("Current Plan");
  expect(choose("Pro")).toBeUndefined();
});
