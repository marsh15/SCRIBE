"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { TableSheet } from "@/components/workspace/side-page";
import { PLAN_CATALOG, type CurrencyCode, type PlanDefinition } from "@/lib/billing/plans";

const CURRENCY_SYMBOL: Record<CurrencyCode, string> = { INR: "₹", USD: "$" };

const LIMITS: [string, (limits: PlanDefinition["limits"]) => string][] = [
  ["Largest file", (limits) => `${limits.maxFileSizeMb} MB`],
  ["Storage", (limits) => `${limits.storageGb} GB`],
  ["Input tokens", (limits) => limits.includedModelInputTokens.toLocaleString("en-US")],
  ["Output tokens", (limits) => limits.includedModelOutputTokens.toLocaleString("en-US")],
  ["Embedding tokens", (limits) => limits.includedEmbeddingTokens.toLocaleString("en-US")],
  ["Beyond that", (limits) => (limits.allowOverage ? "Auto overage enabled" : "No overage (hard cap)")],
];

export function PlanComparison() {
  const [currency, setCurrency] = useState<CurrencyCode>("INR");
  const plans = Object.values(PLAN_CATALOG);

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-6">
        <h1 className="font-serif text-3xl sm:text-4xl">Scribe plans</h1>
        <div className="flex gap-1" role="group" aria-label="Billing currency">
          {(["INR", "USD"] as const).map((code) => (
            <Button key={code} type="button" variant={currency === code ? "secondary" : "link"} aria-pressed={currency === code} onClick={() => setCurrency(code)}>
              {code}
            </Button>
          ))}
        </div>
      </div>

      <div className="mt-8">
        <TableSheet label="Plans" minWidth={760} caption="What each plan costs a month and what is included in it.">
          <thead>
            <tr>
              <td className="w-44 border-b border-edge" />
              {plans.map((plan) => (
                <th key={plan.code} scope="col" className="w-1/4">
                  <span className="block font-serif text-xl font-normal">{plan.name}</span>
                  <span className="mt-1 block text-base">
                    {CURRENCY_SYMBOL[currency]}
                    {plan.monthlyPrice[currency]} a month
                  </span>
                  <span className="mt-1 block text-pretty pb-2 font-normal text-quiet">{plan.description}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {LIMITS.map(([name, valueOf]) => (
              <tr key={name}>
                <th scope="row" className="text-quiet">
                  {name}
                </th>
                {plans.map((plan) => (
                  <td key={plan.code}>{valueOf(plan.limits)}</td>
                ))}
              </tr>
            ))}
            <tr>
              <td />
              {plans.map((plan) => (
                <td key={plan.code} className="py-5">
                  <Button asChild variant="secondary">
                    <Link href={{ pathname: "/sign-in", query: { redirect_url: `/settings/billing?plan=${plan.code}&currency=${currency}` } }}>
                      {plan.code === "free" ? "Start free" : `Choose ${plan.name}`}
                    </Link>
                  </Button>
                </td>
              ))}
            </tr>
          </tbody>
        </TableSheet>
      </div>

      <p className="mt-6 max-w-[70ch] text-pretty text-desk-quiet">
        Overage defaults: input ₹0.06 and output ₹0.50 for 1,000 tokens, embedding ₹0.04 for 1,000 tokens, storage ₹20 for a gigabyte and month.
      </p>
    </>
  );
}
