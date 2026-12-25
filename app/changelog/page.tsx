import type { Metadata } from "next";
import { SiteFooter, SiteHeader } from "@/components/site-chrome";

export const metadata: Metadata = { title: "Changelog" };

const entries = [
  {
    version: "2.0",
    title: "Versioned sources and claim verification",
    items: [
      "With the Python engine enabled, open citations at the exact source version used in the answer.",
      "Review source version history and inspect which claims are supported by their cited passages.",
      "Use the redesigned workspace to navigate conversations, sources and the citation inspector.",
      "Open a citation and find the line that backs the sentence already marked, on its page, line or row.",
      "Two-column PDFs, Word clause numbers and footnotes, and CSV files without a header are read the way a person reads them.",
      "Add several files at once. An upload or an indexing step that was interrupted is picked up again by itself.",
    ],
  },
  {
    version: "1.0",
    title: "Document chat and citations",
    items: [
      "Upload documents and ask questions about their contents.",
      "Open citations from the answer in a document inspector alongside the conversation.",
      "Continue using the workspace while larger documents are processed in the background.",
    ],
  },
];

export default function ChangelogPage() {
  return (
    <div className="flex min-h-screen flex-col bg-background text-foreground">
      <SiteHeader />
      <main className="mx-auto w-full max-w-3xl flex-1 px-5 py-16 sm:px-8">
        <h1 className="text-[clamp(1.9rem,3.6vw,2.75rem)] font-semibold leading-tight tracking-[-0.025em]">Changelog</h1>
        <ol className="mt-10 border-t border-foreground">
          {entries.map((entry) => (
            <li key={entry.title} className="grid gap-2 border-b border-border py-8 sm:grid-cols-[9rem_1fr] sm:gap-8">
              <span className="font-mono text-xs text-muted-foreground sm:pt-1">v{entry.version}</span>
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
      </main>
      <SiteFooter />
    </div>
  );
}
