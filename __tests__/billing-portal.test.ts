import { describe, it, expect } from "vitest";
import {
  isBillingPortalAvailable,
  resolveBillingPortalUrl,
} from "@/lib/billing/portal";

describe("Billing portal availability", () => {
  it("is unavailable when no hosted billing URL is configured", () => {
    expect(isBillingPortalAvailable(undefined)).toBe(false);
    expect(resolveBillingPortalUrl(undefined)).toBeNull();
  });

  it("uses the configured hosted billing URL when present", () => {
    const url = "https://example.com/manage-billing";
    expect(isBillingPortalAvailable(url)).toBe(true);
    expect(resolveBillingPortalUrl(url)).toBe(url);
  });
});
