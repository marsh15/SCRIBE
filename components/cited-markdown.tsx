"use client";

import { createContext, useContext, useMemo, useRef } from "react";
import ReactMarkdown, { type Components, type Options } from "react-markdown";
import { AnswerEvidenceInspector } from "@/components/answer-evidence-inspector";
import type { RagToolResult } from "@/lib/rag-types";
import { ClaimBadge, VerificationStatus } from "@/components/claim-badge";
import { CitationLink, EvidenceViewer } from "@/components/evidence-viewer";
import { passageNumber, useFlag, useSpacedMargin } from "@/components/source-flag";
import { markClaims, rehypeClaims, rehypeKeepTags, takeMarks, withoutMarks } from "@/lib/claim-spans";
import {
  claimsOfLabels,
  linkCitations,
  parseCitationHref,
  type CitationEvidence,
  type EvidenceByLabel,
} from "@/lib/evidence/citations";
import { hasPages, pageLabel } from "@/lib/evidence/open-plan";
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
      className="cite"
    >
      <span className="tag tag-broken">
        <span className="sr-only">[E</span>
        {passageNumber(label)}
        <span className="sr-only">]</span>
      </span>
      <span className="sr-only"> invalid citation, no matching evidence</span>
    </span>
  );
}

/** A passage behind a sentence: its number in the text, and a flag in the colour of its document on the edge of the sheet. */
function Citation({ item, claim }: { item: CitationEvidence; claim?: string }) {
  const flag = useFlag()(item.sourceId);
  const place = pageLabel(item.page, hasPages(item.sourceName), item.pageEnd) ?? item.headingPath?.at(-1);
  return (
    <span className="cite" data-flag={flag} data-passage={item.itemId} data-source={item.sourceId} title={place ? `${item.sourceName}, ${place}` : item.sourceName}>
      <CitationLink itemId={item.itemId} label={item.label} sourceName={item.sourceName} page={item.page} pageEnd={item.pageEnd} claim={claim} />
      {/* The same citation again for the pointer. The tag is the control for the keyboard and for screen readers. */}
      <span
        aria-hidden="true"
        className="flag"
        data-n={passageNumber(item.label)}
        onClick={(event) => event.currentTarget.parentElement?.querySelector("button")?.click()}
      />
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
    return item ? <Citation item={item} claim={claim} /> : <InvalidCitation label={cite.label} />;
  }
  const isInternal = href?.startsWith("/");
  return (
    <a href={href} target={isInternal ? undefined : "_blank"} rel={isInternal ? undefined : "noopener noreferrer"}>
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
const KEEP_TAGS: [typeof rehypeKeepTags, Parameters<typeof rehypeKeepTags>[0]] = [rehypeKeepTags, { isTag: (href) => typeof href === "string" && parseCitationHref(href) !== null }];

/** Assistant markdown with `[E#]` rendered as CitationLink (T23 viewer) when backed by evidence, else as an invalid mark. */
export function CitedMarkdown({
  text: written,
  evidence,
  verification,
  streaming = false,
  inspectable,
  retrievalResults = [],
}: {
  text: string;
  evidence: EvidenceByLabel;
  /** Python-engine messages only (T26). Absent: no verdicts and no verification line. */
  verification?: VerificationData;
  streaming?: boolean;
  /** Explicitly include or exclude the inspector; by default it appears when answer data exists. */
  inspectable?: boolean;
  retrievalResults?: RagToolResult[];
}) {
  const phase = verificationPhase(streaming, verification);
  const { markdown, plugins, answer, cited } = useMemo(() => {
    const text = withoutMarks(written);
    const claims = splitClaims(text);
    const verdicts = verification?.state === "done" ? matchClaims(claims, verification.claims.map((claim) => ({ ...claim, text: withoutMarks(claim.text) }))) : NO_VERDICTS;
    const marked = markClaims(text, claims);
    const annotated = verdicts.size > 0 ? annotateClaims(marked.text, marked.claims, verdicts) : marked.text;
    const { markdown, spans } = takeMarks(linkCitations(annotated, evidence, claimsOfLabels(text, claims)));
    return {
      markdown,
      plugins: [[rehypeClaims, { markdown, spans, statusOf: (index: number) => verdicts.get(index)?.status }], KEEP_TAGS] satisfies Options["rehypePlugins"],
      answer: { evidence, claims, verdicts },
      cited: new Set(extractLabels(text)),
    };
  }, [written, evidence, verification]);
  const prose = useRef<HTMLDivElement>(null);
  useSpacedMargin(prose, markdown);
  return (
    <EvidenceViewer>
      <AnswerContext value={answer}>
        <div ref={prose} className="answer-prose" data-streaming={streaming || undefined}>
          <ReactMarkdown components={COMPONENTS} remarkPlugins={PLUGINS} rehypePlugins={plugins}>{markdown}</ReactMarkdown>
        </div>
      </AnswerContext>
      {verification || phase === "generating" ? <VerificationStatus phase={phase} data={verification} /> : null}
      {(inspectable ?? (!!evidence.size || !!verification || streaming)) && (
        <AnswerEvidenceInspector evidence={evidence} cited={cited} verification={verification} streaming={streaming} retrievalResults={retrievalResults} />
      )}
    </EvidenceViewer>
  );
}
