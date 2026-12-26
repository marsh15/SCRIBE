import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Checkout sells one-time orders, but the webhook only read subscriptions. A buyer who paid and closed the browser before it
// reported back had paid for nothing.
const SECRET = vi.hoisted(() => "webhook-secret-not-real");
const h = vi.hoisted(() => ({
  addPaidMonth: vi.fn(),
  setUserSubscription: vi.fn(),
  claimPaymentEvent: vi.fn(),
  markPaymentEventProcessed: vi.fn(),
  isSupersededSubscriptionEvent: vi.fn(async () => false),
}));
vi.mock("@/lib/env", () => ({ env: { RAZORPAY_WEBHOOK_SECRET: SECRET }, requireEnv: () => SECRET }));
vi.mock("@/lib/billing/store", () => h);

import { POST } from "@/app/api/webhooks/razorpay/route";

const paidOrder = (order: Record<string, unknown> = {}) => ({
  event: "order.paid",
  created_at: 1_790_000_000,
  payload: {
    order: { entity: { id: "order_ABC123def456", amount: 9900, currency: "INR", status: "paid", notes: { userId: "user_1", planCode: "pro" }, ...order } },
    payment: { entity: { id: "pay_XYZ789ghi012", status: "captured", created_at: 1_789_999_000, notes: {} } },
  },
});
const deliver = (event: unknown, secret = SECRET) => {
  const body = JSON.stringify(event);
  const signature = crypto.createHmac("sha256", secret).update(body).digest("hex");
  return POST(new Request("https://x.test/api/webhooks/razorpay", { method: "POST", headers: { "x-razorpay-signature": signature }, body }));
};

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  h.isSupersededSubscriptionEvent.mockResolvedValue(false);
  h.addPaidMonth.mockResolvedValue(true);
  h.claimPaymentEvent.mockResolvedValueOnce({ state: "claimed", id: 1 }).mockResolvedValueOnce({ state: "claimed", id: 2 });
});

describe("Razorpay webhook: a paid order", () => {
  it("activates the plan for one period, under the same claim that /verify uses", async () => {
    expect((await deliver(paidOrder())).status).toBe(200);
    expect(h.claimPaymentEvent.mock.calls[1][0]).toMatchObject({ gateway: "razorpay", eventId: "verify:pay_XYZ789ghi012", payload: { paidAt: 1_789_999_000 } });
    // Event 2 is the payment: the month and its mark are written together. The delivery (event 1) follows.
    expect(h.addPaidMonth.mock.calls).toEqual([[{ userId: "user_1", planCode: "pro" }, "pay_XYZ789ghi012", 2]]);
    expect(h.markPaymentEventProcessed.mock.calls).toEqual([[1]]);
  });

  it("is done with a payment that another plan has overtaken, so that Razorpay does not report it again and again", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    h.addPaidMonth.mockResolvedValue(false);
    expect((await deliver(paidOrder())).status).toBe(200);
    expect(h.markPaymentEventProcessed).toHaveBeenCalledWith(1);
  });

  it("does nothing more when the browser already reported the payment", async () => {
    h.claimPaymentEvent.mockReset().mockResolvedValueOnce({ state: "claimed", id: 1 }).mockResolvedValueOnce({ state: "duplicate" });
    expect((await deliver(paidOrder())).status).toBe(200);
    expect(h.addPaidMonth).not.toHaveBeenCalled();
    expect(h.markPaymentEventProcessed).toHaveBeenCalledWith(1);
  });

  it("asks Razorpay to try again while the browser's report is being processed", async () => {
    h.claimPaymentEvent.mockReset().mockResolvedValueOnce({ state: "claimed", id: 1 }).mockResolvedValueOnce({ state: "in_progress" });
    expect((await deliver(paidOrder())).status).toBe(409);
    expect(h.markPaymentEventProcessed).not.toHaveBeenCalled();
  });

  it.each([
    ["an order of another product on the same account", { notes: {} }],
    ["an unknown plan", { notes: { userId: "user_1", planCode: "enterprise" } }],
    ["an amount that is not the price of the plan", { amount: 100 }],
    ["an order that is not paid", { status: "attempted" }],
  ])("ignores %s", async (_, order) => {
    expect((await deliver(paidOrder(order))).status).toBe(200);
    expect(h.addPaidMonth).not.toHaveBeenCalled();
    expect(h.markPaymentEventProcessed).toHaveBeenCalledWith(1);
  });

  it("refuses a delivery that Razorpay did not sign", async () => {
    expect((await deliver(paidOrder(), "guess")).status).toBe(401);
    expect(h.claimPaymentEvent).not.toHaveBeenCalled();
  });
});
