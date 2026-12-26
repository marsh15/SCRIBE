import { addPaidMonth, claimPaymentEvent } from "@/lib/billing/store";
import { planAmountMinorUnit, type CurrencyCode, type PlanCode } from "@/lib/billing/plans";

/** An order as Razorpay stores it. /api/billing/checkout wrote `notes` with the server key, so the browser cannot change them. */
export type StoredOrder = { amount: number; currency: string; notes?: Record<string, string> | null };

const PAID_PLANS: readonly string[] = ["pro", "team"] satisfies PlanCode[];
const CURRENCIES: readonly string[] = ["INR", "USD"] satisfies CurrencyCode[];

/** What was bought and for whom, or null when this is not an order from our checkout at the price of its plan. */
export function purchaseOf(order: StoredOrder): { userId: string; planCode: PlanCode } | null {
  const { userId, planCode } = order.notes ?? {};
  if (!userId || !PAID_PLANS.includes(planCode) || !CURRENCIES.includes(order.currency)) return null;
  if (order.amount !== planAmountMinorUnit(planCode as PlanCode, order.currency as CurrencyCode)) return null;
  return { userId, planCode: planCode as PlanCode };
}

/**
 * Gives the buyer one month of the plan, once for each payment. The browser reports a payment to /api/billing/verify and
 * Razorpay reports the same one to the webhook, in any order; both come here and claim the same event. `paidAt` is the time of the
 * payment in seconds: a report that comes late must not replace a plan that was paid for after it.
 */
export async function activatePurchase(
  purchase: { userId: string; planCode: PlanCode },
  payment: { orderId: string; paymentId: string; paidAt: number },
): Promise<"activated" | "duplicate" | "in_progress" | "superseded"> {
  const claim = await claimPaymentEvent({
    gateway: "razorpay",
    eventId: `verify:${payment.paymentId}`,
    eventType: "checkout.verify",
    payload: { ...payment, ...purchase },
  });
  if (claim.state !== "claimed") return claim.state;
  if (await addPaidMonth(purchase, payment.paymentId, claim.id)) return "activated";
  console.error(`Payment ${payment.paymentId} needs a refund: another plan was paid for after it, and that one stays`);
  return "superseded";
}
