import { NextResponse } from "next/server";
import { z } from "zod";
import { currentUser } from "@clerk/nextjs/server";
import { getUserId, isNotAuthenticatedError } from "@/lib/auth";
import { flags } from "@/lib/flags";
import {
  PLAN_CATALOG,
  getGatewayPriceId,
  planAmountMinorUnit,
} from "@/lib/billing/plans";

import { createRazorpayOrder } from "@/lib/billing/gateways/razorpay";

const requestSchema = z.object({
  planCode: z.enum(["free", "pro", "team"]),
  gateway: z.enum(["razorpay"]),
  currency: z.enum(["INR", "USD"]).optional().default("INR"),
  successUrl: z.string().url(),
  cancelUrl: z.string().url(),
});

export async function POST(req: Request) {
  try {
    if (!flags.billingEnabled) {
      return NextResponse.json({ error: "Billing is currently disabled" }, { status: 503 });
    }

    const userId = await getUserId();
    const user = await currentUser();

    let body;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: "Invalid JSON payload" }, { status: 400 });
    }

    const parsed = requestSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
    }

    const { planCode, gateway, currency } = parsed.data;

    if (planCode === "free") {
      return NextResponse.json(
        { error: "Free plan does not require checkout" },
        { status: 400 }
      );
    }

    const plan = PLAN_CATALOG[planCode];
    getGatewayPriceId(planCode, gateway, currency);

    const email = user?.primaryEmailAddress?.emailAddress ?? null;

    const metadata = {
      userId,
      planCode,
      gateway,
      currency,
    };



    // Razorpay Standard Checkout — returns order details for inline modal
    const order = await createRazorpayOrder({
      userId,
      email,
      name: user?.fullName,
      planName: plan.name,
      amountInMinorUnit: planAmountMinorUnit(planCode, currency),
      currency,
      metadata,
    });

    return NextResponse.json({
      ok: true,
      gateway: "razorpay",
      order,
    });
  } catch (error) {
    if (isNotAuthenticatedError(error)) {
      return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }
    const message = error instanceof Error ? error.message : String(error);
    const stack = error instanceof Error ? error.stack : undefined;
    console.error("Billing checkout error:", { message, stack });
    return NextResponse.json(
      { error: "Failed to create checkout order" },
      { status: 500 }
    );
  }
}
