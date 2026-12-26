import crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

// /api/billing/verify must take the plan, the user and the amount from the order Razorpay stores (written by /checkout
// with the server key), and must activate a period only once per payment.
const h = vi.hoisted(() => ({
  addPaidMonth: vi.fn(),
  claimPaymentEvent: vi.fn(),
  fetchRazorpayOrder: vi.fn(),
}));
const SECRET = vi.hoisted(() => "rzp_test_secret_not_real");
vi.mock("@/lib/env", () => ({ env: { RAZORPAY_KEY_SECRET: SECRET }, requireEnv: () => SECRET }));
vi.mock("@/lib/flags", () => ({ flags: { billingEnabled: true } }));
vi.mock("@/lib/auth", () => ({ getUserId: vi.fn().mockResolvedValue("user_1"), isNotAuthenticatedError: () => false }));
vi.mock("@/lib/billing/store", () => ({
  addPaidMonth: h.addPaidMonth,
  claimPaymentEvent: h.claimPaymentEvent,
}));
vi.mock("@/lib/billing/gateways/razorpay", async (orig) => ({
  ...(await orig<typeof import("@/lib/billing/gateways/razorpay")>()),
  fetchRazorpayOrder: h.fetchRazorpayOrder,
}));

import { POST } from "@/app/api/billing/verify/route";

const ORDER = "order_ABC123def456";
const PAYMENT = "pay_XYZ789ghi012";
const sign = (o = ORDER, p = PAYMENT) => crypto.createHmac("sha256", SECRET).update(`${o}|${p}`).digest("hex");
const body = (over: Record<string, unknown> = {}) => ({
  razorpay_order_id: ORDER, razorpay_payment_id: PAYMENT, razorpay_signature: sign(), planCode: "pro", gateway: "razorpay", ...over,
});
const post = (b: unknown) => POST(new Request("https://x.test/api/billing/verify", { method: "POST", body: JSON.stringify(b) }));
const proOrder = (over: Record<string, unknown> = {}) => ({
  id: ORDER, amount: 9900, currency: "INR", status: "paid", notes: { userId: "user_1", planCode: "pro" }, ...over,
});

describe("POST /api/billing/verify", () => {
  beforeEach(() => {
    for (const f of Object.values(h)) f.mockReset();
    h.fetchRazorpayOrder.mockResolvedValue(proOrder());
    h.claimPaymentEvent.mockResolvedValue({ state: "claimed", id: 5 });
    h.addPaidMonth.mockResolvedValue(true);
  });

  it("activates the plan stored on the order, once, together with the mark on the payment", async () => {
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(h.claimPaymentEvent).toHaveBeenCalledWith(expect.objectContaining({ gateway: "razorpay", eventId: `verify:${PAYMENT}`, payload: expect.objectContaining({ paidAt: expect.any(Number) }) }));
    expect(h.addPaidMonth.mock.calls).toEqual([[{ userId: "user_1", planCode: "pro" }, PAYMENT, 5]]);
  });

  it("refuses a request claiming a dearer plan than the order was paid for", async () => {
    const res = await post(body({ planCode: "team" }));
    expect(res.status).toBe(400);
    expect(h.addPaidMonth).not.toHaveBeenCalled();
  });

  it("refuses another user's paid order", async () => {
    h.fetchRazorpayOrder.mockResolvedValue(proOrder({ notes: { userId: "user_2", planCode: "pro" } }));
    expect((await post(body())).status).toBe(400);
    expect(h.addPaidMonth).not.toHaveBeenCalled();
  });

  it("refuses an order whose amount is not the plan price", async () => {
    h.fetchRazorpayOrder.mockResolvedValue(proOrder({ amount: 100 }));
    expect((await post(body())).status).toBe(400);
    expect(h.addPaidMonth).not.toHaveBeenCalled();
  });

  it("does not extend the period again for a replayed payment", async () => {
    h.claimPaymentEvent.mockResolvedValue({ state: "duplicate" });
    const res = await post(body());
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ deduped: true });
    expect(h.addPaidMonth).not.toHaveBeenCalled();
  });

  it("answers 409 while the same payment is being verified elsewhere", async () => {
    h.claimPaymentEvent.mockResolvedValue({ state: "in_progress" });
    expect((await post(body())).status).toBe(409);
    expect(h.addPaidMonth).not.toHaveBeenCalled();
  });

  it("does not say that the plan is active when another one was paid for after this payment", async () => {
    vi.spyOn(console, "error").mockImplementationOnce(() => undefined);
    h.addPaidMonth.mockResolvedValue(false);
    expect((await post(body())).status).toBe(409);
  });

  it("rejects a bad signature before contacting Razorpay", async () => {
    expect((await post(body({ razorpay_signature: "0".repeat(64) }))).status).toBe(400);
    expect(h.fetchRazorpayOrder).not.toHaveBeenCalled();
  });

  it("rejects malformed ids before they reach the order URL", async () => {
    expect((await post(body({ razorpay_order_id: "order_x/../../payments" }))).status).toBe(400);
    expect(h.fetchRazorpayOrder).not.toHaveBeenCalled();
  });
});
