import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "node:crypto";
import { getUserId, isNotAuthenticatedError } from "@/lib/auth";
import { flags } from "@/lib/flags";
import { claimPaymentEvent, markPaymentEventProcessed, setUserSubscription } from "@/lib/billing/store";
import { fetchRazorpayOrder, RAZORPAY_ORDER_ID } from "@/lib/billing/gateways/razorpay";
import { planAmountMinorUnit, type CurrencyCode, type PlanCode } from "@/lib/billing/plans";

const verifySchema = z.object({
    razorpay_order_id: z.string().regex(RAZORPAY_ORDER_ID),
    razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
    razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/),
    planCode: z.enum(["pro", "team"]),
    gateway: z.literal("razorpay"),
});

const PAID_PLANS = new Set<PlanCode>(["pro", "team"]);
const CURRENCIES = new Set<CurrencyCode>(["INR", "USD"]);

/** Compute the same calendar day in the next month (handles 28/29/31-day months correctly). */
function addOneMonth(date: Date): Date {
    const next = new Date(Date.UTC(
        date.getUTCFullYear(),
        date.getUTCMonth() + 1,  // JS Date auto-rolls over if month > 11
        date.getUTCDate(),
        date.getUTCHours(),
        date.getUTCMinutes(),
        date.getUTCSeconds(),
    ));
    return next;
}

export async function POST(req: Request) {
    try {
        // Same gate as checkout: with billing off no order exists, so nothing may activate a plan.
        if (!flags.billingEnabled) {
            return NextResponse.json({ error: "Billing is currently disabled" }, { status: 503 });
        }
        const userId = await getUserId();
        const parsed = verifySchema.safeParse(await req.json());

        if (!parsed.success) {
            return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            planCode,
            gateway,
        } = parsed.data;

        // Verify payment signature per Razorpay docs:
        // generated_signature = hmac_sha256(order_id + "|" + payment_id, key_secret)
        const keySecret = process.env.RAZORPAY_KEY_SECRET;
        if (!keySecret) {
            return NextResponse.json({ error: "Server misconfiguration" }, { status: 500 });
        }

        const expectedSignature = crypto
            .createHmac("sha256", keySecret)
            .update(`${razorpay_order_id}|${razorpay_payment_id}`)
            .digest("hex");

        const isValid = (() => {
            try {
                return crypto.timingSafeEqual(
                    Buffer.from(razorpay_signature),
                    Buffer.from(expectedSignature)
                );
            } catch {
                return false;
            }
        })();

        if (!isValid) {
            return NextResponse.json({ error: "Payment verification failed" }, { status: 400 });
        }

        // The signature proves only that this payment belongs to this order. Which plan was bought, for whom and for how
        // much comes from the order as Razorpay stores it (written by /checkout with the server key), never from the
        // request body: otherwise a payment for "pro" could activate "team", or one user's payment another account.
        const order = await fetchRazorpayOrder(razorpay_order_id);
        const orderPlan = order.notes.planCode as PlanCode;
        const orderCurrency = order.currency as CurrencyCode;
        if (
            order.id !== razorpay_order_id ||
            order.notes.userId !== userId ||
            !PAID_PLANS.has(orderPlan) ||
            orderPlan !== planCode ||
            !CURRENCIES.has(orderCurrency) ||
            order.amount !== planAmountMinorUnit(orderPlan, orderCurrency)
        ) {
            return NextResponse.json({ error: "Payment verification failed" }, { status: 400 });
        }

        // One payment activates one period, once: a replayed (order, payment, signature) triple must not extend it.
        const claim = await claimPaymentEvent({
            gateway,
            eventId: `verify:${razorpay_payment_id}`,
            eventType: "checkout.verify",
            payload: { orderId: razorpay_order_id, paymentId: razorpay_payment_id, planCode: orderPlan, userId },
        });
        if (claim.state === "duplicate") return NextResponse.json({ ok: true, verified: true, deduped: true });
        if (claim.state === "in_progress") {
            return NextResponse.json({ error: "Payment is already being verified" }, { status: 409 });
        }

        const periodStart = new Date();
        const periodEnd = addOneMonth(periodStart);

        await setUserSubscription({
            userId,
            planCode: orderPlan,
            gateway,
            providerSubscriptionId: razorpay_payment_id,
            status: "active",
            currentPeriodStart: periodStart,
            currentPeriodEnd: periodEnd,
            cancelAtPeriodEnd: false,
        });
        await markPaymentEventProcessed(claim.id);

        return NextResponse.json({ ok: true, verified: true });
    } catch (error) {
        if (isNotAuthenticatedError(error)) {
            return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
        }
        console.error("Payment verify error:", error);
        return NextResponse.json({ error: "Verification failed" }, { status: 500 });
    }
}
