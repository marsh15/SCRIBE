import { beforeEach, describe, expect, it, vi } from "vitest";

const findFirst = vi.hoisted(() => vi.fn());
const returning = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db-config", () => ({
  db: {
    query: { paymentEvents: { findFirst } },
    insert: () => ({ values: () => ({ returning }) }),
  },
}));

import { markPaymentEventIfNew } from "@/lib/billing/store";

const event = { gateway: "razorpay" as const, eventId: "abc", eventType: "subscription.charged", payload: {} };

describe("markPaymentEventIfNew", () => {
  beforeEach(() => {
    findFirst.mockReset();
    returning.mockReset();
  });

  it("records an unseen event as new", async () => {
    findFirst.mockResolvedValue(undefined);
    returning.mockResolvedValue([{ id: 7 }]);
    expect(await markPaymentEventIfNew(event)).toEqual({ isNew: true, id: 7 });
  });

  it("treats a processed event as a duplicate", async () => {
    findFirst.mockResolvedValue({ id: 7, processed: true });
    expect(await markPaymentEventIfNew(event)).toEqual({ isNew: false, id: 7 });
    expect(returning).not.toHaveBeenCalled();
  });

  it("lets a retry process an event whose first attempt recorded it but never finished", async () => {
    findFirst.mockResolvedValue({ id: 7, processed: false });
    expect(await markPaymentEventIfNew(event)).toEqual({ isNew: true, id: 7 });
    expect(returning).not.toHaveBeenCalled();
  });
});
