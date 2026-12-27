import { PgDialect } from "drizzle-orm/pg-core";
import type { SQL } from "drizzle-orm";
import { beforeEach, expect, it, vi } from "vitest";

const S = vi.hoisted(() => ({ where: undefined as unknown, row: undefined as unknown, flags: { billingEnabled: true } }));
vi.mock("@/lib/flags", () => ({ flags: S.flags }));
vi.mock("@/lib/db-config", () => ({
  db: { query: { subscriptions: { findFirst: async (a: { where: unknown }) => ((S.where = a.where), S.row) } } },
}));

import { getCurrentPlanCode, PLAN_GRACE_MS } from "@/lib/billing/current-plan";

beforeEach(() => {
  S.where = S.row = undefined;
  S.flags.billingEnabled = true;
});

it("only accepts an active subscription whose paid period has not ended", async () => {
  S.row = { planCode: "pro" };
  const now = new Date("2026-12-23T00:00:00Z");
  expect(await getCurrentPlanCode("u1", now)).toBe("pro");
  const { sql, params } = new PgDialect().sqlToQuery(S.where as SQL);
  expect(sql).toMatch(/"status" = \$2 and \("subscriptions"\."current_period_end" is null or "subscriptions"\."current_period_end" > \$3\)/);
  expect(params).toEqual(["u1", "active", new Date(now.getTime() - PLAN_GRACE_MS).toISOString()]);
});

it("falls back to free without a match, for an unknown plan, and while billing is off", async () => {
  expect(await getCurrentPlanCode("u1")).toBe("free");
  S.row = { planCode: "platinum" };
  expect(await getCurrentPlanCode("u1")).toBe("free");
  S.row = { planCode: "pro" };
  S.flags.billingEnabled = false;
  expect(await getCurrentPlanCode("u1")).toBe("free");
});
