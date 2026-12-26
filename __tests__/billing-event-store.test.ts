import type { SQL } from "drizzle-orm";
import { PgDialect } from "drizzle-orm/pg-core";
import { beforeEach, describe, expect, it, vi } from "vitest";

// The claim is two single statements whose atomicity Postgres guarantees (an INSERT ... ON CONFLICT DO NOTHING on the
// (gateway, event_id) unique index, then a conditional UPDATE ... RETURNING); these tests pin which statement decides
// each outcome. The route tests below cover what the webhook answers for each outcome.
const h = vi.hoisted(() => ({
  insertReturning: vi.fn(),
  updateReturning: vi.fn(),
  findFirst: vi.fn(),
  onConflict: vi.fn(),
  insertValues: vi.fn(),
  updateSet: vi.fn(),
  runAlone: vi.fn(),
  batch: vi.fn(),
}));

vi.mock("@/lib/db-config", () => {
  // Like a statement of Drizzle: it runs by itself when it is awaited, or as a part of a batch.
  const statement = (written: unknown) => ({ written, then: (done: () => void) => (h.runAlone(written), done()) });
  return {
    db: {
      query: { paymentEvents: { findFirst: h.findFirst } },
      execute: (query: SQL) => statement(new PgDialect().sqlToQuery(query).sql),
      batch: async (statements: { written: unknown }[]) => h.batch(statements.map(({ written }) => written)) ?? statements.map(() => []),
      insert: () => ({
        values: (v: unknown) => {
          h.insertValues(v);
          return { ...statement(v), onConflictDoNothing: (o: unknown) => (h.onConflict(o), { returning: h.insertReturning }) };
        },
      }),
      update: () => ({ set: (v: unknown) => (h.updateSet(v), { where: () => ({ ...statement(v), returning: (columns: unknown) => h.updateReturning(columns) ?? statement(v) }) }) }),
    },
  };
});

import { addPaidMonth, claimPaymentEvent, PAYMENT_EVENT_LEASE_MS } from "@/lib/billing/store";

const event = { gateway: "razorpay" as const, eventId: "abc", eventType: "subscription.charged", payload: {} };
const now = new Date("2026-12-15T10:00:00Z");

describe("claimPaymentEvent", () => {
  beforeEach(() => {
    for (const f of Object.values(h)) f.mockReset();
  });

  it("claims an unseen event through the insert, stamping the lease", async () => {
    h.insertReturning.mockResolvedValue([{ id: 7 }]);
    expect(await claimPaymentEvent(event, now)).toEqual({ state: "claimed", id: 7 });
    expect(h.insertValues).toHaveBeenCalledWith(expect.objectContaining({ processed: false, processedAt: now }));
    expect(h.onConflict).toHaveBeenCalledTimes(1);
    expect(h.updateReturning).not.toHaveBeenCalled();
  });

  it("lets a retry take over an unfinished event once the conditional update wins", async () => {
    h.insertReturning.mockResolvedValue([]);
    h.updateReturning.mockResolvedValue([{ id: 7 }]);
    expect(await claimPaymentEvent(event, now)).toEqual({ state: "claimed", id: 7 });
    expect(h.updateSet).toHaveBeenCalledWith({ processedAt: now });
    expect(h.findFirst).not.toHaveBeenCalled();
  });

  it("reports a processed event as a duplicate", async () => {
    h.insertReturning.mockResolvedValue([]);
    h.updateReturning.mockResolvedValue([]);
    h.findFirst.mockResolvedValue({ id: 7, processed: true });
    expect(await claimPaymentEvent(event, now)).toEqual({ state: "duplicate" });
  });

  it("reports an event another delivery holds a live lease on as in progress, never as claimed", async () => {
    h.insertReturning.mockResolvedValue([]);
    h.updateReturning.mockResolvedValue([]);
    h.findFirst.mockResolvedValue({ id: 7, processed: false, processedAt: now });
    expect(await claimPaymentEvent(event, now)).toEqual({ state: "in_progress" });
  });

  it("uses a lease longer than any webhook function may run", () => {
    expect(PAYMENT_EVENT_LEASE_MS).toBeGreaterThan(300_000);
  });
});

