import { and, eq, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db } from "@/lib/db-config";
import {
  billingCustomers,
  paymentEvents,
  subscriptions,
  type InsertSubscription,
} from "@/lib/db-schema";
import type { BillingGateway, PlanCode } from "@/lib/billing/plans";

export async function getOrCreateBillingCustomer(userId: string, gateway: BillingGateway) {
  const existing = await db.query.billingCustomers.findFirst({
    where: eq(billingCustomers.userId, userId),
  });

  if (existing) return existing;

  const [created] = await db
    .insert(billingCustomers)
    .values({
      userId,
      defaultGateway: gateway,
      currency: "INR",
    })
    .returning();

  return created;
}

export async function upsertGatewayCustomerId(input: {
  userId: string;
  gateway: BillingGateway;
  customerId: string;
}) {
  const current = await getOrCreateBillingCustomer(input.userId, input.gateway);

  await db
    .update(billingCustomers)
    .set({
      razorpayCustomerId:
        input.gateway === "razorpay" ? input.customerId : current.razorpayCustomerId,
      defaultGateway: input.gateway,
      updatedAt: new Date(),
    })
    .where(eq(billingCustomers.id, current.id));
}

const subscriptionOf = (userId: string, gateway: BillingGateway) =>
  and(eq(subscriptions.userId, userId), eq(subscriptions.gateway, gateway));

export async function setUserSubscription(input: {
  userId: string;
  planCode: PlanCode;
  gateway: BillingGateway;
  providerSubscriptionId?: string;
  status: string;
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  cancelAtPeriodEnd?: boolean;
}) {
  const existing = await db.query.subscriptions.findFirst({
    where: subscriptionOf(input.userId, input.gateway),
    orderBy: (table, { desc }) => [desc(table.updatedAt)],
  });

  const payload: InsertSubscription = {
    userId: input.userId,
    planCode: input.planCode,
    gateway: input.gateway,
    providerSubscriptionId: input.providerSubscriptionId,
    status: input.status,
    currentPeriodStart: input.currentPeriodStart,
    currentPeriodEnd: input.currentPeriodEnd,
    cancelAtPeriodEnd: input.cancelAtPeriodEnd ?? false,
    updatedAt: new Date(),
  };

  if (!existing) {
    await db.insert(subscriptions).values(payload);
    return;
  }

  await db.update(subscriptions).set(payload).where(eq(subscriptions.id, existing.id));
}

/**
 * Gives the buyer one month of the plan and marks its payment as processed. Paying for the same plan again before its period ends adds
 * a month to it. Another plan starts at once, and replaces the running one, unless that one was paid for later: then this is the late report
 * of an earlier payment, nothing changes but its mark, and the answer is false.
 *
 * All of it is one transaction. A payment that broke off before its mark would add its month again when it is reported again. And two
 * payments of a buyer may arrive at the same moment: the second waits at the lock, and then reads the end that the first one wrote.
 */
export async function addPaidMonth(purchase: { userId: string; planCode: PlanCode }, paymentId: string, paymentEventId: number) {
  const gateway = "razorpay";
  const now = new Date();
  const { userId, planCode } = purchase;
  const mine = subscriptionOf(userId, gateway);
  const today = sql`${now.toISOString()}::timestamp`;
  const from = sql`case when ${subscriptions.status} = 'active' and ${subscriptions.planCode} = ${planCode}
    then greatest(${subscriptions.currentPeriodEnd}, ${today}) else ${today} end`;
  const paidAt = (event: SQL) => sql`(select (${paymentEvents.payload} ->> 'paidAt')::bigint from ${paymentEvents} where ${event})`;
  const paidLater = sql`${paidAt(sql`${paymentEvents.gateway} = ${gateway} and ${paymentEvents.eventId} = 'verify:' || ${subscriptions.providerSubscriptionId}`)}
    > ${paidAt(eq(paymentEvents.id, paymentEventId))}`;
  const overtaken = sql`coalesce(${subscriptions.status} = 'active' and ${subscriptions.planCode} <> ${planCode}
    and ${subscriptions.currentPeriodEnd} > ${today} and ${paidLater}, false)`;
  const [, , given] = await db.batch([
    db.execute(sql`select pg_advisory_xact_lock(hashtext(${`subscription:${userId}`}))`),
    db.execute(sql`insert into ${subscriptions} (user_id, plan_code, gateway)
      select ${userId}, ${planCode}, ${gateway} where not exists (select 1 from ${subscriptions} where ${mine})`),
    db
      .update(subscriptions)
      .set({
        planCode,
        providerSubscriptionId: paymentId,
        status: "active",
        currentPeriodStart: now,
        // The same day of the next month; a day that month does not have moves into the month after it.
        currentPeriodEnd: sql`date_trunc('month', ${from}) + interval '1 month' + (${from} - date_trunc('month', ${from}))`,
        cancelAtPeriodEnd: false,
        updatedAt: now,
      })
      .where(and(eq(subscriptions.id, sql`(select id from ${subscriptions} where ${mine} order by updated_at desc limit 1)`), sql`not ${overtaken}`))
      .returning({ id: subscriptions.id }),
    processed(paymentEventId),
  ]);
  return given.length > 0;
}

