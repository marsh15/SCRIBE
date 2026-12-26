"use client";

import { createContext, useContext, useMemo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import { AnswerEvidenceInspector } from "@/components/answer-evidence-inspector";
import type { RagToolResult } from "@/lib/rag-types";
import { ClaimBadge, VerificationStatus } from "@/components/claim-badge";
import { CitationLink, EvidenceViewer } from "@/components/evidence-viewer";
import {
  claimsOfLabels,
  linkCitations,
  parseCitationHref,
  type EvidenceByLabel,
} from "@/lib/evidence/citations";
import { extractLabels, splitClaims, type Claim } from "@/lib/evidence/claims";
import { remarkTables } from "@/lib/markdown-tables";
import {
  annotateClaims,
  matchClaims,
  parseClaimHref,
  verificationPhase,
  type VerificationData,
  type VerifiedClaim,
} from "@/lib/evidence/verification";

/** Marker for a label that no stored evidence item backs. Not a link, not clickable. */
export function InvalidCitation({ label }: { label: string }) {
  return (
    <span
      data-testid="invalid-citation"
      title="Invalid citation: this label does not match any evidence retrieved for this answer"
      className="mx-0.5 rounded-[2px] border border-dashed border-bad/60 px-1 font-mono text-[0.72em] text-bad line-through"
    >
      [{label}]
      <span className="sr-only"> invalid citation, no matching evidence</span>
    </span>
  );
}

type AnswerData = { evidence: EvidenceByLabel; claims: readonly Claim[]; verdicts: ReadonlyMap<number, VerifiedClaim> };
const NO_VERDICTS: AnswerData["verdicts"] = new Map();
const AnswerContext = createContext<AnswerData>({ evidence: new Map(), claims: [], verdicts: NO_VERDICTS });

/** A link in an answer is a citation, a claim's verdict (both inserted as links by lib/evidence), or an ordinary link. */
const AnswerLink: Components["a"] = ({ href, children }) => {
  const { evidence, claims, verdicts } = useContext(AnswerContext);
  const claimIndex = parseClaimHref(href);
  if (claimIndex !== null) {
    const claim = verdicts.get(claimIndex);
    return claim ? <ClaimBadge status={claim.status} /> : null;
  }
  const cite = parseCitationHref(href);
  if (cite) {
    const item = cite.kind === "valid" ? evidence.get(cite.label) : undefined;
    const claim = cite.kind === "valid" && cite.claim !== null ? claims[cite.claim]?.text : undefined;
    return item ? (
      <CitationLink itemId={item.itemId} label={item.label} sourceName={item.sourceName} page={item.page} pageEnd={item.pageEnd} claim={claim} />
    ) : (
      <InvalidCitation label={cite.label} />
    );
  }
  const isInternal = href?.startsWith("/");
  return (
    <a href={href} target={isInternal ? undefined : "_blank"} rel={isInternal ? undefined : "noopener noreferrer"} className="font-medium">
      {children}
    </a>
  );
};

// One constant object: with new component functions on every render, React would rebuild every link of the answer each time,
// and the reader would lose keyboard focus.
const COMPONENTS: Components = {
  a: AnswerLink,
  // Never load an image from an answer. A hostile document can steer the text, and an image URL is fetched without a
  // click, so it could send private text to another server.
  img: ({ alt }) => (alt ? <span>{alt}</span> : null),
  // A wide table scrolls by itself on a phone, also with the keyboard.
  table: ({ children }) => (
    <div role="group" aria-label="Table" tabIndex={0} className="overflow-x-auto">
      <table>{children}</table>
    </div>
  ),
};
const PLUGINS = [remarkTables];

/** Assistant markdown with `[E#]` rendered as CitationLink (T23 viewer) when backed by evidence, else as an invalid mark. */
export function CitedMarkdown({
  text,
  evidence,
  verification,
  streaming = false,
  inspectable,
  retrievalResults = [],
}: {
  text: string;
  evidence: EvidenceByLabel;
  /** Python-engine messages only (T26). Absent: no badges and no verification line. */
  verification?: VerificationData;
  streaming?: boolean;
  /** Explicitly include or exclude the inspector; by default it appears when answer data exists. */
  inspectable?: boolean;
  retrievalResults?: RagToolResult[];
}) {
  const phase = verificationPhase(streaming, verification);
  const { markdown, answer, cited } = useMemo(() => {
    const claims = splitClaims(text);
    const verdicts = verification?.state === "done" ? matchClaims(claims, verification.claims) : NO_VERDICTS;
    const annotated = verdicts.size > 0 ? annotateClaims(text, claims, verdicts) : text;
    return {
      markdown: linkCitations(annotated, evidence, claimsOfLabels(text, claims)),
      answer: { evidence, claims, verdicts },
      cited: new Set(extractLabels(text)),
    };
  }, [text, evidence, verification]);
  return (
    <EvidenceViewer>
      <AnswerContext value={answer}>
        <div className="answer-prose">
          <ReactMarkdown components={COMPONENTS} remarkPlugins={PLUGINS}>{markdown}</ReactMarkdown>
        </div>
      </AnswerContext>
      {verification || phase === "generating" ? <VerificationStatus phase={phase} data={verification} /> : null}
      {(inspectable ?? (!!evidence.size || !!verification || streaming)) && (
        <AnswerEvidenceInspector evidence={evidence} cited={cited} verification={verification} streaming={streaming} retrievalResults={retrievalResults} />
      )}
    </EvidenceViewer>
  );
}
