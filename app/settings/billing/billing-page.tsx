"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { Button } from "@/components/ui/button";
import { PageTitle, SidePage } from "@/components/workspace/side-page";
import { PLAN_CATALOG, type PlanCode } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";

type UsageResponse = {
  ok: boolean;
  planCode: PlanCode;
  /** Off: nothing is metered and nothing can be bought, so the page shows neither. */
  billingEnabled: boolean;
  billingPortalAvailable: boolean;
  usage: {
    modelInputTokens: number;
    modelOutputTokens: number;
    embeddingTokens: number;
    storageGbDay: number;
  };
  included: {
    modelInputTokens: number;
    modelOutputTokens: number;
    embeddingTokens: number;
    storageGb: number;
  };
  projectedOverageInr: number;
};

type RazorpayOrderResponse = {
  ok: boolean;
  gateway: "razorpay";
  order: {
    orderId: string;
    amount: number;
    currency: string;
    keyId: string;
    name: string;
    description: string;
    prefill: {
      name?: string;
      email?: string;
    };
  };
};

/** The plan and meters come from the server. Until they arrive (or if they never do) the page says so; it never guesses a plan. */
type UsageState =
  | { status: "loading" }
  | { status: "error"; error: string }
  | { status: "ready"; data: UsageResponse };

/**
 * One checkout at a time: `opening` and `verifying` keep every purchase button disabled, including while the
 * Razorpay modal is open. A verified payment is its own state, separate from whether the usage refresh worked.
 */
type CheckoutState =
  | { status: "idle" }
  | { status: "opening" }
  | { status: "verifying" }
  | { status: "verified"; plan: PlanCode; usageRefreshFailed: boolean }
  /** Paid, but the server has not confirmed it to this page: it is still working on the payment, or the report did not reach it. */
  | { status: "activating" }
  | { status: "verify-failed" };

async function loadUsage(): Promise<UsageState> {
  try {
    const res = await fetch("/api/billing/usage");
    const json = (await res.json()) as UsageResponse;
    if (!res.ok || !json.ok) return { status: "error", error: "Could not load your usage." };
    return { status: "ready", data: json };
  } catch {
    return { status: "error", error: "Could not load your usage." };
  }
}

declare global {
  interface Window {
    Razorpay: new (options: Record<string, unknown>) => {
      open: () => void;
      on: (event: string, handler: (response: Record<string, unknown>) => void) => void;
    };
  }
}

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const percent = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  return (
    <div>
      <p className="flex flex-wrap items-baseline justify-between gap-x-6">
        <span>{label}</span>
        <span className="text-quiet">
          <span className={percent > 90 ? "font-semibold text-red" : "text-print"}>{used.toLocaleString()}</span> of {limit.toLocaleString()}
        </span>
      </p>
      <div className="mt-1.5 h-1 overflow-hidden rounded-[1px] bg-press-more">
        <div className={percent > 90 ? "h-full bg-red" : "h-full bg-print"} style={{ width: `${percent}%` }} />
      </div>
    </div>
  );
}

/** What became of a payment. It stands until the page is left. */
function Banner({ role, children }: { role: "status" | "alert"; children: ReactNode }) {
  return (
    <p role={role} className={cn("sheet mt-5 px-6 py-4 text-base", role === "alert" ? "font-medium text-red" : "font-medium")}>
      {children}
    </p>
  );
}

