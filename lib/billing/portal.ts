import { env } from "@/lib/env";

/** Razorpay has no customer portal of its own, so the address of one is configuration. Null when there is none. */
export function resolveBillingPortalUrl(): string | null {
  return env.RAZORPAY_MANAGE_BILLING_URL ?? null;
}

export function isBillingPortalAvailable(): boolean {
  return resolveBillingPortalUrl() !== null;
}
