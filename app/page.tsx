import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, Github } from "lucide-react";
import { flags } from "@/lib/flags";
import { STATUS_META, type ClaimStatus } from "@/lib/evidence/verification";
import { ExhibitDemo } from "@/components/landing/exhibit-demo";
import { REPO_URL, SiteFooter, SiteHeader } from "@/components/site-chrome";

const steps = [
  {
    title: "Add your sources",
    body: "PDF, Word, Markdown, CSV. Each one is read, split into passages and indexed in the background; its state stays visible until it is ready.",
    marker: <span className="stamp text-ok">Ready</span>,
  },
  {
    title: "Ask in plain language",
    body: "Scribe searches your sources only, then writes an answer in which every statement points at the passage behind it.",
    marker: <span className="exhibit-tag ml-0 cursor-default">E1</span>,
  },
  {
    title: "Check the record",
    body: "Open any exhibit at its page. Each statement is checked against what it cites, and the answer says plainly when the sources are silent.",
    marker: <span className="stamp text-ok">✓ Verified</span>,
  },
];

const verdicts: ClaimStatus[] = ["VERIFIED", "PARTIAL", "UNSUPPORTED", "UNCITED", "INVALID_CITATION"];
const verdictTone: Record<ClaimStatus, string> = {
  VERIFIED: "text-ok",
  PARTIAL: "text-warn",
  UNSUPPORTED: "text-bad",
  UNCITED: "border-dashed text-muted-foreground",
  UNVERIFIED: "border-dotted text-muted-foreground",
  INVALID_CITATION: "text-bad",
};

const decisions = [
  {
    tag: "Security",
    title: "Tenant isolation at every boundary",
    body: "Files, chats, vector search, usage and billing are scoped to the signed-in user's workspace in the database, not filtered later in the UI.",
  },
  {
    tag: "Reliability",
    title: "Background ingestion that recovers",
    body: "Atomic job claims, bounded retries, exponential backoff, idempotent callbacks and stale-job recovery keep document processing moving.",
  },
  {
    tag: "Observability",
    title: "Evidence you can inspect",
    body: "Answers link to retrieved passages. The retrieval record exposes chunks, ranks, latency and grounding signals without crowding the default view.",
  },
];

const stack = ["Next.js 16 + React 19", "Neon Postgres + pgvector", "Clerk", "Vercel Blob", "Gemini", "Vitest"];