// How long one delivery owns an unprocessed event. Longer than any webhook function can run (Vercel caps a function at
// 300 s on Hobby), so a lease only expires after its holder has finished or died.
export const PAYMENT_EVENT_LEASE_MS = 10 * 60 * 1000;

export type PaymentEventClaim =
  | { state: "claimed"; id: number } // this delivery must process the event, then call markPaymentEventProcessed
  | { state: "duplicate" } // already fully processed: acknowledge and do nothing
  | { state: "in_progress" }; // another delivery holds a live lease: answer non-2xx so the gateway retries later

/**
 * Atomically claim a webhook event so that at most one delivery processes it at a time.
 *
 * - First delivery: INSERT ... ON CONFLICT DO NOTHING on the (gateway, event_id) unique index; only one insert wins.
 * - Retry of an attempt that recorded the event but never finished (it threw, so the webhook answered 500): it may
 *   take the event over once the earlier lease has expired, by one conditional UPDATE that only one delivery can win.
 * - While `processed` is false, `processed_at` holds the time the current attempt claimed the event (rows recorded
 *   before leases existed have NULL there and are reclaimable at once). markPaymentEventProcessed overwrites it with
 *   the real processing time. No interactive transaction is needed, which neon-http does not offer.
 */
export async function claimPaymentEvent(
  input: { gateway: BillingGateway; eventId: string; eventType?: string; payload?: unknown },
  now: Date = new Date(),
): Promise<PaymentEventClaim> {
  const [created] = await db
    .insert(paymentEvents)
    .values({
      gateway: input.gateway,
      eventId: input.eventId,
      eventType: input.eventType,
      payload: (input.payload ?? null) as never,
      processed: false,
      processedAt: now,
    })
    .onConflictDoNothing({ target: [paymentEvents.gateway, paymentEvents.eventId] })
    .returning({ id: paymentEvents.id });
  if (created) return { state: "claimed", id: created.id };

  const leaseExpiredBefore = new Date(now.getTime() - PAYMENT_EVENT_LEASE_MS);
  const [reclaimed] = await db
    .update(paymentEvents)
    .set({ processedAt: now })
    .where(
      and(
        eq(paymentEvents.gateway, input.gateway),
        eq(paymentEvents.eventId, input.eventId),
        eq(paymentEvents.processed, false),
        or(isNull(paymentEvents.processedAt), lt(paymentEvents.processedAt, leaseExpiredBefore)),
      ),
    )
    .returning({ id: paymentEvents.id });
  if (reclaimed) return { state: "claimed", id: reclaimed.id };

  const existing = await db.query.paymentEvents.findFirst({
    where: and(eq(paymentEvents.gateway, input.gateway), eq(paymentEvents.eventId, input.eventId)),
  });
  return existing?.processed ? { state: "duplicate" } : { state: "in_progress" };
}

/**
 * Razorpay does not deliver events in order. True when a newer event of the same subscription was already applied, so a
 * late `charged` cannot reactivate a subscription that was cancelled after it. `createdAt` is Razorpay's own clock.
 */
export async function isSupersededSubscriptionEvent(input: { subscriptionId: string; createdAt: number }) {
  const [newer] = await db
    .select({ id: paymentEvents.id })
    .from(paymentEvents)
    .where(
      and(
        eq(paymentEvents.gateway, "razorpay"),
        eq(paymentEvents.processed, true),
        sql`${paymentEvents.payload} #>> '{payload,subscription,entity,id}' = ${input.subscriptionId}`,
        sql`(${paymentEvents.payload} ->> 'created_at')::bigint > ${input.createdAt}`,
      ),
    )
    .limit(1);
  return newer !== undefined;
}

const processed = (eventDbId: number) =>
  db.update(paymentEvents).set({ processed: true, processedAt: new Date() }).where(eq(paymentEvents.id, eventDbId));

export async function markPaymentEventProcessed(eventDbId: number) {
  await processed(eventDbId);
}
