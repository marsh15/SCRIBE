import crypto from "node:crypto";
import { requireEnv } from "@/lib/env";

export function verifyRazorpaySignature(rawBody: string, signatureHeader: string | null) {
  const secret = requireEnv("RAZORPAY_WEBHOOK_SECRET");
  if (!signatureHeader) return false;

  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  try {
    return crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
  } catch {
    return false;
  }
}

export function razorpayEventId(rawBody: string) {
  return crypto.createHash("sha256").update(rawBody).digest("hex");
}
