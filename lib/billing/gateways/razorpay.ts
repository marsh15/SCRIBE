import { db } from "@/lib/db-config";
import { billingCustomers } from "@/lib/db-schema";
import { eq } from "drizzle-orm";
import { upsertGatewayCustomerId } from "@/lib/billing/store";
import { resolveBillingPortalUrl } from "@/lib/billing/portal";

type RazorpayOrderInput = {
  userId: string;
  email?: string | null;
  name?: string | null;
  planName: string;
  amountInMinorUnit: number;
  currency: string;
  metadata: Record<string, string>;
};

const RAZORPAY_API = "https://api.razorpay.com/v1";

function razorpayCreds() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new Error("Missing Razorpay credentials");
  return { keyId, keySecret };
}

function authHeader() {
  const { keyId, keySecret } = razorpayCreds();
  const token = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  return `Basic ${token}`;
}

async function ensureRazorpayCustomer(input: {
  userId: string;
  email?: string | null;
  name?: string | null;
}) {
  const existing = await db.query.billingCustomers.findFirst({
    where: eq(billingCustomers.userId, input.userId),
  });

  if (existing?.razorpayCustomerId) return existing.razorpayCustomerId;

  const res = await fetch(`${RAZORPAY_API}/customers`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      name: input.name ?? "Scribe User",
      email: input.email,
      notes: { userId: input.userId },
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Razorpay customer create failed: ${text}`);
  }

  const json = (await res.json()) as { id: string };
  await upsertGatewayCustomerId({
    userId: input.userId,
    gateway: "razorpay",
    customerId: json.id,
  });

  return json.id;
}

/**
 * Creates a Razorpay Order using the Standard Checkout flow.
 * Returns the order details needed by the client to open the Razorpay modal.
 */
export async function createRazorpayOrder(input: RazorpayOrderInput) {
  await ensureRazorpayCustomer({
    userId: input.userId,
    email: input.email,
    name: input.name,
  });

  const { keyId } = razorpayCreds();

  const receipt = `scribe_${input.metadata.planCode}_${Date.now()}`;

  const res = await fetch(`${RAZORPAY_API}/orders`, {
    method: "POST",
    headers: {
      Authorization: authHeader(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: input.amountInMinorUnit,
      currency: input.currency,
      receipt,
      notes: input.metadata,
    }),
  });

  if (!res.ok) {
    const text = await res.text();
    throw new Error(`Razorpay order creation failed: ${text}`);
  }

  const order = (await res.json()) as {
    id: string;
    amount: number;
    currency: string;
    receipt: string;
  };

  return {
    orderId: order.id,
    amount: order.amount,
    currency: order.currency,
    keyId,
    receipt: order.receipt,
    name: "Scribe",
    description: `Scribe ${input.planName} monthly plan`,
    prefill: {
      name: input.name ?? undefined,
      email: input.email ?? undefined,
    },
  };
}

export type RazorpayOrder = {
  id: string;
  amount: number;
  currency: string;
  status: string;
  notes: Record<string, string>;
};

/** Razorpay order ids are `order_` followed by alphanumerics; anything else never reaches the URL path. */
export const RAZORPAY_ORDER_ID = /^order_[A-Za-z0-9]{6,40}$/;

/**
 * Read an order back from Razorpay with the server key. The checkout route wrote `notes` ({userId, planCode, gateway,
 * currency}) when it created the order, so they are server-controlled, unlike anything the browser sends to /verify.
 */
export async function fetchRazorpayOrder(orderId: string): Promise<RazorpayOrder> {
  if (!RAZORPAY_ORDER_ID.test(orderId)) throw new Error("Invalid Razorpay order id");
  const res = await fetch(`${RAZORPAY_API}/orders/${orderId}`, {
    headers: { Authorization: authHeader() },
    cache: "no-store",
  });
  if (!res.ok) throw new Error(`Razorpay order lookup failed (HTTP ${res.status})`);
  const order = (await res.json()) as Partial<RazorpayOrder>;
  return {
    id: String(order.id ?? ""),
    amount: Number(order.amount),
    currency: String(order.currency ?? ""),
    status: String(order.status ?? ""),
    notes: (order.notes && typeof order.notes === "object" ? order.notes : {}) as Record<string, string>,
  };
}

export async function createRazorpayPortalLink() {
  return resolveBillingPortalUrl();
}
