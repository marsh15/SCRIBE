import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";
import { flags } from "@/lib/flags";
import { PlanComparison } from "./plan-comparison";

export const metadata: Metadata = { title: "Pricing" };

export default function PricingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      {flags.billingEnabled ? (
        <PlanComparison />
      ) : (
        <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-16 sm:px-8">
          <h1 className="text-3xl font-semibold tracking-tight">Scribe demo</h1>
          <p className="mt-4 text-muted-foreground">
            Try Scribe with a free account. This portfolio deployment has billing disabled.
          </p>
          <Link href="/chat" className="mt-6 inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground">
            Open workspace
          </Link>
        </main>
      )}
      <SiteFooter />
    </div>
  );
}
