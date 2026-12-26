"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import Script from "next/script";
import { ArrowLeft } from "lucide-react";
import { PLAN_CATALOG, type PlanCode } from "@/lib/billing/plans";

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
    <div className="space-y-1">
      <div className="flex items-center justify-between text-xs font-mono text-muted-foreground">
        <span>{label}</span>
        <span>
          {used.toLocaleString()} / {limit.toLocaleString()}
        </span>
      </div>
      <div className="h-2 rounded-sm bg-muted overflow-hidden">
        <div
          className={`h-full ${percent > 90 ? "bg-destructive" : "bg-ok"}`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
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
          color: "var(--ok)",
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
    <main className="min-h-screen bg-background text-foreground">
      {usageData?.billingEnabled && <Script src="https://checkout.razorpay.com/v1/checkout.js" strategy="lazyOnload" />}

      <div className="mx-auto max-w-5xl px-6 py-10">
        <button
          type="button"
          onClick={() => router.back()}
          className="mb-4 flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Back
        </button>
        <h1 className="text-4xl font-semibold tracking-[-0.02em]">Usage and billing</h1>
        {billingOff ? (
          <p className="mt-4 max-w-[56ch] text-[15px] leading-7 text-muted-foreground">
            Billing is switched off on this deployment: there is nothing to pay, and token use is not recorded.
          </p>
        ) : (
          <p className="mt-2 text-sm text-muted-foreground">Track current cycle usage and manage subscriptions.</p>
        )}

        {/* Success/Error banners */}
        {checkout.status === "verified" && (
          <div role="status" className="mt-4 rounded-sm border border-ok/50 bg-ok/10 p-4 text-sm text-ok">
            Payment successful. Your plan has been upgraded.
            {checkout.usageRefreshFailed ? " Usage figures could not be refreshed; reload the page to update them." : ""}
          </div>
        )}
        {checkout.status === "activating" && (
          <div role="status" className="mt-4 rounded-sm border border-ok/50 bg-ok/10 p-4 text-sm text-ok">
            Payment received. Your plan is being activated; reload the page in a moment to see it.
          </div>
        )}
        {checkout.status === "verify-failed" && (
          <div role="alert" className="mt-4 rounded-sm border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
            Payment verification failed. Please contact support.
          </div>
        )}

        {!billingOff && (
        <>
        <section className="mt-6 rounded-sm border border-border bg-card p-5 space-y-4">
          <div className="flex flex-wrap items-center gap-3 justify-between">
            <div>
              <p className="text-xs font-mono text-muted-foreground">Current Plan</p>
              <h2 className="font-semibold tracking-[-0.02em] text-3xl mt-1">
                {currentPlan ? PLAN_CATALOG[currentPlan].name : usage.status === "error" ? "Unavailable" : "Checking…"}
              </h2>
            </div>
            <div className="flex gap-2">
              <select
                aria-label="Currency"
                value={currency}
                onChange={(e) => setCurrency(e.target.value as "INR" | "USD")}
                className="border border-border rounded-sm bg-background px-2 py-1.5 text-xs font-mono"
              >
                <option value="INR">INR</option>
                <option value="USD">USD</option>
              </select>
              {usageData?.billingPortalAvailable ? (
                <button
                  onClick={openPortal}
                  className="rounded-sm border border-border px-3 py-1.5 text-xs font-mono hover:bg-muted"
                >
                  Manage Billing
                </button>
              ) : null}
            </div>
          </div>

          {usageData ? (
            <div className="space-y-3">
              <Meter
                label="Model Input Tokens"
                used={usageData.usage.modelInputTokens}
                limit={usageData.included.modelInputTokens}
              />
              <Meter
                label="Model Output Tokens"
                used={usageData.usage.modelOutputTokens}
                limit={usageData.included.modelOutputTokens}
              />
              <Meter
                label="Embedding Tokens"
                used={usageData.usage.embeddingTokens}
                limit={usageData.included.embeddingTokens}
              />
              <p className="text-xs font-mono text-muted-foreground">
                Projected overage: ₹{usageData.projectedOverageInr.toFixed(2)}
              </p>
              {!usageData.billingPortalAvailable && (
                <p className="text-xs text-muted-foreground">
                  Billing self-service is not configured for this deployment.
                </p>
              )}
            </div>
          ) : usage.status === "error" ? (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
              <p>{usage.error}</p>
              <button
                type="button"
                onClick={() => {
                  setUsage({ status: "loading" });
                  void refreshUsage();
                }}
                className="min-h-11 rounded-sm border border-border px-3 py-1.5 text-xs font-mono text-foreground hover:bg-muted"
              >
                Try again
              </button>
            </div>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">Loading usage...</p>
          )}
        </section>

        <section className="mt-6 grid gap-3 md:grid-cols-3">
          {(["free", "pro", "team"] as PlanCode[]).map((code) => {
            const plan = PLAN_CATALOG[code];
            return (
              <article key={code} className="rounded-sm border border-border bg-card p-4">
                <p className="font-mono text-[11px] text-muted-foreground">
                  {plan.name}
                </p>
                <p className="mt-2 text-2xl font-semibold tracking-[-0.02em]">
                  {currency === "INR" ? "₹" : "$"}
                  {plan.monthlyPrice[currency]}
                  <span className="text-xs font-mono text-muted-foreground"> / month</span>
                </p>
                <button
                  onClick={() => startCheckout(code)}
                  disabled={checkoutBusy || code === "free"}
                  className="mt-4 w-full rounded-sm bg-primary text-primary-foreground px-3 py-2 text-xs font-mono disabled:opacity-50"
                >
                  {code === "free" ? "Current / Free" : `Choose ${plan.name}`}
                </button>
              </article>
            );
          })}
        </section>
        </>
        )}
      </div>
    </main>
  );
}
