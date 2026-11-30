"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { PLAN_CATALOG } from "@/lib/billing/plans";

const CURRENCY_SYMBOL: Record<"INR" | "USD", string> = {
  INR: "₹",
  USD: "$",
};

export default function PricingPage() {
  const [currency, setCurrency] = useState<"INR" | "USD">("INR");

  const plans = useMemo(() => Object.values(PLAN_CATALOG), []);

  return (
    <main className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <div className="mx-auto max-w-6xl px-5 py-16 sm:px-8">
        <header className="flex flex-wrap items-end justify-between gap-6">
          <h1 className="max-w-[20ch] text-[clamp(1.9rem,3.6vw,2.75rem)] font-semibold leading-tight tracking-[-0.025em] text-balance">
            Affordable plans for production RAG
          </h1>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded-md border border-border p-1" role="group" aria-label="Billing currency">
              <button
                type="button"
                aria-pressed={currency === "INR"}
                className={`min-h-11 px-3 text-xs font-mono rounded-sm ${currency === "INR" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                  }`}
                onClick={() => setCurrency("INR")}
              >
                INR
              </button>
              <button
                type="button"
                aria-pressed={currency === "USD"}
                className={`min-h-11 px-3 text-xs font-mono rounded-sm ${currency === "USD" ? "bg-primary text-primary-foreground" : "text-muted-foreground"
                  }`}
                onClick={() => setCurrency("USD")}
              >
                USD
              </button>
            </div>
          </div>
        </header>

        <div className="mt-10 grid gap-4 md:grid-cols-3">
          {plans.map((plan) => {
            const price = plan.monthlyPrice[currency];
            return (
              <article
                key={plan.code}
                className={`flex flex-col rounded-lg border p-6 ${plan.code === "pro" ? "border-foreground bg-paper" : "border-border bg-paper"
                  }`}
              >
                <h2 className="text-base font-semibold">{plan.name}</h2>
                <p className="mt-4 text-4xl font-semibold tracking-[-0.03em] tabular-nums">
                  {CURRENCY_SYMBOL[currency]}
                  {price}
                  <span className="ml-1 text-sm font-normal tracking-normal text-muted-foreground">/ month</span>
                </p>
                <p className="mt-3 text-sm text-muted-foreground">{plan.description}</p>

                <ul className="mb-6 mt-5 space-y-2 border-t border-border pt-5 text-sm">
                  <li>Max file size: ~{plan.limits.maxFileSizeMb} Pages</li>
                  <li>Storage: {plan.limits.storageGb} GB</li>
                  <li>Input tokens: {plan.limits.includedModelInputTokens.toLocaleString()}</li>
                  <li>Output tokens: {plan.limits.includedModelOutputTokens.toLocaleString()}</li>
                  <li>Embedding tokens: {plan.limits.includedEmbeddingTokens.toLocaleString()}</li>
                  <li>{plan.limits.allowOverage ? "Auto overage enabled" : "No overage (hard cap)"}</li>
                </ul>

                <Link
                  href={`/sign-in?redirect_url=/settings/billing?plan=${plan.code}&currency=${currency}`}
                  className="mt-auto inline-flex min-h-11 w-full items-center justify-center rounded-md bg-primary px-3 text-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90"
                >
                  {plan.code === "free" ? "Start free" : `Choose ${plan.name}`}
                </Link>
              </article>
            );
          })}
        </div>

        <p className="mt-8 font-mono text-xs text-muted-foreground">
          Overage defaults: input ₹0.06/1K, output ₹0.50/1K, embedding ₹0.04/1K, storage ₹20/GB-month.
        </p>
      </div>
      <SiteFooter />
    </main>
  );
}
