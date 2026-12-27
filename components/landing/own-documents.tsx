"use client";

import { Fragment, useRef, type ReactNode } from "react";
import { REPO_URL } from "@/components/site-chrome";
import { useLitPassages, useSpacedMargin } from "@/components/source-flag";
import { cn } from "@/lib/utils";

/*
 * What Scribe says about itself, by its own rule: a sentence names the document that it rests on, and one press opens it. The documents are
 * those of the repository. No ticks: nothing checked these sentences.
 */

const OWN = {
  readme: { file: "README.md", about: "What exists, and how it was measured" },
  evidence: { file: "docs/adr/0008-evidence-labels-and-verification.md", about: "Evidence labels and claim verification" },
  versions: { file: "docs/adr/0011-source-versions-and-generations.md", about: "Source versions and index generations" },
  threats: { file: "docs/scribe2/threat-model.md", about: "What is protected, and what is still open" },
} as const;
type OwnId = keyof typeof OWN;
/** The number of a document is also its colour. On the landing page they go on where the example ends. */
type Numbers = Partial<Record<OwnId, number>>;
const LANDING: Numbers = { readme: 5, evidence: 6, versions: 7, threats: 8 };
const linkTo = (id: OwnId) => ({ href: `${REPO_URL}/blob/main/${OWN[id].file}`, target: "_blank", rel: "noreferrer" });

type Paragraph = [says: string, doc: OwnId][];

const HOW_IT_WORKS: Paragraph[] = [
  [
    ["You add PDF, Word, Markdown, text and CSV files, and scanned pages are transcribed", "readme"],
    ["Scribe searches these files for every question, and the model is told to answer only from what the search returns", "readme"],
  ],
  [
    ["Every passage that comes back has a number, and the answer cites these numbers", "evidence"],
    ["When the answer is finished, its sentences are checked against the passages they cite", "evidence"],
    ["One is called verified only when the stored passage is unchanged and a model that compares the two finds that it supports the sentence", "evidence"],
  ],
  [
    ["A new version of a file replaces the old one in the search only when it is ready", "versions"],
    ["Citations in older answers still open the version they were written from", "versions"],
  ],
  [["Scanned pages, numbered passages, the check and versions need the Python service. A deployment that has it switched off answers with links to the files", "readme"]],
];

const HOW_IT_IS_BUILT: Paragraph[] = [
  [
    ["Next.js and React show it, Postgres with pgvector stores and searches it, and a Python service reads the files, finds the passages and checks the answers", "readme"],
    ["Files are indexed in small steps that save their progress, so work that was interrupted goes on where it stopped", "readme"],
  ],
  [
    ["Files, questions and answers belong to one workspace, and every query is limited to it", "threats"],
    ["Rules in Postgres that hold even when a query forgets this are written and tested, but not switched on in the public demo yet", "threats"],
  ],
  [
    ["A set of 198 labeled questions measures the search, and a gate in the automatic checks stops a change that makes it worse", "readme"],
    ["The questions that were held back for the final measurement have not been scored yet", "readme"],
  ],
];

/** A question in pen and its answer in print, with the flags of the documents on the edge. */
function Answered({ id, question, as: Heading = "h2", answer, numbers, children }: { id?: string; question: string; as?: "h1" | "h2"; answer: Paragraph[]; numbers: Numbers; children?: ReactNode }) {
  const prose = useRef<HTMLDivElement>(null);
  useSpacedMargin(prose, null);
  return (
    <section id={id} aria-label={question} className="@container/thread -mx-[18px] scroll-mt-6 sm:mx-0">
      <div className="sheet sheet-page sheet-plain pb-6 @min-[480px]/thread:pb-9">
        <Heading className="asked">{question}</Heading>
        <div ref={prose} className="answer-prose mt-4">
          {answer.map((sentences) => (
            <p key={sentences[0][0]}>
              {sentences.map(([says, doc]) => (
                <Fragment key={says}>
                  <span className="claim">
                    {says}
                    <span className="keep">
                      <span className="cite" data-flag={numbers[doc]} data-passage={doc} data-source={doc}>
                        <a {...linkTo(doc)} className="tag" aria-label={`Source ${numbers[doc]}: ${OWN[doc].about}`}>
                          {numbers[doc]}
                        </a>
                        <a {...linkTo(doc)} className="flag" data-n={numbers[doc]} aria-hidden="true" tabIndex={-1} />
                      </span>
                      .
                    </span>
                  </span>{" "}
                </Fragment>
              ))}
            </p>
          ))}
        </div>
        {children}
      </div>
    </section>
  );
}

/** The documents behind the sentences, each with its flag. */
function Documents({ numbers, className }: { numbers: Numbers; className?: string }) {
  return (
    <div className={className}>
      <h2 className="font-semibold">Scribe&rsquo;s own documents</h2>
      <p className="mt-0.5 text-pretty text-desk-quiet">Both answers follow the same rule. A number opens the document in the repository that the sentence rests on.</p>
      <ul className="mt-4 space-y-3">
        {(Object.keys(numbers) as OwnId[]).map((id) => (
          <li key={id} data-flag={numbers[id]} data-passage={id} data-source={id} className="sheet relative ml-[26px] [--flag-out:26px]">
            <span aria-hidden="true" className="flag flag-left top-2.5" data-n={numbers[id]} />
            <a {...linkTo(id)} className="block rounded-[2px] px-4 pb-3 pt-2.5 hover:bg-press">
              <span className="block font-serif text-base">{OWN[id].about}</span>
              <span className="block text-xs text-quiet [overflow-wrap:anywhere]">{OWN[id].file.split("/").at(-1)}</span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function OwnDocuments({ grid }: { grid: string }) {
  const root = useRef<HTMLDivElement>(null);
  useLitPassages(root);
  return (
    <div ref={root} className={cn(grid, "items-start gap-y-10")}>
      <div className="space-y-6">
        <Answered id="how-it-works" question="How does Scribe work?" answer={HOW_IT_WORKS} numbers={LANDING} />
        <Answered id="engineering" question="How is it built?" answer={HOW_IT_IS_BUILT} numbers={LANDING} />
      </div>
      <Documents numbers={LANDING} className="lg:sticky lg:top-8 lg:pl-6" />
    </div>
  );
}

/** The price page of a deployment that sells nothing. */
export function NoPrice({ children }: { children: ReactNode }) {
  return (
    <div className="max-w-[46rem]">
      <Answered as="h1" question="What does Scribe cost?" numbers={{ readme: 1 }} answer={[[["Nothing. Scribe is a portfolio project, and billing is disabled on this deployment", "readme"]]]}>
        {children}
      </Answered>
    </div>
  );
}
