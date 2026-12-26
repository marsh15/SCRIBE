import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// Checkout sells one-time orders, but the webhook only read subscriptions. A buyer who paid and closed the browser before it
// reported back had paid for nothing.
const SECRET = vi.hoisted(() => "webhook-secret-not-real");
const h = vi.hoisted(() => ({
  setUserSubscription: vi.fn(),
  claimPaymentEvent: vi.fn(),
  markPaymentEventProcessed: vi.fn(),
  isSupersededSubscriptionEvent: vi.fn(async () => false),
  latestSubscription: vi.fn(),
}));
vi.mock("@/lib/env", () => ({ env: { RAZORPAY_WEBHOOK_SECRET: SECRET }, requireEnv: () => SECRET }));
vi.mock("@/lib/billing/store", () => h);

import { POST } from "@/app/api/webhooks/razorpay/route";

const paidOrder = (order: Record<string, unknown> = {}) => ({
  event: "order.paid",
  created_at: 1_790_000_000,
  payload: {
    order: { entity: { id: "order_ABC123def456", amount: 9900, currency: "INR", status: "paid", notes: { userId: "user_1", planCode: "pro" }, ...order } },
    payment: { entity: { id: "pay_XYZ789ghi012", status: "captured", notes: {} } },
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
  h.claimPaymentEvent.mockResolvedValueOnce({ state: "claimed", id: 1 }).mockResolvedValueOnce({ state: "claimed", id: 2 });
});

describe("Razorpay webhook: a paid order", () => {
  it("activates the plan for one period, under the same claim that /verify uses", async () => {
    expect((await deliver(paidOrder())).status).toBe(200);
    expect(h.claimPaymentEvent.mock.calls[1][0]).toMatchObject({ gateway: "razorpay", eventId: "verify:pay_XYZ789ghi012" });
    expect(h.setUserSubscription).toHaveBeenCalledTimes(1);
    const plan = h.setUserSubscription.mock.calls[0][0];
    expect(plan).toMatchObject({ userId: "user_1", planCode: "pro", status: "active", providerSubscriptionId: "pay_XYZ789ghi012" });
    const days = (plan.currentPeriodEnd.getTime() - plan.currentPeriodStart.getTime()) / 86_400_000;
    expect(days).toBeGreaterThanOrEqual(28);
    // The write of the plan marks the payment (event 2) too. The delivery (event 1) follows.
    expect(h.setUserSubscription.mock.calls[0][1]).toBe(2);
    expect(h.markPaymentEventProcessed.mock.calls).toEqual([[1]]);
  });

  const DAY = 86_400_000;
  const running = (over: Record<string, unknown> = {}) =>
    h.latestSubscription.mockResolvedValue({
      planCode: "pro", status: "active", providerSubscriptionId: "pay_EARLIER", currentPeriodEnd: new Date(Date.now() + 10 * DAY), ...over,
    });
  const daysPaid = () => (h.setUserSubscription.mock.calls[0][0].currentPeriodEnd.getTime() - Date.now()) / DAY;

  it("adds the month to what is left when the same plan is paid again before it ends", async () => {
    running();
    await deliver(paidOrder());
    expect(daysPaid()).toBeGreaterThan(37.9);
  });

  it.each([
    ["another plan", { planCode: "team" }],
    ["a period that has ended", { currentPeriodEnd: new Date(Date.now() - DAY) }],
    ["a cancelled subscription", { status: "cancelled" }],
  ])("starts today after %s", async (_case, earlier) => {
    running(earlier);
    await deliver(paidOrder());
    expect(daysPaid()).toBeLessThan(31.1);
  });

  it("gives two months for two payments when the first report broke off after the plan was set and comes again after the second", async () => {
    const processed = new Set<string>();
    h.claimPaymentEvent.mockReset().mockImplementation(async ({ eventId }: { eventId: string }) =>
      processed.has(eventId) ? { state: "duplicate" } : { state: "claimed", id: eventId },
    );
    h.latestSubscription.mockImplementation(async () => h.setUserSubscription.mock.lastCall?.[0]);
    h.setUserSubscription.mockImplementation(async (_plan: unknown, eventId?: string) => void (eventId && processed.add(eventId)));
    h.markPaymentEventProcessed
      .mockRejectedValueOnce(new Error("connection lost"))
      .mockImplementation(async (eventId: string) => void processed.add(eventId));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const report = (paymentId: string) => {
      const event = paidOrder();
      event.payload.payment.entity.id = paymentId;
      return deliver(event);
    };

    expect((await report("pay_FIRST")).status).toBe(500);
    expect((await report("pay_SECOND")).status).toBe(200);
    expect((await report("pay_FIRST")).status).toBe(200);
    expect(h.setUserSubscription).toHaveBeenCalledTimes(2);
    const paidUntil: Date = h.setUserSubscription.mock.lastCall![0].currentPeriodEnd;
    expect(Math.round((paidUntil.getTime() - Date.now()) / (30.4 * DAY))).toBe(2);
  });

  it("does nothing more when the browser already reported the payment", async () => {
    h.claimPaymentEvent.mockReset().mockResolvedValueOnce({ state: "claimed", id: 1 }).mockResolvedValueOnce({ state: "duplicate" });
    expect((await deliver(paidOrder())).status).toBe(200);
    expect(h.setUserSubscription).not.toHaveBeenCalled();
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
    expect(h.setUserSubscription).not.toHaveBeenCalled();
    expect(h.markPaymentEventProcessed).toHaveBeenCalledWith(1);
  });

  it("refuses a delivery that Razorpay did not sign", async () => {
    expect((await deliver(paidOrder(), "guess")).status).toBe(401);
    expect(h.claimPaymentEvent).not.toHaveBeenCalled();
  });
});
