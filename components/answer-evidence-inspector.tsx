"use client";

import { useState } from "react";
import { AnswerRetrievalDiagnostics } from "@/components/answer-retrieval-diagnostics";
import { CitationLink } from "@/components/evidence-viewer";
import { PassageIndex } from "@/components/passage-index";
import { decidingParts, Excerpt, usePassages } from "@/components/passage-text";
import { passageNumber, useFlag } from "@/components/source-flag";
import type { CitationEvidence, EvidenceByLabel } from "@/lib/evidence/citations";
import { hasPages, pageLabel } from "@/lib/evidence/open-plan";
import type { EvidenceAvailable } from "@/lib/evidence/types";
import { STATUS_META, type VerificationData, type VerifiedClaim } from "@/lib/evidence/verification";
import type { RagToolResult } from "@/lib/rag-types";
import { cn } from "@/lib/utils";

/**
 * A claim is stored in the Markdown of its answer. Here it stands as the answer shows it: without the marks for bold and code, and on
 * one line. What stands in code is text, also `<br>` and `**`. A `**` between two blanks or inside "2**3" marks nothing.
 */
const shown = (claim: string) =>
  claim.replace(/`([^`]+)`|<br\s*\/?>|(?<![\p{L}\p{N}])\*\*(?=\S)|(?<=\S)\*\*(?![\p{L}\p{N}])/giu, (mark: string, code?: string) =>
    code ?? (mark.startsWith("<") ? " " : ""),
  );

type Props = {
  evidence: EvidenceByLabel;
  /** The labels that stand in the answer's text. */
  cited: ReadonlySet<string>;
  verification?: VerificationData;
  streaming: boolean;
  retrievalResults: RagToolResult[];
};

/** Evidence and claim results belong to this answer, not the latest search in the chat. */
export function AnswerEvidenceInspector(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <details className="answer-foot" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="inline-flex min-h-11 list-none items-center font-semibold text-pen hover:underline hover:underline-offset-4 [&::-webkit-details-marker]:hidden">
        Evidence inspector
      </summary>
      {open && <Inspected {...props} />}
    </details>
  );
}

function Inspected({ evidence, cited, verification, streaming, retrievalResults }: Props) {
  const claims = verification?.state === "done" ? verification.claims : [];
  return (
    <div className="space-y-9 pb-5 pt-3" data-testid="answer-evidence-inspector">
      <section>
        <h3 className="font-semibold">Claim verification</h3>
        {!verification && <Nothing>{streaming ? "Waiting for verification." : "Verification is unavailable for this answer."}</Nothing>}
        {verification?.state === "verifying" && <Nothing>Verifying citations…</Nothing>}
        {verification?.state === "unavailable" && <Nothing>Verification unavailable.</Nothing>}
        {verification?.state === "done" && (claims.length > 0 ? <ParallelText claims={claims} evidence={evidence} /> : <Nothing>No claims were available to verify.</Nothing>)}
      </section>
      <section>
        <h3 className="font-semibold">Retrieved evidence</h3>
        {evidence.size ? (
          <PassageIndex label="Retrieved evidence" passages={[...evidence.values()]} cited={cited} />
        ) : (
          <Nothing>{streaming ? "Evidence is not yet available." : "No evidence is available for this answer."}</Nothing>
        )}
      </section>
      <section className="text-quiet">
        <AnswerRetrievalDiagnostics results={retrievalResults} />
        <p>
          Verification time {verification?.state === "done" && verification.durationMs != null ? `${verification.durationMs} ms before saving` : "not recorded"}
        </p>
        {!retrievalResults.some((r) => r.retrieval?.snapshotAt) && <p>Retrieval snapshot cutoff not recorded.</p>}
        {verification?.state === "done" && !claims.some((claim) => claim.conflict) && <p>Conflict explanation not recorded.</p>}
      </section>
    </div>
  );
}

const Nothing = ({ children }: { children: string }) => <p className="mt-1 text-quiet">{children}</p>;

function reasonFor({ status, conflict }: VerifiedClaim) {
  if (conflict === "CONTRADICTED") return "The verifier found a direct contradiction. Compare the claim with the cited passage.";
  if (conflict === "CONFLICTING_SOURCES") return "The verifier found conflicting statements in the cited passages. Check their dates and conditions.";
  return status === "VERIFIED" ? null : STATUS_META[status].description;
}

/** Like a translation with the original beside it: each sentence of the answer on the left, the words of the document it rests on at its right. */
function ParallelText({ claims, evidence }: { claims: VerifiedClaim[]; evidence: EvidenceByLabel }) {
  const passages = usePassages(claims.flatMap((claim) => claim.labels.flatMap((label) => evidence.get(label)?.itemId ?? [])));
  return (
    <ul className="mt-4 space-y-8">
      {claims.map((claim, index) => {
        const { label } = STATUS_META[claim.status];
        const reason = reasonFor(claim);
        const beside = claim.labels.flatMap((name) => evidence.get(name) ?? []);
        return (
          <li key={index} data-testid="claim-row" className="grid gap-x-10 gap-y-4 @min-[560px]/thread:grid-cols-2">
            <div>
              <p className="font-serif text-[0.9375rem] leading-[1.55] [overflow-wrap:anywhere]"><Sentence text={shown(claim.text)} /></p>
              <p className="mt-2 flex flex-wrap items-center gap-x-1.5 gap-y-2">
                <span className={cn("font-semibold", (claim.status === "UNSUPPORTED" || claim.status === "INVALID_CITATION") && "text-red")}>{label}</span>
                {claim.labels.length > 0 && <span className="sr-only">{" · "}</span>}
                {claim.labels.map((name) => {
                  const item = evidence.get(name);
                  return item ? (
                    <CitedTag key={name} item={item} claim={claim.text} />
                  ) : (
                    <span key={name} className="text-red">
                      <span className="tag tag-broken">
                        <span className="sr-only">[E</span>
                        {passageNumber(name)}
                        <span className="sr-only">]</span>
                      </span>
                      <span className="sr-only">: </span> no stored evidence
                    </span>
                  );
                })}
              </p>
              {reason && <p className="mt-0.5 text-quiet">{reason}</p>}
            </div>
            {beside.length > 0 && (
              <div className="space-y-4">
                {beside.map((item) => (
                  <Beside key={item.label} item={item} passage={passages.get(item.itemId)} claim={claim.text} />
                ))}
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The labels are written in the sentence. To the eye they stand below it, as the numbered tags that open the passage. */
const Sentence = ({ text }: { text: string }) =>
  text.split(/(\s*\[E\d+\])/).map((part, i) => (i % 2 ? <span key={i} className="sr-only">{part}</span> : part));

function CitedTag({ item, claim }: { item: CitationEvidence; claim: string }) {
  return (
    <span data-flag={useFlag()(item.sourceId)}>
      <CitationLink itemId={item.itemId} label={item.label} sourceName={item.sourceName} page={item.page} pageEnd={item.pageEnd} claim={claim} />
    </span>
  );
}

/** What the document says, with the marker over the words that decide. */
function Beside({ item, passage, claim }: { item: CitationEvidence; passage: EvidenceAvailable | null | undefined; claim: string }) {
  const place = pageLabel(item.page, hasPages(item.sourceName), item.pageEnd);
  return (
    <div data-flag={useFlag()(item.sourceId)} className="relative pl-5">
      <span className="source-flag top-0" aria-hidden="true" />
      <p className="text-xs text-quiet [overflow-wrap:anywhere]">
        {item.sourceName}
        {place && `, ${place.toLowerCase()}`}
      </p>
      {passage && (
        <blockquote className="mt-1 line-clamp-8 font-serif leading-[1.55] text-quiet [overflow-wrap:anywhere]">
          <Excerpt passage={passage} parts={decidingParts(passage, [claim])} />
        </blockquote>
      )}
    </div>
  );
}
