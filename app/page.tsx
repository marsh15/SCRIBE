import Link from "next/link";
import { redirect } from "next/navigation";
import { Example } from "@/components/landing/example";
import { OwnDocuments } from "@/components/landing/own-documents";
import { PAGE, SiteFooter, SiteHeader, START_URL } from "@/components/site-chrome";
import { Button } from "@/components/ui/button";
import { STATUS_META, type ClaimStatus } from "@/lib/evidence/verification";
import { flags } from "@/lib/flags";
import { cn } from "@/lib/utils";

/** The whole page has one order, the order of the workspace: what is said on the left, the documents behind it on the right. */
const GRID = "grid gap-x-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,25.5rem)]";

export default function Home() {
  if (!flags.publicLandingEnabled) redirect("/chat");

  return (
    <div className="min-h-dvh overflow-x-clip">
      <SiteHeader />
      <main className={cn(PAGE, "pb-16 pt-6 sm:pt-9")}>
        <div className={cn(GRID, "items-end gap-y-6")}>
          <h1 className="max-w-[18em] text-balance font-serif text-[2rem] leading-[1.16] tracking-[-0.01em] sm:text-[2.625rem]">
            Ask your own documents, and check the answer sentence by sentence.
          </h1>
          <div className="pb-1 lg:pl-6">
            <Button asChild>
              <Link href={START_URL}>Use your own documents</Link>
            </Button>
            <p className="mt-2 text-desk-quiet">A free account is enough. Or try the example here.</p>
          </div>
        </div>

        <section aria-label="Example" className="mt-9">
          <Example grid={GRID} verdicts={VERDICT_WORDS} />
          <p className="mt-4 max-w-[62ch] text-pretty text-desk-quiet">
            The company and its documents are invented. Press a number to see where in its document a sentence comes from.
          </p>
        </section>

        <section aria-labelledby="wrong" className={cn(GRID, "gap-y-9 pt-20 sm:pt-28")}>
          <div>
            <h2 id="wrong" className="max-w-[18em] text-balance font-serif text-2xl">
              One sentence of that answer is wrong, and Scribe says so.
            </h2>
            <p className="mt-3 max-w-[58ch] text-pretty text-base text-desk-quiet">
              When an answer is finished, each of its sentences is compared with the passage it cites. Here the policy says the opposite, so the
              sentence gets a red line and the word Unsupported.
            </p>
            <dl data-flag={1} className="sheet mt-6 space-y-5 px-5 py-6 font-serif text-xl leading-[1.6] sm:mr-10 sm:px-[46px] sm:py-9">
              <div>
                <dt className="mb-1 font-sans text-xs text-quiet">The answer says</dt>
                <dd>
                  <span className="claim" data-status="UNSUPPORTED">
                    Days you do not take by then are paid out.
                  </span>
                </dd>
              </div>
              <div>
                <dt className="mb-1 font-sans text-xs text-quiet">The policy says, on page 2</dt>
                <dd>
                  <mark className="marked">Days not taken by that date lapse without compensation.</mark>
                </dd>
              </div>
            </dl>
          </div>
          <div className="lg:pl-6 lg:pt-1.5">
            <h3 className="font-semibold">What Scribe can say about a sentence</h3>
            <dl className="mt-3 space-y-3">
              {VERDICTS.map((status) => (
                <div key={status}>
                  <dt className={cn("font-serif text-base", (status === "UNSUPPORTED" || status === "INVALID_CITATION") && "text-red")}>{STATUS_META[status].label}</dt>
                  <dd className="text-desk-quiet">{STATUS_META[status].description}.</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <OwnDocuments grid={cn(GRID, "pt-20 sm:pt-28")} />
      </main>
      <SiteFooter />
    </div>
  );
}

const VERDICTS: ClaimStatus[] = ["VERIFIED", "PARTIAL", "UNSUPPORTED", "UNCITED", "UNVERIFIED", "INVALID_CITATION"];
const VERDICT_WORDS = Object.fromEntries(VERDICTS.map((status) => [status, STATUS_META[status].label])) as Record<ClaimStatus, string>;
