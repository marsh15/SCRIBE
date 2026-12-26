import { describe, expect, it, vi } from "vitest";

const addPaidMonth = vi.hoisted(() => vi.fn());
vi.mock("@/lib/flags", () => ({ flags: { billingEnabled: false } }));
vi.mock("@/lib/auth", () => ({
  getUserId: vi.fn().mockResolvedValue("user_1"),
  isNotAuthenticatedError: () => false,
}));
vi.mock("@/lib/billing/store", () => ({ addPaidMonth }));

import { POST } from "@/app/api/billing/verify/route";

describe("POST /api/billing/verify with billing disabled", () => {
  it("answers 503 and never activates a plan", async () => {
    const res = await POST(new Request("https://x.test/api/billing/verify", { method: "POST", body: "{}" }));
    expect(res.status).toBe(503);
    expect(addPaidMonth).not.toHaveBeenCalled();
  });
});
