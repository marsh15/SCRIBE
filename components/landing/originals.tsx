import { Fragment, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/*
 * Pages of the example documents, set as text. They come from fixtures/corpus: an invented company, Northwind Logistics. Each one is shown the
 * way Scribe shows it: a PDF as its page, a Word file as its passage, a table as its row.
 */

export type DocId = 1 | 2 | 3 | 4;

export const DOCS: Record<DocId, { file: string; place: string }> = {
  1: { file: "hr-leave-policy-2026.pdf", place: "page 2" },
  2: { file: "onboarding-handbook.pdf", place: "page 6" },
  3: { file: "employee-contract-template.docx", place: "5. Leave" },
  4: { file: "benefits-table.csv", place: "row 6" },
};

/** Text with the marker over `words`, and the flag of the document at their height on the edge of the page. */
function Marked({ text, words, n }: { text: string; words: string; n: DocId }) {
  const at = text.indexOf(words);
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <span aria-hidden="true" className="flag flag-left" data-n={n} />
      <mark className="marked">{words}</mark>
      {text.slice(at + words.length)}
    </>
  );
}

type PageProps = { words: string };

function PdfPage({ head, title, children }: { head: string; title: string; children: ReactNode }) {
  return (
    <div className="original-pdf px-[8%] pb-9 pt-7">
      <p className="border-b border-print/80 pb-1.5 text-[0.82em]">{head}</p>
      <p className="pt-4 text-[1.4em] font-bold leading-tight">{title}</p>
      {children}
    </div>
  );
}

const LEAVE = [
  "2.1 Full-time employees are entitled to 27 working days of annual leave per calendar year. This entitlement is in addition to public holidays.",
  "2.2 During the first 12 months of employment, leave accrues at 2.25 days per completed month. Leave accrued during probation may be taken only with the written agreement of the line manager.",
  "2.3 Up to 8 unused days may be carried over and must be taken by 30 June of the following year. Days not taken by that date lapse without compensation.",
  "2.4 Northwind observes 12 public holidays per year, including Founders' Day on 3 June. The list is published each November by the Rotterdam HR team for the following calendar year.",
  "2.5 Employees may purchase up to 4 additional leave days per year through a deduction from base pay.",
];

const PAGES: Record<DocId, (props: PageProps) => ReactNode> = {
  1: ({ words }) => (
    <PdfPage head="Northwind Logistics B.V. | HR Leave Policy 2026 (Version 4.0)" title="2. Annual leave">
      {LEAVE.map((clause) => (
        <p key={clause}>
          <Marked text={clause} words={words} n={1} />
        </p>
      ))}
    </PdfPage>
  ),
  2: ({ words }) => (
    <PdfPage head="Northwind Logistics B.V. | New Joiner Onboarding Handbook (2026 edition)" title="Chapter 6. Leave">
      <p>
        <Marked
          text="New joiners receive 24 days of annual leave, as set out in the leave policy. Leave is booked in the Harbour portal at least two weeks before the planned absence. Sick leave must be reported to your line manager before the start of your shift."
          words={words}
          n={2}
        />
      </p>
      <p>Public holidays are published every November. Please read the current leave policy carefully; HR can answer questions at hr@northwind-logistics.example.</p>
    </PdfPage>
  ),
  3: ({ words }) => (
    <div className="space-y-2 px-7 pb-8 pt-7 font-serif text-[0.9375rem] leading-[1.6]">
      <p className="font-semibold">5. Leave</p>
      <p className="text-quiet">
        <Marked
          text="Annual leave is governed by the Leave Policy in force on 1 January of the relevant calendar year. The policy is available in the Harbour portal."
          words={words}
          n={3}
        />
      </p>
    </div>
  ),
  4: () => (
    <div className="px-7 pb-8 pt-7">
      <span aria-hidden="true" className="flag flag-left" data-n={4} />
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-1.5 text-quiet">
        {[
          ["benefit_code", "BEN-BIK-01"],
          ["benefit", "Bicycle lease"],
          ["eligibility", "Employees in NL and BE"],
          ["employer_pays_pct", "100"],
          ["annual_cap_eur", "1500"],
          ["waiting_period_days", "180"],
        ].map(([column, value]) => (
          <Fragment key={column}>
            <dt>{column}</dt>
            <dd>
              <mark className="marked px-1">{value}</mark>
            </dd>
          </Fragment>
        ))}
      </dl>
    </div>
  ),
};

/** The place in the document that a sentence rests on, under the name of its file. */
export function Original({ doc, words, className }: { doc: DocId; words: string; className?: string }) {
  const { file, place } = DOCS[doc];
  const Page = PAGES[doc];
  return (
    <figure data-flag={doc} className={cn("font-sans text-sm [--flag-out:26px]", className)}>
      <figcaption className="mb-2 text-xs [overflow-wrap:anywhere]">
        <span className="font-semibold">{file}</span>, {place}
      </figcaption>
      <div className="original relative">
        <Page words={words} />
      </div>
    </figure>
  );
}