export default function Home() {
  if (!flags.publicLandingEnabled) redirect("/chat");

  return (
    <main className="min-h-screen bg-background text-foreground">
      {/* Hero on the docket rail */}
      <section className="rail-surface relative overflow-hidden bg-rail text-rail-foreground">
        <SiteHeader tone="rail" />
        <div className="mx-auto grid max-w-6xl gap-12 px-5 pb-20 pt-12 sm:px-8 sm:pt-16 lg:grid-cols-[0.86fr_1.14fr] lg:items-center lg:gap-12 lg:pb-28 lg:pt-20">
          <div className="animate-file-in">
            <h1 className="text-[clamp(2.5rem,4.6vw,3.9rem)] font-semibold leading-[1.03] tracking-[-0.035em]">
              Every answer,
              <br />
              on the record.
            </h1>
            <p className="mt-6 max-w-[46ch] text-[17px] leading-7 text-rail-muted text-pretty">
              Scribe answers questions about your contracts, policies and research, and files each statement with an
              exhibit tag
              <span className="exhibit-tag cursor-default" aria-hidden="true">E1</span> that opens the exact passage it came
              from. When your sources are silent, it says so.
            </p>
            <div className="mt-9 flex flex-col gap-3 sm:flex-row">
              <Link
                href="/sign-in?redirect_url=/chat"
                className="group inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-md bg-rail-foreground px-5 text-[15px] font-semibold text-rail transition-[background-color,transform] hover:bg-white active:translate-y-px"
              >
                Try the live workspace
                <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
              </Link>
              <Link
                href={REPO_URL}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-12 items-center justify-center gap-2 whitespace-nowrap rounded-md border border-rail-rule px-5 text-[15px] font-medium text-rail-foreground transition-colors hover:bg-rail-raised"
              >
                <Github className="size-4" aria-hidden="true" />
                Read the source
              </Link>
            </div>
            <p className="mt-6 text-sm text-rail-muted">
              Built end to end by Santosh Kumar with Next.js, TypeScript, PostgreSQL and Gemini.
            </p>
          </div>

          <div className="animate-file-in [animation-delay:120ms]">
            <ExhibitDemo />
          </div>
        </div>
      </section>

      {/* How it works */}
      <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-4 border-b border-border">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-24">
          <h2 id="how-title" className="max-w-[22ch] text-[clamp(1.75rem,3.2vw,2.5rem)] font-semibold leading-tight tracking-[-0.025em] text-balance">
            From a folder of documents to an answer you can defend.
          </h2>
          <ol className="mt-12 grid border-t border-foreground md:grid-cols-3">
            {steps.map((step, index) => (
              <li
                key={step.title}
                className="border-b border-border py-7 md:border-b-0 md:pr-8 [&+&]:md:border-l [&+&]:md:pl-8"
              >
                <div className="flex h-7 items-center">{step.marker}</div>
                <h3 className="mt-5 text-lg font-semibold tracking-[-0.01em]">
                  <span className="sr-only">Step {index + 1}: </span>
                  {step.title}
                </h3>
                <p className="mt-2 max-w-[38ch] text-[15px] leading-7 text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* Verdicts */}
      <section aria-labelledby="verdicts-title" className="border-b border-border bg-paper">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-20 sm:px-8 sm:py-24 lg:grid-cols-[0.9fr_1.1fr] lg:gap-16">
          <div>
            <h2 id="verdicts-title" className="max-w-[18ch] text-[clamp(1.75rem,3.2vw,2.5rem)] font-semibold leading-tight tracking-[-0.025em] text-balance">
              Every statement gets a verdict.
            </h2>
            <p className="mt-5 max-w-[46ch] text-[16px] leading-7 text-muted-foreground">
              After an answer is written, each claim is checked against the passage it cites. Scribe never shows
              &ldquo;Verified&rdquo; unless the check returned it; anything it could not check is labelled as such.
            </p>
          </div>
          <dl className="divide-y divide-border border-y border-border">
            {verdicts.map((status) => (
              <div key={status} className="grid items-baseline gap-2 py-4 sm:grid-cols-[12rem_1fr] sm:gap-4">
                <dt>
                  <span className={`stamp ${verdictTone[status]}`}>
                    <span aria-hidden="true">{STATUS_META[status].icon}</span>
                    {STATUS_META[status].label}
                  </span>
                </dt>
                <dd className="text-[15px] leading-6 text-muted-foreground">{STATUS_META[status].description}.</dd>
              </div>
            ))}
          </dl>
        </div>
      </section>

      {/* Engineering */}
      <section id="engineering" aria-labelledby="engineering-title" className="scroll-mt-4">
        <div className="mx-auto max-w-6xl px-5 py-20 sm:px-8 sm:py-24">
          <div className="max-w-3xl">
            <h2 id="engineering-title" className="text-[clamp(1.75rem,3.2vw,2.5rem)] font-semibold leading-tight tracking-[-0.025em] text-balance">
              Built for the failure modes a demo usually ignores.
            </h2>
            <p className="mt-5 max-w-[60ch] text-[16px] leading-7 text-muted-foreground">
              Scribe is a portfolio project with production-minded boundaries: migrations, route validation, webhook
              verification, ingestion policies, retrieval evaluation and focused tests.
            </p>
          </div>
          <div className="mt-12 divide-y divide-border border-y border-border">
            {decisions.map((decision) => (
              <article key={decision.title} className="grid gap-2 py-7 md:grid-cols-[9rem_0.9fr_1.2fr] md:items-baseline md:gap-8">
                <p className="font-mono text-xs text-muted-foreground">{decision.tag}</p>
                <h3 className="text-lg font-semibold tracking-[-0.01em] text-balance">{decision.title}</h3>
                <p className="max-w-[60ch] text-[15px] leading-7 text-muted-foreground">{decision.body}</p>
              </article>
            ))}
          </div>
          <ul className="mt-8 flex flex-wrap gap-2" aria-label="Technology">
            {stack.map((item) => (
              <li key={item} className="rounded-sm border border-border px-2.5 py-1 font-mono text-xs text-muted-foreground">
                {item}
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Close */}
      <section className="rail-surface bg-rail text-rail-foreground">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-8 px-5 py-16 sm:px-8 md:flex-row md:items-center">
          <div>
            <h2 className="text-[clamp(1.6rem,3vw,2.25rem)] font-semibold tracking-[-0.025em]">
              Bring a document. Ask the hard question.
            </h2>
            <p className="mt-2 text-rail-muted">Then open the exhibits and decide for yourself.</p>
          </div>
          <Link
            href="/sign-in?redirect_url=/chat"
            className="group inline-flex h-12 shrink-0 items-center gap-2 rounded-md bg-rail-foreground px-5 text-[15px] font-semibold text-rail transition-[background-color,transform] hover:bg-white active:translate-y-px"
          >
            Open Scribe
            <ArrowRight className="size-4 transition-transform duration-200 group-hover:translate-x-0.5" aria-hidden="true" />
          </Link>
        </div>
      </section>

      <SiteFooter />
    </main>
  );
}
