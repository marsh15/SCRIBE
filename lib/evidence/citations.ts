import type { Claim } from "@/lib/evidence/claims";
import { extractRagToolResult } from "@/lib/rag-types";

/** An evidence item as the answer can reference it: enough to open the viewer, name the link and say where it stands. */
export type CitationEvidence = {
  itemId: string;
  label: string;
  /** Which source it is: two of them can have the same name. */
  sourceId?: number;
  sourceName: string;
  page: number | null;
  /** The last page, when the passage runs over more than one. */
  pageEnd?: number | null;
  /** The headings it stands under, outermost first. */
  headingPath?: string[];
};

export type EvidenceByLabel = ReadonlyMap<string, CitationEvidence>;

const VALID_HREF = "#cite-";
const INVALID_HREF = "#invalid-cite-";

type PartLike = { type?: string; output?: unknown; result?: unknown };

/**
 * Evidence items a message can cite: only items stored by a real retrieval (T25) and carried in that message's own
 * search tool results (live `tool-*` parts or persisted `tool-invocation` parts). Labels are unique within a turn, and the
 * items come in the order of their labels.
 */
export function collectEvidenceByLabel(parts: readonly unknown[] | undefined): Map<string, CitationEvidence> {
  const items: CitationEvidence[] = [];
  for (const raw of parts ?? []) {
    const part = raw as PartLike;
    if (typeof part?.type !== "string" || !(part.type.startsWith("tool-") || part.type === "tool-invocation")) continue;
    const result = extractRagToolResult(part.output ?? part.result);
    for (const { id, label, sourceId, sourceName, pageStart, pageEnd, headingPath } of result?.evidence?.items ?? []) {
      if (!items.some((item) => item.label === label)) {
        items.push({ itemId: id, label, sourceId, sourceName, page: pageStart, pageEnd, headingPath });
      }
    }
  }
  const number = (item: CitationEvidence) => Number(item.label.replace(/\D/g, ""));
  return new Map(items.sort((a, b) => number(a) - number(b)).map((item) => [item.label, item]));
}

const LABEL = /\[(E\d+)\](?!\()/g;

/** The index of the claim that each label of the text stands in, in the order of the labels. */
export function claimsOfLabels(text: string, claims: readonly Claim[]): (number | undefined)[] {
  return [...text.matchAll(LABEL)].map((label) => claims.find((claim) => label.index < claim.end)?.index);
}

/**
 * Rewrite `[E3]` into a markdown link the renderer turns into a CitationLink. A label that is not in any bundle of
 * this message (for example `[E9]`) becomes an invalid-citation marker instead: never a link (full verification: T26).
 * `claimOf` (see claimsOfLabels) lets the link name its sentence, so that the viewer can mark what backs it.
 */
export function linkCitations(text: string, evidence: EvidenceByLabel, claimOf: readonly (number | undefined)[] = []): string {
  let position = 0;
  return text.replace(LABEL, (_m, label: string) => {
    const claim = claimOf[position++];
    return evidence.has(label)
      ? `[${label}](${VALID_HREF}${label}${claim === undefined ? "" : `@${claim}`})`
      : `[${label}](${INVALID_HREF}${label})`;
  });
}

export type CitationHref =
  | { kind: "valid"; label: string; claim: number | null }
  | { kind: "invalid"; label: string }
  | null;

export function parseCitationHref(href: string | undefined): CitationHref {
  if (!href) return null;
  if (href.startsWith(VALID_HREF)) {
    const [label, claim] = href.slice(VALID_HREF.length).split("@");
    return { kind: "valid", label, claim: claim === undefined ? null : Number(claim) };
  }
  if (href.startsWith(INVALID_HREF)) return { kind: "invalid", label: href.slice(INVALID_HREF.length) };
  return null;
}