export function BillingPage() {
  const router = useRouter();
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");
  const [usage, setUsage] = useState<UsageState>({ status: "loading" });
  const [checkout, setCheckout] = useState<CheckoutState>({ status: "idle" });
  const usageRequest = useRef(0);
  const checkoutBusy = ["opening", "verifying", "activating"].includes(checkout.status);

  // Newest request wins: a slow first load must not overwrite a retry or the post-payment refresh.
  const refreshUsage = useCallback(async () => {
    const generation = ++usageRequest.current;
    const next = await loadUsage();
    if (generation !== usageRequest.current) return next;
    setUsage(next);
    return next;
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("currency") === "USD") {
      setCurrency("USD");
    }

    void refreshUsage();
    return () => {
      usageRequest.current += 1;
    };
  }, [refreshUsage]);

  const currentPlan: PlanCode | null =
    checkout.status === "verified" ? checkout.plan : usage.status === "ready" ? usage.data.planCode : null;
  const usageData = usage.status === "ready" ? usage.data : null;
  const billingOff = usageData !== null && !usageData.billingEnabled;

  async function startCheckout(nextPlan: PlanCode) {
    if (nextPlan === "free" || checkoutBusy) return;

    setCheckout({ status: "opening" });

    try {
      const payload = {
        planCode: nextPlan,
        gateway: "razorpay",
        currency,
        successUrl: `${window.location.origin}/settings/billing?checkout=success`,
        cancelUrl: `${window.location.origin}/settings/billing?checkout=cancel`,
      };

      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json = (await res.json()) as RazorpayOrderResponse;

      if (!res.ok || !json.order) {
        alert("Failed to create order. Please try again.");
        setCheckout({ status: "idle" });
        return;
      }

      const { order } = json;

      // Open Razorpay Standard Checkout modal
      const options = {
        key: order.keyId,
        amount: String(order.amount),
        currency: order.currency,
        name: order.name,
        description: order.description,
        order_id: order.orderId,
        prefill: order.prefill,
        theme: {
          color: "#1b3fb5", // --pen in globals.css: the checkout window belongs to Razorpay and knows no variables
        },
        handler: async (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => {
          // Razorpay calls this only after a payment. So only our own "this payment is not valid" is a failure. When the report
          // did not get through (the session ended, the server or the connection failed), the webhook activates the plan, and
          // whoever is told to pay again buys a second month.
          setCheckout({ status: "verifying" });
          const verifyRes = await fetch("/api/billing/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              razorpay_order_id: response.razorpay_order_id,
              razorpay_payment_id: response.razorpay_payment_id,
              razorpay_signature: response.razorpay_signature,
              planCode: nextPlan,
              gateway: "razorpay",
            }),
          }).catch(() => null);
          if (verifyRes?.status === 400) {
            setCheckout({ status: "verify-failed" });
            return;
          }
          const verified = verifyRes?.ok ? ((await verifyRes.json().catch(() => null)) as { verified?: boolean } | null)?.verified : false;
          if (!verified) {
            setCheckout({ status: "activating" });
            return;
          }
          // Whether the usage refresh works is reported separately.
          setCheckout({ status: "verified", plan: nextPlan, usageRefreshFailed: false });
          const refreshed = await refreshUsage();
          if (refreshed.status === "error") {
            setCheckout({ status: "verified", plan: nextPlan, usageRefreshFailed: true });
          }
        },
        modal: {
          ondismiss: () => {
            // Only a modal closed before paying frees the buttons; a payment being verified keeps them disabled.
            setCheckout((current) => (current.status === "opening" ? { status: "idle" } : current));
            // Clean up URL params so back/forward navigation works
            window.history.replaceState({}, "", "/settings/billing");
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.open();
    } catch {
      alert("Something went wrong. Please try again.");
      setCheckout({ status: "idle" });
    }
  }

  async function openPortal() {
    const res = await fetch("/api/billing/portal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ gateway: "razorpay", returnUrl: window.location.href }),
    });
    const json = (await res.json()) as { url?: string; error?: string };
    if (!res.ok || !json.url) {
      alert(json.error || "Failed to open billing portal");
      return;
    }
    window.location.href = json.url;
  }

  return (
    <SidePage
      action={
        <Button type="button" variant="link" className="-mr-4" onClick={() => router.back()}>
          Back
        </Button>
      }
    >
      {usageData?.billingEnabled && <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />}

      <div className="max-w-[46rem]">
        <PageTitle intro={!billingOff && "Track current cycle usage and manage subscriptions."}>Usage and billing</PageTitle>

        {checkout.status === "verified" && (
          <Banner role="status">
            Payment successful. Your plan has been upgraded.
            {checkout.usageRefreshFailed ? " Usage figures could not be refreshed; reload the page to update them." : ""}
          </Banner>
        )}
        {checkout.status === "activating" && (
          <Banner role="status">Payment received. Your plan is being activated; reload the page in a moment to see it.</Banner>
        )}
        {checkout.status === "verify-failed" && <Banner role="alert">Payment verification failed. Please contact support.</Banner>}

        {billingOff ? (
          <div className="sheet mt-7 px-6 py-7 sm:px-8">
            <p className="max-w-[54ch] text-pretty font-serif text-[1.0625rem] leading-[1.62]">
              Billing is switched off on this deployment: there is nothing to pay, and token use is not recorded.
            </p>
            <Button asChild className="mt-6">
              {/* The workspace is large, and most who read this page came from there. */}
              <Link href="/chat" prefetch={false}>
                Ask a question
              </Link>
            </Button>
          </div>
        ) : (
          <>
            <section className="sheet mt-7 px-6 py-6 sm:px-8">
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                <div>
                  <p className="text-quiet">Current Plan</p>
                  <h2 className="font-serif text-2xl">
                    {currentPlan ? PLAN_CATALOG[currentPlan].name : usage.status === "error" ? "Unavailable" : "Checking…"}
                  </h2>
                </div>
                {usageData?.billingPortalAvailable ? (
                  <Button type="button" variant="secondary" onClick={openPortal}>
                    Manage Billing
                  </Button>
                ) : null}
              </div>

              {usageData ? (
                <div className="mt-6 space-y-4">
                  <Meter label="Model Input Tokens" used={usageData.usage.modelInputTokens} limit={usageData.included.modelInputTokens} />
                  <Meter label="Model Output Tokens" used={usageData.usage.modelOutputTokens} limit={usageData.included.modelOutputTokens} />
                  <Meter label="Embedding Tokens" used={usageData.usage.embeddingTokens} limit={usageData.included.embeddingTokens} />
                  <div className="text-quiet">
                    <p>Projected overage: ₹{usageData.projectedOverageInr.toFixed(2)}</p>
                    {!usageData.billingPortalAvailable && <p>Billing self-service is not configured for this deployment.</p>}
                  </div>
                </div>
              ) : usage.status === "error" ? (
                <div role="alert" className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <p className="text-red">{usage.error}</p>
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setUsage({ status: "loading" });
                      void refreshUsage();
                    }}
                  >
                    Try again
                  </Button>
                </div>
              ) : (
                <p role="status" className="caret mt-5 text-quiet">
                  Loading usage
                </p>
              )}
            </section>

            <section aria-labelledby="plans" className="mt-10">
              <div className="flex items-end justify-between gap-6">
                <h2 id="plans" className="font-serif text-xl">
                  Plans
                </h2>
                <select aria-label="Currency" value={currency} onChange={(e) => setCurrency(e.target.value as "INR" | "USD")} className="field">
                  <option value="INR">INR</option>
                  <option value="USD">USD</option>
                </select>
              </div>
              <ul className="sheet mt-3 px-6 py-2 sm:px-8">
                {(["free", "pro", "team"] as PlanCode[]).map((code) => {
                  const plan = PLAN_CATALOG[code];
                  return (
                    <li key={code} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-6 gap-y-1 py-4 sm:grid-cols-[6rem_minmax(0,1fr)_auto]">
                      <span className="font-serif text-lg">{plan.name}</span>
                      <span className="max-sm:order-last">
                        {currency === "INR" ? "₹" : "$"}
                        {plan.monthlyPrice[currency]} a month
                      </span>
                      <Button type="button" variant="secondary" onClick={() => startCheckout(code)} disabled={checkoutBusy || code === "free"}>
                        {code === "free" ? "Current / Free" : `Choose ${plan.name}`}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </section>
          </>
        )}
      </div>
    </SidePage>
  );
}
