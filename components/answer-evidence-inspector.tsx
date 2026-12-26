"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { CitationLink } from "@/components/evidence-viewer";
import { PassageIndex } from "@/components/passage-index";
import type { EvidenceByLabel } from "@/lib/evidence/citations";
import { STATUS_META, type VerificationData } from "@/lib/evidence/verification";
import type { RagToolResult } from "@/lib/rag-types";
import { AnswerRetrievalDiagnostics } from "@/components/answer-retrieval-diagnostics";

/**
 * A claim is stored in the Markdown of its answer. Here it stands as the answer shows it: without the marks for bold and code, and on
 * one line. What stands in code is text, also `<br>` and `**`. A `**` between two blanks or inside "2**3" marks nothing.
 */
const shown = (claim: string) =>
  claim.replace(/`([^`]+)`|<br\s*\/?>|(?<![\p{L}\p{N}])\*\*(?=\S)|(?<=\S)\*\*(?![\p{L}\p{N}])/giu, (mark: string, code?: string) =>
    code ?? (mark.startsWith("<") ? " " : ""),
  );

/** Evidence and claim results belong to this answer, not the latest search in the chat. */
export function AnswerEvidenceInspector({
  evidence,
  cited,
  verification,
  streaming,
  retrievalResults,
}: {
  evidence: EvidenceByLabel;
  /** The labels that stand in the answer's text. */
  cited: ReadonlySet<string>;
  verification?: VerificationData;
  streaming: boolean;
  retrievalResults: RagToolResult[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="group/insp mt-5 border-t border-border" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform duration-200 group-open/insp:rotate-90" aria-hidden="true" />
        Evidence inspector
      </summary>
      {open && (
        <div className="space-y-5 pb-2 pl-5 text-[13px] leading-5" data-testid="answer-evidence-inspector">
          <section>
            <h3 className="text-xs font-semibold text-muted-foreground">Retrieved evidence</h3>
            {evidence.size ? (
              <PassageIndex label="Retrieved evidence" passages={[...evidence.values()]} cited={cited} />
            ) : <p className="mt-1 text-muted-foreground">{streaming ? "Evidence is not yet available." : "No evidence is available for this answer."}</p>}
          </section>
          <AnswerRetrievalDiagnostics results={retrievalResults} />
          <section>
            <h3 className="text-xs font-semibold text-muted-foreground">Claim verification</h3>
            {!verification && <p className="mt-1 text-muted-foreground">{streaming ? "Waiting for verification." : "Verification is unavailable for this answer."}</p>}
            {verification?.state === "verifying" && <p className="mt-1 text-muted-foreground">Verifying citations…</p>}
            {verification?.state === "unavailable" && <p className="mt-1 text-muted-foreground">Verification unavailable.</p>}
            {verification?.state === "done" && (verification.claims.length ? (
              <ul className="mt-1.5 space-y-2">
                {verification.claims.map((claim, index) => (
                  <li key={index} className="rounded-md border border-border bg-background p-3" data-testid="claim-row">
                    <p className="break-words">{shown(claim.text)}</p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-1 text-muted-foreground">
                      <span>{STATUS_META[claim.status].label}</span>
                      {claim.labels.length > 0 && <span aria-hidden="true">{" · "}</span>}
                      {claim.labels.map((label) => {
                        const cited = evidence.get(label);
                        return cited ? (
                          <CitationLink key={label} itemId={cited.itemId} label={cited.label} sourceName={cited.sourceName} page={cited.page} pageEnd={cited.pageEnd} />
                        ) : (
                          <span key={label} className="px-1">[{label}] · no stored evidence</span>
                        );
                      })}
                    </p>
                    <p className="text-muted-foreground">{claim.conflict === "CONTRADICTED"
                      ? "The verifier found a direct contradiction. Compare the claim with the cited passage."
                      : claim.conflict === "CONFLICTING_SOURCES"
                        ? "The verifier found conflicting statements in the cited passages. Check their dates and conditions."
                        : STATUS_META[claim.status].description}</p>
                  </li>
                ))}
              </ul>
            ) : <p className="mt-1 text-muted-foreground">No claims were available to verify.</p>)}
          </section>
          <section className="text-muted-foreground">
            <p>Verification time {verification?.state === "done" && verification.durationMs != null
              ? `${verification.durationMs} ms before saving` : "not recorded"}</p>
            {!retrievalResults.some((r) => r.retrieval?.snapshotAt) && <p>Retrieval snapshot cutoff not recorded.</p>}
            {verification?.state === "done" && !verification.claims.some((c) => c.conflict) && <p>Conflict explanation not recorded.</p>}
          </section>
        </div>
      )}
    </details>
  );
}
