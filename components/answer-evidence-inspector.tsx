"use client";

import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { CitationLink } from "@/components/evidence-viewer";
import type { EvidenceByLabel } from "@/lib/evidence/citations";
import { hasPages } from "@/lib/evidence/open-plan";
import { STATUS_META, type VerificationData } from "@/lib/evidence/verification";
import type { RagToolResult } from "@/lib/rag-types";
import { AnswerRetrievalDiagnostics } from "@/components/answer-retrieval-diagnostics";

/** Evidence and claim results belong to this answer, not the latest search in the chat. */
export function AnswerEvidenceInspector({
  evidence,
  verification,
  streaming,
  retrievalResults,
}: {
  evidence: EvidenceByLabel;
  verification?: VerificationData;
  streaming: boolean;
  retrievalResults: RagToolResult[];
}) {
  const [open, setOpen] = useState(false);
  return (
    <details className="group/insp mt-5 border-t border-border not-prose" onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        <ChevronRight className="size-3.5 transition-transform duration-200 group-open/insp:rotate-90" aria-hidden="true" />
        Evidence inspector
      </summary>
      {open && (
        <div className="space-y-5 pb-2 pl-5 text-[13px] leading-5" data-testid="answer-evidence-inspector">
          <section>
            <h3 className="text-xs font-semibold text-muted-foreground">Retrieved evidence</h3>
            {evidence.size ? (
              <ul className="mt-1.5 divide-y divide-border">
                {[...evidence.values()].map((item) => (
                  <li key={item.label} className="flex flex-wrap items-center gap-x-2 py-1">
                    <CitationLink itemId={item.itemId} label={item.label} sourceName={item.sourceName} page={item.page} />
                    <span className="min-w-0 break-words">
                      {item.sourceName}
                      {item.page != null ? ` · Page ${item.page}` : hasPages(item.sourceName) ? " · Page unavailable" : ""}
                    </span>
                  </li>
                ))}
              </ul>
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
                    <p className="break-words">{claim.text}</p>
                    <p className="mt-1.5 flex flex-wrap items-center gap-x-1 text-muted-foreground">
                      <span>{STATUS_META[claim.status].label}</span>
                      {claim.labels.length > 0 && <span aria-hidden="true">{" · "}</span>}
                      {claim.labels.map((label) => {
                        const cited = evidence.get(label);
                        return cited ? (
                          <CitationLink key={label} itemId={cited.itemId} label={cited.label} sourceName={cited.sourceName} page={cited.page} />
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
