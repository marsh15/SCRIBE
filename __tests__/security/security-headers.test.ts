import { describe, expect, it } from "vitest";
import nextConfig, { SECURITY_HEADERS } from "@/next.config";

describe("security headers", () => {
  it("are applied to every path", async () => {
    const rules = await nextConfig.headers!();
    expect(rules).toEqual([{ source: "/:path*", headers: SECURITY_HEADERS }]);
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("forbid MIME sniffing and cross-origin framing but allow the same-origin file viewer iframe", () => {
    const h = Object.fromEntries(SECURITY_HEADERS.map(({ key, value }) => [key, value]));
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["X-Frame-Options"]).toBe("SAMEORIGIN");
    expect(h["Content-Security-Policy"]).toBe("frame-ancestors 'self'");
    expect(h["Strict-Transport-Security"]).toMatch(/max-age=\d{8,}/);
  });

  it("adds a report-only CSP without touching the enforced frame-ancestors policy", () => {
    const h = Object.fromEntries(SECURITY_HEADERS.map(({ key, value }) => [key, value]));
    expect(h["Content-Security-Policy"]).toBe("frame-ancestors 'self'");
    const ro = h["Content-Security-Policy-Report-Only"];
    expect(ro).toBeDefined();
    const directives = Object.fromEntries(ro.split("; ").map((d) => [d.split(" ")[0], d]));
    expect(directives["object-src"]).toBe("object-src 'none'");
    expect(directives["base-uri"]).toBe("base-uri 'self'");
    expect(directives["frame-ancestors"]).toBe("frame-ancestors 'self'");
    expect(directives["script-src"]).toContain("https://checkout.razorpay.com");
    expect(ro).not.toMatch(/report-uri|report-to/);
  });
});
