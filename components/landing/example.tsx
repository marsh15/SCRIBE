"use client";

import { Fragment, useRef, useState } from "react";
import { DOCS, Original, type DocId } from "@/components/landing/originals";
import { useSpacedMargin } from "@/components/source-flag";
import type { ClaimStatus } from "@/lib/evidence/verification";
import { cn } from "@/lib/utils";

/*
 * An answer to try out, with every verdict in it. It is written by hand and says what the example documents say, except for the one sentence
 * that is wrong on purpose.
 */

type Sentence = { says: string; status: ClaimStatus } & ({ doc: DocId; words: string } | { doc?: undefined });

const QUESTION = "I start in Rotterdam in March. How much annual leave do I get, can I carry unused days over, and can I lease a bicycle?";

const ANSWER: Sentence[][] = [
  [
    {
      says: "Full-time employees get 27 working days of annual leave per calendar year, in addition to public holidays",
      status: "VERIFIED",
      doc: 1,
      words: "Full-time employees are entitled to 27 working days of annual leave per calendar year. This entitlement is in addition to public holidays.",
    },
    { says: "The onboarding handbook still says 24 days", status: "VERIFIED", doc: 2, words: "New joiners receive 24 days of annual leave, as set out in the leave policy." },
    {
      says: "Your contract follows the leave policy in force on 1 January, so the 27 days count",
      status: "PARTIAL",
      doc: 3,
      words: "Annual leave is governed by the Leave Policy in force on 1 January of the relevant calendar year.",
    },
  ],
  [
    {
      says: "Up to 8 unused days can be carried over, and they must be taken by 30 June of the following year",
      status: "VERIFIED",
      doc: 1,
      words: "Up to 8 unused days may be carried over and must be taken by 30 June of the following year.",
    },
    { says: "Days you do not take by then are paid out", status: "UNSUPPORTED", doc: 1, words: "Days not taken by that date lapse without compensation." },
  ],
  [
    {
      says: "Employees in the Netherlands can lease a bicycle: the company pays all of it, up to EUR 1,500 a year, after a waiting period of 180 days",
      status: "VERIFIED",
      doc: 4,
      words: "Bicycle lease",
    },
    { says: "The documents do not say whether the waiting period is shorter for people who have worked here before", status: "UNCITED" },
  ],
];

/** `verdicts` are the words of the product. They come from the page on the server, because their module also holds server code. */
export function Example({ grid, verdicts }: { grid: string; verdicts: Record<ClaimStatus, string> }) {
  const [open, setOpen] = useState<[paragraph: number, sentence: number]>([0, 0]);
  const [chosen, setChosen] = useState(false);
  const prose = useRef<HTMLDivElement>(null);
  useSpacedMargin(prose, open);
  const shown = ANSWER[open[0]][open[1]];
  const choose = (paragraph: number, sentence: number) => {
    setOpen([paragraph, sentence]);
    setChosen(true);
  };
  const original = (className: string) => shown.doc && <Original doc={shown.doc} words={shown.words} className={className} />;

  return (
    <div className={cn(grid, "items-start")}>
      <article aria-label="Example answer" className="@container/thread -mx-[18px] sm:mx-0">
        <div className="sheet sheet-page pb-6 @min-[480px]/thread:pb-9">
          <h2 className="asked">{QUESTION}</h2>
          <div ref={prose} className="answer-prose mt-4 @min-[660px]/thread:mt-5">
            {ANSWER.map((sentences, p) => (
              <Fragment key={p}>
                <p>
                  {sentences.map((sentence, s) => {
                    const { says, status, doc } = sentence;
                    const lit = open[0] === p && open[1] === s;
                    return (
                      <Fragment key={says}>
                        <span className="claim" data-status={status}>
                          {says}
                          <span className="keep">
                            {doc && (
                              <span className="cite" data-flag={doc} data-lit={lit || undefined}>
                                <button
                                  type="button"
                                  className="tag"
                                  aria-pressed={lit}
                                  aria-label={`Passage ${doc}: ${DOCS[doc].file}, ${DOCS[doc].place}`}
                                  onClick={() => choose(p, s)}
                                >
                                  {doc}
                                </button>
                                <span aria-hidden="true" className="flag" data-n={doc} onClick={() => choose(p, s)} />
                              </span>
                            )}
                            .
                          </span>
                        </span>
                        {status !== "VERIFIED" && <span className="verdict-space"> </span>}
                        <span className={status === "VERIFIED" ? "sr-only" : "verdict"} data-status={status}>
                          {verdicts[status]}
                        </span>{" "}
                      </Fragment>
                    );
                  })}
                </p>
                {/* On a small screen the page opens right under the paragraph that it belongs to. */}
                {open[0] === p && original("my-5 ml-6 lg:hidden")}
              </Fragment>
            ))}
          </div>
        </div>
      </article>
      <div className="hidden pl-6 lg:block">{original("")}</div>
      <p role="status" className="sr-only">
        {chosen && shown.doc && `Shown: ${DOCS[shown.doc].file}, ${DOCS[shown.doc].place}. ${shown.words}`}
      </p>
    </div>
  );
}
