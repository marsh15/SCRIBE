export const CSP_REPORT_ONLY = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://checkout.razorpay.com https://*.clerk.accounts.dev https://clerk.scribe-marsh.vercel.app https://challenges.cloudflare.com https://vercel.live",
  "connect-src 'self' https://*.clerk.accounts.dev https://clerk.scribe-marsh.vercel.app https://api.razorpay.com https://lumberjack.razorpay.com https://*.blob.vercel-storage.com https://vercel.com https://vercel.live wss://ws-us3.pusher.com",
  "img-src 'self' data: blob: https://img.clerk.com https://*.blob.vercel-storage.com https://*.razorpay.com",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "frame-src 'self' https://api.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com https://*.clerk.accounts.dev https://vercel.live",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join("; ");

// Nonces require dynamic HTML. Enable only on the isolated preview until authenticated checks pass.
export function previewNonceEnabled() {
  return process.env.VERCEL_ENV === "preview" && process.env.SCRIBE_NONCE_PREVIEW === "true";
}

export function noncePolicy() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const nonce = btoa(String.fromCharCode(...bytes));
  const policy = CSP_REPORT_ONLY.replace("'unsafe-inline' 'unsafe-eval'", `'nonce-${nonce}'`);
  return { nonce, policy };
}