// What the statements do to the period is tested against a real database: "a paid month" in chat-rls-login.db.test.ts.
describe("addPaidMonth", () => {
  it("waits for another payment of the same buyer, and writes the month and the mark on its payment in one transaction", async () => {
    for (const f of Object.values(h)) f.mockReset();
    expect(await addPaidMonth({ userId: "u1", planCode: "pro" }, "pay_1", 7)).toBe(false); // no row was written here
    expect(h.batch.mock.calls).toEqual([[[
      expect.stringContaining("pg_advisory_xact_lock"),
      expect.stringContaining("insert into"),
      expect.objectContaining({ planCode: "pro", providerSubscriptionId: "pay_1", status: "active" }),
      expect.objectContaining({ processed: true }),
    ]]]);
    expect(h.runAlone).not.toHaveBeenCalled();
  });
});

const r = vi.hoisted(() => ({ claim: vi.fn(), superseded: vi.fn(), setSub: vi.fn(), processed: vi.fn() }));
vi.mock("@/lib/billing/webhooks", () => ({ verifyRazorpaySignature: () => true, razorpayEventId: () => "evt" }));
vi.mock("@/lib/billing/mapper", () => ({ planFromProviderId: () => "pro" }));

describe("Razorpay webhook with overlapping deliveries", async () => {
  vi.doMock("@/lib/billing/store", () => ({
    claimPaymentEvent: r.claim,
    isSupersededSubscriptionEvent: r.superseded,
    setUserSubscription: r.setSub,
    markPaymentEventProcessed: r.processed,
  }));
  const { POST } = await import("@/app/api/webhooks/razorpay/route");
  const body = JSON.stringify({ event: "subscription.activated", created_at: 100, payload: { subscription: { entity: { id: "sub_1", notes: { userId: "u1" }, plan_id: "p" } } } });
  const post = () => POST(new Request("http://x/api/webhooks/razorpay", { method: "POST", body, headers: { "x-razorpay-signature": "s" } }));

  beforeEach(() => {
    for (const f of Object.values(r)) f.mockReset();
  });

  it("does not run the handler for a delivery that overlaps one in progress, and asks for a retry", async () => {
    r.claim.mockResolvedValue({ state: "in_progress" });
    const res = await post();
    expect(res.status).toBe(409);
    expect(r.setSub).not.toHaveBeenCalled();
    expect(r.processed).not.toHaveBeenCalled();
  });

  it("acknowledges an event older than one already applied without touching the subscription", async () => {
    r.claim.mockResolvedValue({ state: "claimed", id: 1 });
    r.superseded.mockResolvedValue(true);
    expect((await post()).status).toBe(200);
    expect(r.superseded).toHaveBeenCalledWith({ subscriptionId: "sub_1", createdAt: 100 });
    expect(r.setSub).not.toHaveBeenCalled();
    expect(r.processed).toHaveBeenCalledWith(1);
  });

  it("acknowledges a processed duplicate without running the handler", async () => {
    r.claim.mockResolvedValue({ state: "duplicate" });
    const res = await post();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, deduped: true });
    expect(r.setSub).not.toHaveBeenCalled();
  });

  it("processes a claimed event and marks it processed", async () => {
    r.claim.mockResolvedValue({ state: "claimed", id: 9 });
    const res = await post();
    expect(res.status).toBe(200);
    expect(r.setSub).toHaveBeenCalledTimes(1);
    expect(r.processed).toHaveBeenCalledWith(9);
  });

  it("leaves a failed attempt unprocessed so a later retry can reclaim it", async () => {
    r.claim.mockResolvedValue({ state: "claimed", id: 9 });
    r.setSub.mockRejectedValue(new Error("db down"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post();
    expect(res.status).toBe(500);
    expect(r.processed).not.toHaveBeenCalled();
  });
});
