import type { Metadata } from "next";
import Link from "next/link";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata: Metadata = { title: "Page not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-16 sm:px-8">
        <h1 className="text-3xl font-semibold tracking-tight">There is nothing here</h1>
        <p className="mt-4 max-w-[56ch] text-muted-foreground">
          The address may be wrong, or the source or conversation it points to was deleted.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href="/chat" className="inline-flex min-h-11 items-center rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90">
            Ask a question
          </Link>
          <Link href="/upload" className="inline-flex min-h-11 items-center rounded-md border border-rule px-4 text-sm font-semibold hover:bg-muted">
            See your sources
          </Link>
        </div>
      </main>
      <SiteFooter />
    </div>
  );
}
