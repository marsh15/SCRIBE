import type { NextConfig } from "next";
import path from "node:path";

const projectRoot = path.resolve(process.cwd());

// Baseline security headers on every response. Framing is limited to the same origin (not DENY) because the file
// viewer embeds /api/files/[id]/view in an iframe. The enforced Content-Security-Policy only restricts framing. A full
// script-restricting policy ships as Content-Security-Policy-Report-Only first, because Clerk and Razorpay Checkout load
// third-party scripts and an enforced policy could break sign-in or payments.
//
// Report-only rollout: there is deliberately no report-uri / report-to endpoint. Violations show in the browser console
// during the preview smoke test. Next step: collect them, add nonces so 'unsafe-inline' (Next's inline bootstrap scripts
// carry no nonce yet) and 'unsafe-eval' (only needed for dev/HMR) can be dropped, then enforce.
const CSP_REPORT_ONLY = [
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

export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Content-Security-Policy-Report-Only", value: CSP_REPORT_ONLY },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  serverExternalPackages: ["pdf-parse"],
  turbopack: {
    root: projectRoot,
  },
  webpack: (config) => {
    config.context = projectRoot;
    config.resolve = config.resolve ?? {};
    config.resolve.modules = [
      path.join(projectRoot, "node_modules"),
      ...(Array.isArray(config.resolve.modules) ? config.resolve.modules : []),
    ];
    return config;
  },
};

export default nextConfig;
