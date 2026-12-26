import { NextResponse } from "next/server";
import { razorpayEventId, verifyRazorpaySignature } from "@/lib/billing/webhooks";
import {
  claimPaymentEvent,
  isSupersededSubscriptionEvent,
  markPaymentEventProcessed,
  setUserSubscription,
} from "@/lib/billing/store";
import { planFromProviderId } from "@/lib/billing/mapper";
import { activatePurchase, purchaseOf, type StoredOrder } from "@/lib/billing/paid-order";

function toDate(ts: unknown) {
  if (typeof ts !== "number") return undefined;
  return new Date(ts * 1000);
}

export async function POST(req: Request) {
  try {
    const rawBody = await req.text();
    const signature = req.headers.get("x-razorpay-signature");

    if (!verifyRazorpaySignature(rawBody, signature)) {
      return NextResponse.json({ error: "Invalid Razorpay signature" }, { status: 401 });
    }

    const event = JSON.parse(rawBody) as {
      event: string;
      created_at?: number;
      payload?: {
        subscription?: { entity?: Record<string, unknown> };
        payment?: { entity?: { id?: string; created_at?: number } };
        order?: { entity?: StoredOrder & { id?: string; status?: string } };
      };
    };

    // Use SHA-256 of the raw webhook body as the dedup key.
    // This guarantees one record per unique payload — different events for the same
    // subscription (e.g. subscription.activated vs subscription.charged) have different
    // bodies and will NOT be incorrectly deduplicated.
    const eventId = razorpayEventId(rawBody);

    const claim = await claimPaymentEvent({
      gateway: "razorpay",
      eventId,
      eventType: event.event,
      payload: event,
    });

    if (claim.state === "duplicate") {
      return NextResponse.json({ ok: true, deduped: true });
    }
    if (claim.state === "in_progress") {
      // Another delivery of this event is being processed. Do not run the handler twice; a non-2xx answer makes
      // Razorpay retry later, when the event is either processed (deduped) or its lease has expired (re-processed).
      return NextResponse.json({ error: "Event is being processed" }, { status: 409 });
    }

    // What /api/billing/checkout sells. The browser normally reports the payment first; this is for when it was closed.
    const order = event.payload?.order?.entity;
    const { id: paymentId, created_at: paidAt = event.created_at ?? Math.floor(Date.now() / 1000) } = event.payload?.payment?.entity ?? {};
    if (event.event === "order.paid" && order?.id && order.status === "paid" && paymentId) {
      const purchase = purchaseOf(order);
      if (purchase && (await activatePurchase(purchase, { orderId: order.id, paymentId, paidAt })) === "in_progress") {
        return NextResponse.json({ error: "Payment is being verified" }, { status: 409 });
      }
    }

    // Plans that renew by themselves, set up in the Razorpay dashboard.
    const sub = event.payload?.subscription?.entity ?? {};
    const notes = (sub.notes as Record<string, string> | undefined) ?? {};
    const userId = notes.userId;

    const superseded =
      typeof sub.id === "string" &&
      typeof event.created_at === "number" &&
      (await isSupersededSubscriptionEvent({ subscriptionId: sub.id, createdAt: event.created_at }));

    if (!superseded && userId && (event.event.includes("subscription") || event.event.includes("payment"))) {
      const providerPlanId = (sub.plan_id as string | undefined) ?? undefined;
      const status = String(sub.status ?? (event.event.includes("failed") ? "past_due" : "active"));

      await setUserSubscription({
        userId,
        planCode: planFromProviderId(providerPlanId),
        gateway: "razorpay",
        providerSubscriptionId: (sub.id as string | undefined) ?? undefined,
        status,
        currentPeriodStart: toDate(sub.current_start),
        currentPeriodEnd: toDate(sub.current_end),
        cancelAtPeriodEnd: Boolean(sub.cancel_at_cycle_end ?? false),
      });
    }

    await markPaymentEventProcessed(claim.id);

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("Razorpay webhook error:", error);
    return NextResponse.json({ error: "Webhook processing failed" }, { status: 500 });
  }
}
