"use client";

import type { UIMessage } from "@ai-sdk/react";
import { CitationLink, EvidenceViewer, Marked } from "@/components/evidence-viewer";
import { PassageIndex } from "@/components/passage-index";
import { useFlag } from "@/components/source-flag";
import { useState, useEffect, useMemo, type ReactNode } from "react";
import {
  answerText,
  countKnowledgeBaseInvocations,
  getLastKnowledgeBaseInvocation,
  getMessageRagResults,
} from "@/lib/chat-tools";
import { collectEvidenceByLabel, type CitationEvidence } from "@/lib/evidence/citations";
import { extractLabels, splitClaims } from "@/lib/evidence/claims";
import { hasPages, pageLabel, planOpen } from "@/lib/evidence/open-plan";
import type { TextRange } from "@/lib/evidence/quote-match";
import type { EvidenceAvailable, EvidenceOpen } from "@/lib/evidence/types";
import {
  extractRagToolResult,
  searchOutage,
  type RagAnswerability,
  type RagRetrievalMeta,
  type RagToolChunk,
} from "@/lib/rag-types";

interface RAGInspectorProps {
  messages: UIMessage[];
  status: string;
  chatId?: string;
}

type PersistedTrace = {
  trace: {
    id: string;
    status: string;
    query: string;
    embeddingMs: number;
    retrievalMs: number;
    generationMs: number | null;
    totalMs: number | null;
    topK: number;
    threshold: number;
  };
  chunks: Array<{
    id: number;
    documentId: number;
    fileId: number;
    fileName: string;
    chunkIndex: number;
    similarity: number;
    rank: number;
    contentPreview: string;
    metadata: unknown;
  }>;
  evaluation: {
    status: string;
    judgeModel: string;
    groundednessScore: number | null;
    answerRelevanceScore: number | null;
    citationSupportScore: number | null;
    overallScore: number | null;
    verdict: string | null;
    rationale: string | null;
    error: string | null;
  } | null;
};

type TraceResponse = {
  trace: PersistedTrace | null;
};

/** Why the gate let no passage through, see evaluate_gate in scribe_intel/evidence_bundle.py. */
const WHY_INSUFFICIENT: Record<string, string> = {
  below_tau: "The passages that came closest are listed below. None is close enough to answer from.",
  no_results: "The search found no passage for this question.",
  no_sources: "None of your sources can be searched yet.",
};

