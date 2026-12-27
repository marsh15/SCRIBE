import { NextResponse } from "next/server";
import { z } from "zod";
import crypto from "node:crypto";
import { getUserId, isNotAuthenticatedError } from "@/lib/auth";
import { flags } from "@/lib/flags";
import { fetchRazorpayOrder, RAZORPAY_ORDER_ID } from "@/lib/billing/gateways/razorpay";
import { activatePurchase, purchaseOf } from "@/lib/billing/paid-order";
import { env } from "@/lib/env";

const verifySchema = z.object({
    razorpay_order_id: z.string().regex(RAZORPAY_ORDER_ID),
    razorpay_payment_id: z.string().regex(/^pay_[A-Za-z0-9]{6,40}$/),
    razorpay_signature: z.string().regex(/^[0-9a-f]{64}$/),
    planCode: z.enum(["pro", "team"]),
    gateway: z.literal("razorpay"),
});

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
        } = parsed.data;

        // Verify payment signature per Razorpay docs:
        // generated_signature = hmac_sha256(order_id + "|" + payment_id, key_secret)
        const keySecret = env.RAZORPAY_KEY_SECRET;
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
        const purchase = purchaseOf(order);
        if (order.id !== razorpay_order_id || !purchase || purchase.userId !== userId || purchase.planCode !== planCode) {
            return NextResponse.json({ error: "Payment verification failed" }, { status: 400 });
        }

        // One payment activates one period, once: a replayed (order, payment, signature) triple must not extend it.
        // The browser reports a payment right after it.
        const paidAt = Math.floor(Date.now() / 1000);
        const outcome = await activatePurchase(purchase, { orderId: razorpay_order_id, paymentId: razorpay_payment_id, paidAt });
        if (outcome === "duplicate") return NextResponse.json({ ok: true, verified: true, deduped: true });
        if (outcome === "in_progress") {
            return NextResponse.json({ error: "Payment is already being verified" }, { status: 409 });
        }
        if (outcome === "superseded") {
            return NextResponse.json({ error: "Another plan was paid for after this payment" }, { status: 409 });
        }

        return NextResponse.json({ ok: true, verified: true });
    } catch (error) {
        if (isNotAuthenticatedError(error)) {
            return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
        }
        console.error("Payment verify error:", error);
        return NextResponse.json({ error: "Verification failed" }, { status: 500 });
    }
}
