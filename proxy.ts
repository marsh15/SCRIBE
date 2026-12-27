import { noncePolicy, previewNonceEnabled } from "./lib/csp";
import { SIGNED_OUT } from "./lib/signed-out";
import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
    "/sign-in(.*)",
    "/sign-up(.*)",
    "/api/webhooks/razorpay",
    "/api/sources/upload-complete",
    "/api/internal/ingest/run",
    // Self-fired and cron endpoints carry no Clerk session; each route checks `Authorization: Bearer ${CRON_SECRET}`.
    "/api/internal/ingest/sweep",
    "/api/internal/ingest/tick",
    // The Python service is called server-to-server by our own routes (no Clerk session). It authenticates every
    // request with the 60 s internal HS256 token and takes the workspace from it only (INV-15, token matrix test).
    "/api/py/(.*)",
    "/api/health",
]);

/** Opened in a tab or a frame, like "Open original", and not fetched by the app. Clerk makes the same distinction. */
const opensPage = ({ headers }: Request) =>
    ["document", "iframe"].includes(headers.get("sec-fetch-dest") ?? "") || !!headers.get("accept")?.includes("text/html");

export default clerkMiddleware(async (auth, req) => {
    const pathname = req.nextUrl.pathname;

    // Skip auth check for Next.js Server Action POST requests.
    // Server Actions are POST requests to page URLs — Clerk already
    // validates the session via cookie, so intercepting them here
    // causes "Failed to fetch" errors on the client side.
    // Server Actions never target /api or /trpc, so a `next-action` header there is not a reason to skip auth.
    const isServerAction =
        req.method === "POST" &&
        req.headers.get("next-action") !== null &&
        !pathname.startsWith("/api/") &&
        !pathname.startsWith("/trpc");

    const isMarketingRoute =
        pathname === "/" ||
        pathname.startsWith("/pricing") ||
        pathname.startsWith("/changelog");

    if (!isServerAction && !isPublicRoute(req) && !isMarketingRoute) {
        try {
            await auth.protect();
        } catch (refusal) {
            // Clerk leads a page to the sign-in page. A request of the app would get the HTML of our not-found page instead,
            // and could neither read it nor tell it from a real 404.
            if (!pathname.startsWith("/api/") || opensPage(req)) throw refusal;
            return NextResponse.json({ error: SIGNED_OUT }, { status: 401 });
        }
    }

    if (previewNonceEnabled() && !pathname.startsWith("/api/") && !pathname.startsWith("/trpc")) {
        const { nonce, policy } = noncePolicy();
        const headers = new Headers(req.headers);
        headers.delete("content-security-policy");
        headers.set("content-security-policy-report-only", policy);
        headers.set("x-nonce", nonce);
        const response = NextResponse.next({ request: { headers } });
        response.headers.set("Content-Security-Policy-Report-Only", policy);
        response.headers.set("Cache-Control", "private, no-store");
        return response;
    }
    // Without these, a signed-out visitor is sent to Clerk's hosted portal instead of the app's own pages.
}, { signInUrl: "/sign-in", signUpUrl: "/sign-up" });

export const config = {
    matcher: [
        // Skip Next.js internals and all static files
        "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
        // Always run for API routes
        "/(api|trpc)(.*)",
    ],
};
