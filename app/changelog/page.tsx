import type { Metadata } from "next";
import { SitePage } from "@/components/site-chrome";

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
    <SitePage>
      <h1 className="font-serif text-3xl sm:text-4xl">Changelog</h1>
      <ol className="sheet mt-8 max-w-[60rem] space-y-14 px-6 py-8 sm:mt-10 sm:px-11 sm:py-12">
        {entries.map((entry) => (
          <li key={entry.title}>
            <article className="grid gap-x-10 gap-y-1 md:grid-cols-[8rem_minmax(0,1fr)]">
              <p className="text-quiet md:pt-[5px]">Version {entry.version}</p>
              <div>
                <h2 className="font-serif text-xl">{entry.title}</h2>
                <ul className="mt-4 max-w-[62ch] space-y-3 text-pretty font-serif text-[1.0625rem] leading-[1.55]">
                  {entry.items.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            </article>
          </li>
        ))}
      </ol>
    </SitePage>
  );
}
