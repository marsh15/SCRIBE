import { beforeEach, describe, expect, it, vi } from "vitest";

const env = vi.hoisted(() => ({ RAZORPAY_MANAGE_BILLING_URL: undefined as string | undefined, RAZORPAY_PLAN_PRO_INR: "plan_pro", RAZORPAY_PLAN_TEAM_INR: undefined as string | undefined }));
vi.mock("@/lib/env", () => ({ env }));

import { planFromProviderId } from "@/lib/billing/mapper";
import { isBillingPortalAvailable, resolveBillingPortalUrl } from "@/lib/billing/portal";

beforeEach(() => {
  env.RAZORPAY_MANAGE_BILLING_URL = undefined;
});

describe("Billing portal availability", () => {
  it("is unavailable when no hosted billing URL is configured", () => {
    expect(isBillingPortalAvailable()).toBe(false);
    expect(resolveBillingPortalUrl()).toBeNull();
  });

  it("uses the configured hosted billing URL when present", () => {
    env.RAZORPAY_MANAGE_BILLING_URL = "https://example.com/manage-billing";
    expect(isBillingPortalAvailable()).toBe(true);
    expect(resolveBillingPortalUrl()).toBe("https://example.com/manage-billing");
  });
});

it("knows a paid plan only by a configured id, so a missing setting never unlocks one", () => {
  expect(planFromProviderId("plan_pro")).toBe("pro");
  for (const unknown of ["plan_other", "", null, undefined]) expect(planFromProviderId(unknown)).toBe("free");
});