export function RAGInspector({ messages, status, chatId }: RAGInspectorProps) {
  const flagOf = useFlag();
  const activity = currentActivity(messages, status);
  const isLoading = activity !== null;

  const lastToolInvocation = getLastKnowledgeBaseInvocation(messages);
  const liveToolResult = extractRagToolResult(lastToolInvocation?.result);

  // Only the legacy engine stores a trace here. What a Python answer read came with the answer itself.
  const tracedChatId = messages.length > 0 && liveToolResult?.engine !== "python" ? chatId : undefined;
  const [persistedTrace, setPersistedTrace] = useState<PersistedTrace | null>(null);

  useEffect(() => {
    if (!tracedChatId) {
      setPersistedTrace(null);
      return;
    }

    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const fetchTrace = async (attempt = 0) => {
      try {
        const response = await fetch(`/api/rag/latest?chatId=${encodeURIComponent(tracedChatId)}`, {
          cache: "no-store",
        });
        if (!response.ok) return;

        const data = (await response.json()) as TraceResponse;
        if (cancelled) return;

        setPersistedTrace(data.trace);

        const needsEval =
          !isLoading &&
          data.trace &&
          !data.trace.evaluation &&
          attempt < 5;

        if (needsEval) {
          retry = setTimeout(() => void fetchTrace(attempt + 1), 1200);
        }
      } catch (error) {
        if (!cancelled) console.error("[RAGInspector] Failed to load trace:", error);
      }
    };

    if (!isLoading || liveToolResult?.traceId) {
      void fetchTrace();
    }

    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [tracedChatId, isLoading, liveToolResult?.traceId, messages.length]);

  const totalMessages = messages.length;
  const toolInvocations = countKnowledgeBaseInvocations(messages);
  const trace = persistedTrace?.trace;
  const timings = trace
    ? {
        embeddingMs: trace.embeddingMs,
        retrievalMs: trace.retrievalMs,
        generationMs: trace.generationMs,
        totalMs: trace.totalMs,
      }
    : liveToolResult
      ? {
          embeddingMs: liveToolResult.timings.embeddingMs,
          retrievalMs: liveToolResult.timings.retrievalMs,
          generationMs: null,
          totalMs: liveToolResult.timings.totalMs,
        }
      : null;
  const displayChunks =
    !liveToolResult?.retrieval && persistedTrace?.chunks && persistedTrace.chunks.length > 0
      ? persistedTrace.chunks
      : liveToolResult?.chunks ?? [];
  const evaluation = persistedTrace?.evaluation ?? null;
  // Only the legacy engine has a judge, and only its answers have a persisted trace.
  const evalPending = !isLoading && !!trace && !evaluation;

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  // What this answer's own searches handed to it. It does not have to cite all of it.
  const exhibits = [...collectEvidenceByLabel(lastAssistant?.parts).values()];
  const answer = lastAssistant ? answerText(lastAssistant) : "";
  const labelsInAnswer = new Set(extractLabels(answer));
  const cited = exhibits.filter((item) => labelsInAnswer.has(item.label));
  const notCited = exhibits.filter((item) => !labelsInAnswer.has(item.label));
  // An answer can take two searches. One that failed or found too little says nothing when the other one did find something.
  const searches = lastAssistant && !isLoading ? getMessageRagResults(lastAssistant) : [];
  const outage = searchOutage(searches);
  const insufficient = searches.every((search) => search.answerability?.state === "INSUFFICIENT_EVIDENCE")
    ? searches.at(-1)?.answerability
    : undefined;
  const showPassages = exhibits.length === 0 && displayChunks.length > 0;
  const hasRecord = !!(timings || evaluation || evalPending || liveToolResult?.retrieval || displayChunks.length || messages.length);

  return (
    <div className="flex h-full flex-col">
      <header className="shrink-0 pb-3 pl-[42px] pr-5 pt-4 lg:pl-4 lg:pt-6">
        <h2 className="font-semibold">Exhibits</h2>
        <p role="status" aria-live="polite" className="min-h-5 text-desk-quiet">
          {activity
            ? `${activity}…`
            : cited.length
              ? `${cited.length} cited in the latest answer`
              : showPassages
                ? `${displayChunks.length} ${displayChunks.length === 1 ? "passage" : "passages"} retrieved`
                : ""}
        </p>
      </header>

      <div className="min-h-0 flex-1 space-y-6 overflow-y-auto overflow-x-hidden pb-6 pl-4 pr-4 lg:pr-5">
        {outage && (
          <p role="alert" className="font-medium text-red">{outage.message ?? "Search unavailable"}</p>
        )}

        {insufficient && (
          <div role="note">
            <p className="font-semibold">Your sources may not answer this</p>
            <p className="mt-0.5 text-desk-quiet">{WHY_INSUFFICIENT[insufficient.reason]}</p>
          </div>
        )}

        {exhibits.length > 0 && (
          <EvidenceViewer>
            {cited.length > 0 && <ExhibitList label="Exhibits cited in the latest answer" items={cited} answer={isLoading ? "" : answer} />}
            {notCited.length > 0 && !isLoading && (
              <Fold title="Read but not cited" note={notCited.length === 1 ? "1 passage" : `${notCited.length} passages`}>
                <PassageIndex label="Passages that were read but not cited" passages={notCited} />
              </Fold>
            )}
          </EvidenceViewer>
        )}

        {showPassages && (
          <section aria-labelledby="passages-heading">
            <h3 id="passages-heading" className="mb-2 text-desk-quiet">
              Passages retrieved for the latest question
            </h3>
            <ol className="space-y-3">
              {displayChunks.map((chunk) => (
                <li key={`${chunk.fileId}-${chunk.documentId}-${chunk.rank}`} data-flag={flagOf(chunk.fileId)} className="sheet relative overflow-hidden py-3 pl-6 pr-4">
                  <span className="source-flag" aria-hidden="true" />
                  <div className="flex items-baseline justify-between gap-3 text-xs">
                    <a href={`/files/${chunk.fileId}`} className="min-w-0 truncate py-1 font-semibold hover:underline">
                      {chunk.fileName}
                    </a>
                    <span className="shrink-0 text-quiet tabular-nums">
                      #{chunk.rank}
                      {"stageRanks" in chunk && chunk.stageRanks ? "" : ` (${formatSimilarity(chunk.similarity)})`}
                    </span>
                  </div>
                  {/* The Python engine knows the section of a passage, the legacy one its number in the file. */}
                  <p className="text-xs text-quiet">{"section" in chunk ? chunk.section : `Passage ${chunk.chunkIndex + 1}`}</p>
                  <p className="mt-1.5 line-clamp-4 font-serif leading-[1.5]">{chunk.contentPreview}</p>
                </li>
              ))}
            </ol>
          </section>
        )}

        {!lastToolInvocation && !persistedTrace && !isLoading && (
          <p className="text-pretty text-desk-quiet max-lg:pl-[26px]">
            The passages that an answer cites are laid out here, each with the number it has in the text. Open one to read it on its page.
          </p>
        )}

        {hasRecord && (
          <Fold title="Retrieval record" note={timings?.totalMs != null ? formatMs(timings.totalMs) : undefined}>
            <div className="space-y-5 pb-4 pt-1">
              <Facts>
                <Fact label="Messages" value={String(totalMessages)} />
                <Fact label="Searches" value={String(toolInvocations)} />
              </Facts>

              {liveToolResult?.retrieval && (
                <RetrievalDetails
                  retrieval={liveToolResult.retrieval}
                  chunks={liveToolResult.chunks}
                  answerability={liveToolResult.answerability}
                  evidenceLabels={liveToolResult.evidence?.items.map((i) => i.label)}
                />
              )}

              {!!timings && (
                <section>
                  <h3 className="mb-1 font-semibold">Latency</h3>
                  <Facts>
                    <Fact label="Embed" value={formatMs(timings.embeddingMs)} />
                    <Fact label="Retrieve" value={formatMs(timings.retrievalMs)} />
                    <Fact label="Generate" value={timings.generationMs === null ? "…" : formatMs(timings.generationMs)} />
                    <Fact label="Total" value={timings.totalMs === null ? "…" : formatMs(timings.totalMs)} />
                  </Facts>
                </section>
              )}

              {(evaluation || evalPending) && (
                <section>
                  <h3 className="mb-1 font-semibold">Judge</h3>
                  {evalPending ? (
                    <p className="text-desk-quiet">Evaluation pending</p>
                  ) : evaluation?.status === "completed" ? (
                    <>
                      <Facts>
                        <Fact label="Verdict" value={evaluation.verdict ?? "unknown"} />
                        <Fact label="Grounded" value={formatScore(evaluation.groundednessScore)} />
                        <Fact label="Relevant" value={formatScore(evaluation.answerRelevanceScore)} />
                        <Fact label="Citations" value={formatScore(evaluation.citationSupportScore)} />
                        <Fact label="Overall" value={formatScore(evaluation.overallScore)} />
                      </Facts>
                      {evaluation.rationale ? <p className="mt-2 text-desk-quiet">{evaluation.rationale}</p> : null}
                    </>
                  ) : (
                    <>
                      <p>{evaluation?.status ?? "Unavailable"}</p>
                      <p className="text-desk-quiet">{evaluation?.error ?? "No judge result is available for this trace."}</p>
                    </>
                  )}
                </section>
              )}

              {!showPassages && !liveToolResult?.retrieval && displayChunks.length > 0 && (
                <section>
                  <h3 className="mb-1 font-semibold">Retrieved passages</h3>
                  <ol className="space-y-1">
                    {displayChunks.map((chunk) => (
                      <li key={`${chunk.fileId}-${chunk.documentId}-${chunk.rank}`} className="flex items-baseline gap-2">
                        <span className="text-desk-quiet tabular-nums">#{chunk.rank}</span>
                        <span className="min-w-0 flex-1 truncate">{chunk.fileName}</span>
                        <span className="text-desk-quiet tabular-nums">p{chunk.chunkIndex + 1}</span>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>
          </Fold>
        )}
      </div>
    </div>
  );
}

/** Closed until someone wants it: a title, and what is inside in a few words. */
function Fold({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <details className="max-lg:pl-[26px]">
      <summary className="flex min-h-10 list-none items-center justify-between gap-3 font-semibold text-pen hover:underline [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        {note && <span className="font-normal text-desk-quiet">{note}</span>}
      </summary>
      {children}
    </details>
  );
}

/** What is happening right now, read from the answer as it arrives. Null when nothing is. */
function currentActivity(messages: UIMessage[], status: string): string | null {
  if (status !== "submitted" && status !== "streaming") return null;
  const last = messages.at(-1);
  const search = last?.role === "assistant" ? getLastKnowledgeBaseInvocation([last]) : undefined;
  if (!search) return "Reading the question";
  return search.result === undefined && search.state !== "output-error" ? "Searching your sources" : "Writing the answer";
}

/** The passages behind the answer, each on its own slip with the flag of its document. */
function ExhibitList({ label, items, answer }: { label: string; items: CitationEvidence[]; answer: string }) {
  const flagOf = useFlag();
  const claims = useMemo(() => splitClaims(answer), [answer]);
  return (
    <ol aria-label={label} className="space-y-3">
      {items.map((item) => (
        <li
          key={item.label}
          data-flag={flagOf(item.sourceId)}
          data-passage={item.itemId}
          data-source={item.sourceId}
          className="sheet relative ml-[26px] cursor-pointer px-4 pb-3.5 pt-2.5"
          // The whole slip opens the passage. Its flag is the button for the keyboard; selecting text on the slip opens nothing.
          onClick={(event) => {
            if (!(event.target as Element).closest("button") && !window.getSelection()?.toString()) event.currentTarget.querySelector("button")?.click();
          }}
        >
          <CitationLink itemId={item.itemId} label={item.label} sourceName={item.sourceName} page={item.page} pageEnd={item.pageEnd} className="flag flag-left top-2.5" />
          <p className="truncate text-xs font-semibold leading-5" title={item.sourceName}>
            {item.sourceName}
          </p>
          <p className="truncate text-xs text-quiet">{placeOf(item)}</p>
          <ExhibitQuote itemId={item.itemId} claims={claims.filter((claim) => claim.labels.includes(item.label)).map((claim) => claim.text)} />
        </li>
      ))}
    </ol>
  );
}

function placeOf({ sourceName, page, pageEnd, headingPath }: CitationEvidence) {
  return [pageLabel(page, hasPages(sourceName), pageEnd), headingPath?.at(-1)].filter(Boolean).join(", ");
}

/** The parts of the passage that the sentences rest on, joined where they overlap. */
function decidingParts(evidence: EvidenceAvailable, claims: string[]): TextRange[] {
  const parts = claims.flatMap((claim) => planOpen(evidence, claim).supporting).sort((a, b) => a.start - b.start);
  const joined: TextRange[] = [];
  for (const { start, end } of parts) {
    const last = joined.at(-1);
    if (last && start <= last.end) last.end = Math.max(last.end, end);
    else joined.push({ start, end });
  }
  return joined;
}

const BEFORE = 90;

/**
 * The cited passage itself, read from the same access-checked endpoint the viewer uses. Shown only when it
 * loads; never guessed from retrieval previews. A long passage begins shortly before the words that decide.
 */
function ExhibitQuote({ itemId, claims }: { itemId: string; claims: string[] }) {
  const [evidence, setEvidence] = useState<EvidenceAvailable | null | undefined>(undefined);
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/evidence/${itemId}`, { cache: "no-store", signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) return setEvidence(null);
        const data = (await res.json()) as EvidenceOpen;
        setEvidence(!data.sourceDeleted && typeof data.quote === "string" && data.quote.trim() ? data : null);
      })
      .catch((e) => {
        if (e?.name !== "AbortError") setEvidence(null);
      });
    return () => ctl.abort();
  }, [itemId]);

  if (evidence === null) return null;
  if (evidence === undefined) return <div className="mt-2 h-16" aria-hidden="true" />;
  const parts = decidingParts({ ...evidence, spans: evidence.spans ?? [] }, claims);
  const cut = parts.length > 0 && parts[0].start > BEFORE ? evidence.quote.indexOf(" ", parts[0].start - BEFORE) + 1 : 0;
  return (
    <blockquote className="mt-1.5 line-clamp-6 whitespace-pre-line font-serif leading-[1.5] text-quiet [overflow-wrap:anywhere]">
      {cut > 0 && "… "}
      {parts.length > 0 ? (
        <Marked text={evidence.quote.slice(cut)} parts={parts.map(({ start, end }) => ({ start: start - cut, end: end - cut }))} />
      ) : (
        evidence.quote
      )}
    </blockquote>
  );
}

// stage_ms keys as emitted by the Python pipeline (search.py, pipeline.py, retrieve_routes.py).
// Lexical has no standalone timer: it is timed together with the query embedding wait.
const STAGES: Array<{ key: string; label: string; msKeys: string[]; countKey?: string }> = [
  { key: "dense", label: "Dense", msKeys: ["dense"], countKey: "dense" },
  { key: "lexical", label: "Lexical", msKeys: ["lexical_plus_embed_wait"], countKey: "lexical" },
  { key: "fused", label: "Fused", msKeys: ["fusion"], countKey: "fused" },
  { key: "reranked", label: "Reranked", msKeys: ["rerank"], countKey: "reranked" },
  { key: "selected", label: "Selected", msKeys: ["pack"], countKey: "returned" },
];

function stageMs(stageMsMap: Record<string, number>, keys: string[]) {
  for (const k of keys) if (typeof stageMsMap[k] === "number") return stageMsMap[k];
  return null;
}

function rankCell(value: number | null | undefined) {
  return value === null || value === undefined ? "-" : String(value);
}

/** Stage timeline + per-stage candidate ranks for the Python engine (T16, INV-16). */
export function RetrievalDetails({
  retrieval,
  chunks,
  answerability,
  evidenceLabels,
}: {
  retrieval: RagRetrievalMeta;
  chunks: RagToolChunk[];
  answerability?: RagAnswerability;
  evidenceLabels?: string[];
}) {
  const degraded = retrieval.degraded.length > 0;
  return (
    <section data-testid="retrieval-details" className="space-y-3">
      <div>
        <h3 className="mb-1 font-semibold">Retrieval</h3>
        <p className="text-desk-quiet [overflow-wrap:anywhere]">
          {retrieval.profile}
          {retrieval.configHash ? (
            <span className="ml-3" title={retrieval.configHash}>
              cfg {retrieval.configHash.slice(0, 8)}
            </span>
          ) : null}
        </p>
        {degraded ? (
          <p data-testid="degraded-badge" className="font-medium text-red">
            Degraded: {retrieval.degraded.join(", ")}
          </p>
        ) : null}
      </div>
      {answerability ? (
        <div data-testid="answerability">
          <p className="flex flex-wrap gap-x-3 font-medium">
            <span>Gate</span>
            <span data-testid="gate-state" className={answerability.state === "ANSWERABLE" ? undefined : "text-red"}>
              {answerability.state}
            </span>
            {!answerability.tauCalibrated ? <span data-testid="gate-uncalibrated" className="font-normal text-desk-quiet">gate uncalibrated</span> : null}
            {answerability.gateDegraded ? <span data-testid="gate-degraded" className="text-red">no rerank score</span> : null}
          </p>
          <p className="text-desk-quiet">
            {answerability.reason}, top score {answerability.topRerankScore === null ? "-" : answerability.topRerankScore.toFixed(3)}, τ {answerability.tau}
          </p>
          {evidenceLabels && evidenceLabels.length > 0 ? <p className="text-desk-quiet">{evidenceLabels.join(" ")}</p> : null}
        </div>
      ) : null}
      <ol aria-label="Stage timeline">
        {STAGES.map((stage) => {
          const ms = stageMs(retrieval.stageMs, stage.msKeys);
          const count = stage.countKey ? retrieval.counts[stage.countKey] : undefined;
          return (
            <li key={stage.key} data-testid={`stage-${stage.key}`} className="flex items-baseline justify-between py-0.5">
              <span className="text-desk-quiet">{stage.label}</span>
              <span className="tabular-nums">
                {count !== undefined ? `${count} / ` : ""}
                {ms === null ? "-" : formatMs(ms)}
              </span>
            </li>
          );
        })}
      </ol>
      {chunks.length > 0 && (
        <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Candidates, scrollable">
          <table className="w-full border-collapse text-xs tabular-nums [&_:is(td,th)]:px-1.5 [&_:is(td,th)]:py-1 [&_:is(td,th)]:text-left [&_:is(td,th)]:align-top [&_:is(td,th):first-child]:pl-0" aria-label="Candidates">
            <thead className="text-desk-quiet [&_th]:font-medium">
              <tr>
                <th>#</th>
                <th>Source / section</th>
                <th>Dense</th>
                <th>Lex</th>
                <th>Fused</th>
                <th>Rerank</th>
                <th>Sel</th>
              </tr>
            </thead>
            <tbody>
              {chunks.map((chunk) => (
                <tr key={`${chunk.fileId}-${chunk.rank}`}>
                  <td>{chunk.rank}</td>
                  <td>
                    <div className="max-w-[120px] truncate">{chunk.fileName}</div>
                    <div className="max-w-[120px] truncate text-desk-quiet">{chunk.section ?? "-"}</div>
                  </td>
                  <td>{rankCell(chunk.stageRanks?.dense)}</td>
                  <td>{rankCell(chunk.stageRanks?.lexical)}</td>
                  <td>{rankCell(chunk.stageRanks?.fused)}</td>
                  <td>{rankCell(chunk.stageRanks?.reranked)}</td>
                  <td>{chunk.selected ? "yes" : "-"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function formatMs(value: number) {
  if (value >= 1000) return `${(value / 1000).toFixed(1)}s`;
  return `${value}ms`;
}

function formatSimilarity(value: number) {
  return `${Math.round(value * 100)}%`;
}

function formatScore(value: number | null) {
  if (value === null || !Number.isFinite(value)) return "...";
  return `${Math.round(value * 100)}%`;
}

/** Label left, value right: numbers under each other can be compared. */
const Facts = ({ children }: { children: ReactNode }) => <dl>{children}</dl>;

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-0.5">
      <dt className="text-desk-quiet">{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}
