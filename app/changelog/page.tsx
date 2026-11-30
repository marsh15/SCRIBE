import { SiteFooter, SiteHeader } from "@/components/site-chrome";

const entries = [
  {
    date: "March 2026",
    title: "SaaS launch upgrade",
    items: [
      "Introduced pricing, billing APIs, and usage tracking.",
      "Added asynchronous ingestion pipeline for larger files.",
      "Improved chat output format: Answer, Key Points, Sources.",
      "Upgraded three-pane layout constraints and reset control.",
      "Stabilized chat/file delete actions across resizes.",
    ],
  },
];

export default function ChangelogPage() {
  return (
    <main className="min-h-screen bg-background text-foreground">
      <SiteHeader />
      <div className="mx-auto max-w-3xl px-5 py-16 sm:px-8">
        <h1 className="text-[clamp(1.9rem,3.6vw,2.75rem)] font-semibold leading-tight tracking-[-0.025em]">Changelog</h1>
        <ol className="mt-10 border-t border-foreground">
          {entries.map((entry) => (
            <li key={entry.title} className="grid gap-2 border-b border-border py-8 sm:grid-cols-[9rem_1fr] sm:gap-8">
              <time className="font-mono text-xs text-muted-foreground sm:pt-1">{entry.date}</time>
              <article>
                <h2 className="text-lg font-semibold tracking-[-0.01em]">{entry.title}</h2>
                <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] leading-7 text-muted-foreground marker:text-rule">
                  {entry.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </article>
            </li>
          ))}
        </ol>
      </div>
      <SiteFooter />
    </main>
  );
}
