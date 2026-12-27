import { CSP_REPORT_ONLY } from "./lib/csp";
import type { NextConfig } from "next";
import path from "node:path";

const projectRoot = path.resolve(process.cwd());

// Baseline security headers on every response. Framing is limited to the same origin (not DENY) because the file
// viewer embeds /api/files/[id]/view in an iframe. The enforced Content-Security-Policy only restricts framing. A full
// script-restricting policy ships as Content-Security-Policy-Report-Only first, because Clerk and Razorpay Checkout load
// third-party scripts and an enforced policy could break sign-in or payments.
//
export const SECURITY_HEADERS = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Content-Security-Policy-Report-Only", value: CSP_REPORT_ONLY },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
];

// On Vercel, vercel.json routes /api/py/* to the Python function. Anywhere else, set PYTHON_SERVICE_ORIGIN to the running
// service (`npm run local` does it), so both parts share one origin the way they do in production.
const pythonServiceOrigin = process.env.PYTHON_SERVICE_ORIGIN;

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: SECURITY_HEADERS }];
  },
  async rewrites() {
    return pythonServiceOrigin ? [{ source: "/api/py/:path*", destination: `${pythonServiceOrigin}/api/py/:path*` }] : [];
  },
  // An ingestion step may run for minutes; the proxy's own limit is 30 seconds.
  experimental: pythonServiceOrigin ? { proxyTimeout: 300_000 } : {},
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
