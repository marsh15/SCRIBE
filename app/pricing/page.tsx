import type { Metadata } from "next";
import Link from "next/link";
import { NoPrice } from "@/components/landing/own-documents";
import { SitePage } from "@/components/site-chrome";
import { Button } from "@/components/ui/button";
import { flags } from "@/lib/flags";
import { PlanComparison } from "./plan-comparison";

export const metadata: Metadata = { title: "Pricing" };

export default function PricingPage() {
  return (
    <SitePage>
      {flags.billingEnabled ? (
        <PlanComparison />
      ) : (
        <NoPrice>
          <p className="mt-3 font-serif text-[1.0625rem] leading-[1.62]">A free account is enough to try it.</p>
          <Button asChild className="mt-6">
            <Link href="/chat">Open workspace</Link>
          </Button>
        </NoPrice>
      )}
    </SitePage>
  );
}
