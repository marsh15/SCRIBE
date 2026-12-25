"use client";

import type { UIMessage } from "@ai-sdk/react";
import { ScrollArea } from "@/components/ui/scroll-area";
import { AlertTriangle, Check, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { CitationLink, EvidenceViewer } from "@/components/evidence-viewer";
import { useState, useEffect } from "react";
import {
  countKnowledgeBaseInvocations,
  getLastKnowledgeBaseInvocation,
} from "@/lib/chat-tools";
import { EMBEDDING_MODEL_LABEL } from "@/lib/embedding-config";
import {
  extractRagToolResult,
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

export function RAGInspector({ messages, status, chatId }: RAGInspectorProps) {
  const isPendingStart = status === "submitted";
  const isStreaming = status === "streaming";
  const isLoading = isPendingStart || isStreaming;

  const lastToolInvocation = getLastKnowledgeBaseInvocation(messages);
  const liveToolResult = extractRagToolResult(lastToolInvocation?.result);

  const currentToolInvocation = isPendingStart ? undefined : lastToolInvocation;

  const isSearching = !!currentToolInvocation && !("result" in currentToolInvocation) && isLoading;
  const isActive = isLoading || isSearching;

  const [activeStep, setActiveStep] = useState(0);
  const [persistedTrace, setPersistedTrace] = useState<PersistedTrace | null>(null);

  useEffect(() => {
    if (isPendingStart || isSearching) {
      setActiveStep(1);
      const t1 = setTimeout(() => setActiveStep(2), 400);
      const t2 = setTimeout(() => setActiveStep(3), 900);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    } else if (isStreaming) {
      setActiveStep(4);
      const t3 = setTimeout(() => setActiveStep(5), 400);
      return () => clearTimeout(t3);
    } else {
      setActiveStep(0);
    }
  }, [isPendingStart, isSearching, isStreaming]);

  useEffect(() => {
    if (!chatId) {
      setPersistedTrace(null);
      return;
    }

    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;

    const fetchTrace = async (attempt = 0) => {
      try {
        const response = await fetch(`/api/rag/latest?chatId=${encodeURIComponent(chatId)}`, {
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
        console.error("[RAGInspector] Failed to load trace:", error);
      }
    };

    if (!isLoading || liveToolResult?.traceId) {
      void fetchTrace();
    }

    return () => {
      cancelled = true;
      if (retry) clearTimeout(retry);
    };
  }, [chatId, isLoading, liveToolResult?.traceId, messages.length]);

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
  const evalPending =
    !isLoading &&
    !!(trace || liveToolResult?.traceId) &&
    !evaluation;

  const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
  const exhibits = collectExhibits(lastAssistant?.parts);
  const answerability = liveToolResult?.answerability;
  const stepLabel = PIPELINE_STEPS[Math.max(0, activeStep - 1)]?.label;
  const showPassages = exhibits.length === 0 && displayChunks.length > 0;
  const hasRecord = !!(timings || evaluation || evalPending || liveToolResult?.retrieval || displayChunks.length || messages.length);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-paper">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5">
        <h2 className="text-sm font-semibold">Exhibits</h2>
        <p role="status" aria-live="polite" className="truncate text-xs text-muted-foreground">
          {isActive
            ? `Searching… ${stepLabel ? `· ${stepLabel}` : ""}`
            : exhibits.length
              ? `${exhibits.length} cited in the latest answer`
              : showPassages
                ? `${displayChunks.length} passages retrieved`
                : ""}
        </p>
      </header>
      {isActive && <div className="scan-bar shrink-0" aria-hidden="true" />}

      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block">
        <div className="space-y-6 px-5 py-5">
          {liveToolResult?.status === "unavailable" && (
            <div role="alert" className="flex items-start gap-2 rounded-md border border-bad/40 bg-bad/10 p-3 text-[13px] leading-5 text-foreground">
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-bad" aria-hidden="true" />
              <span>{liveToolResult.message ?? "Search unavailable"}</span>
            </div>
          )}

          {answerability && answerability.state !== "ANSWERABLE" && !isActive && (
            <div role="note" className="rounded-md border border-warn/40 bg-warn/10 p-3 text-[13px] leading-5">
              <p className="font-semibold">
                {answerability.state === "RETRIEVAL_FAILED" ? "The search did not complete" : "Your sources may not answer this"}
              </p>
              <p className="mt-1 text-muted-foreground">{answerability.reason}</p>
            </div>
          )}

          {isActive && exhibits.length === 0 && (
            <p className="text-[13px] leading-5 text-muted-foreground">
              Exhibits appear here as soon as the answer cites them.
            </p>
          )}

          {exhibits.length > 0 && (
            <EvidenceViewer>
              <ol aria-label="Exhibits cited in the latest answer" className="space-y-2">
                {exhibits.map((item, i) => (
                  <li
                    key={item.label}
                    className="animate-file-in rounded-md border border-border bg-background p-3 transition-colors duration-150 hover:border-rule"
                    style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}
                  >
                    <div className="flex items-start gap-2.5">
                      <CitationLink itemId={item.id} label={item.label} sourceName={item.sourceName} page={item.pageStart} className="exhibit-tag ml-0 mt-0.5 shrink-0" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-medium leading-5" title={item.sourceName}>
                          {item.sourceName}
                        </p>
                        <p className="mt-0.5 font-mono text-[11px] leading-4 text-muted-foreground">
                          {locatorFor(item)}
                        </p>
                      </div>
                    </div>
                    <ExhibitQuote itemId={item.id} />
                    {item.headingPath.length > 0 && (
                      <p className="mt-2 border-t border-border pt-2 text-xs leading-5 text-muted-foreground">
                        {item.headingPath.join(" › ")}
                      </p>
                    )}
                  </li>
                ))}
              </ol>
            </EvidenceViewer>
          )}

          {showPassages && (
            <section aria-labelledby="passages-heading">
              <h3 id="passages-heading" className="mb-2 text-xs font-semibold text-muted-foreground">
                Passages retrieved for the latest question
              </h3>
              <ol className="space-y-2">
                {displayChunks.map((chunk, i) => (
                  <li
                    key={`${chunk.fileId}-${chunk.documentId}-${chunk.rank}`}
                    className="animate-file-in rounded-md border border-border bg-background p-3"
                    style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <a
                        href={`/files/${chunk.fileId}`}
                        className="inline-flex min-h-8 min-w-0 items-center gap-1.5 text-[13px] font-medium hover:underline"
                      >
                        <span className="truncate">{chunk.fileName}</span>
                        <ExternalLink className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                      </a>
                      <span className="shrink-0 font-mono text-[11px] text-muted-foreground">
                        #{chunk.rank}
                        {"stageRanks" in chunk && chunk.stageRanks ? "" : ` · ${formatSimilarity(chunk.similarity)}`}
                      </span>
                    </div>
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground">Passage {chunk.chunkIndex + 1}</p>
                    <p className="mt-2 line-clamp-4 text-[13px] leading-5 text-foreground/80">{chunk.contentPreview}</p>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {!lastToolInvocation && !persistedTrace && !isLoading && <ExhibitsEmptyState />}

          {hasRecord && (
            <details className="group/rec border-t border-border pt-1" open={false}>
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-1.5">
                  <ChevronRight className="size-3.5 transition-transform duration-200 group-open/rec:rotate-90" aria-hidden="true" />
                  Retrieval record
                </span>
                {timings?.totalMs != null && <span className="font-mono font-normal">{formatMs(timings.totalMs)}</span>}
              </summary>

              <div className="space-y-6 pb-4 pt-2">
                <section>
                  <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Pipeline</h3>
                  <ol className="pl-0.5">
                    {PIPELINE_STEPS.map((step, i) => (
                      <Step
                        key={step.label}
                        label={step.label === "Embed" ? `Embed (${EMBEDDING_MODEL_LABEL})` : step.label}
                        step={i + 1}
                        active={activeStep === i + 1}
                        done={activeStep > i + 1 || (!isLoading && messages.length > 0)}
                        isLast={i === PIPELINE_STEPS.length - 1}
                      />
                    ))}
                  </ol>
                </section>

                <section>
                  <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Session</h3>
                  <dl className="grid grid-cols-2 gap-2">
                    <Metric label="Messages" value={String(totalMessages)} />
                    <Metric label="Searches" value={String(Math.max(toolInvocations, messages.filter((m) => m.role === "user").length))} />
                  </dl>
                </section>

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
                    <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Latency</h3>
                    <dl className="grid grid-cols-2 gap-2">
                      <Metric label="Embed" value={formatMs(timings.embeddingMs)} />
                      <Metric label="Retrieve" value={formatMs(timings.retrievalMs)} />
                      <Metric label="Generate" value={timings.generationMs === null ? "…" : formatMs(timings.generationMs)} />
                      <Metric label="Total" value={timings.totalMs === null ? "…" : formatMs(timings.totalMs)} />
                    </dl>
                  </section>
                )}

                {(evaluation || evalPending) && (
                  <section>
                    <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Judge</h3>
                    <div className="space-y-3 rounded-md border border-border bg-background p-3">
                      {evalPending ? (
                        <p className="flex items-center gap-2 text-xs text-muted-foreground">
                          <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                          Evaluation pending
                        </p>
                      ) : evaluation?.status === "completed" ? (
                        <>
                          <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="text-muted-foreground">Verdict</span>
                            <span className="stamp text-ok">{evaluation.verdict ?? "unknown"}</span>
                          </div>
                          <dl className="grid grid-cols-2 gap-2">
                            <Metric label="Grounded" value={formatScore(evaluation.groundednessScore)} />
                            <Metric label="Relevant" value={formatScore(evaluation.answerRelevanceScore)} />
                            <Metric label="Citations" value={formatScore(evaluation.citationSupportScore)} />
                            <Metric label="Overall" value={formatScore(evaluation.overallScore)} />
                          </dl>
                          {evaluation.rationale ? (
                            <p className="text-xs leading-5 text-muted-foreground">{evaluation.rationale}</p>
                          ) : null}
                        </>
                      ) : (
                        <div className="space-y-1 text-xs">
                          <p className="font-medium">{evaluation?.status ?? "Unavailable"}</p>
                          <p className="leading-5 text-muted-foreground">
                            {evaluation?.error ?? "No judge result is available for this trace."}
                          </p>
                        </div>
                      )}
                    </div>
                  </section>
                )}

                {!showPassages && displayChunks.length > 0 && (
                  <section>
                    <h3 className="mb-2 text-xs font-semibold text-muted-foreground">Retrieved passages</h3>
                    <ol className="divide-y divide-border rounded-md border border-border bg-background">
                      {displayChunks.map((chunk) => (
                        <li key={`${chunk.fileId}-${chunk.documentId}-${chunk.rank}`} className="flex items-baseline gap-2 px-3 py-2 text-xs">
                          <span className="font-mono text-muted-foreground">#{chunk.rank}</span>
                          <span className="min-w-0 flex-1 truncate">{chunk.fileName}</span>
                          <span className="font-mono text-muted-foreground">p{chunk.chunkIndex + 1}</span>
                        </li>
                      ))}
                    </ol>
                  </section>
                )}
              </div>
            </details>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}

const PIPELINE_STEPS = [
  { label: "Read the question" },
  { label: "Embed" },
  { label: "Search sources" },
  { label: "Assemble evidence" },
  { label: "Write the answer" },
] as const;

type ExhibitItem = {
  id: string;
  label: string;
  sourceName: string;
  pageStart: number | null;
  pageEnd: number | null;
  headingPath: string[];
};

/** The cited evidence items carried by one answer's own search results, in label order. */
function collectExhibits(parts: readonly unknown[] | undefined): ExhibitItem[] {
  const seen = new Map<string, ExhibitItem>();
  for (const raw of parts ?? []) {
    const part = raw as { type?: string; output?: unknown; result?: unknown };
    if (typeof part?.type !== "string" || !(part.type.startsWith("tool-") || part.type === "tool-invocation")) continue;
    const result = extractRagToolResult(part.output ?? part.result);
    for (const item of result?.evidence?.items ?? []) {
      if (!seen.has(item.label)) {
        seen.set(item.label, {
          id: item.id,
          label: item.label,
          sourceName: item.sourceName,
          pageStart: item.pageStart,
          pageEnd: item.pageEnd,
          headingPath: item.headingPath ?? [],
        });
      }
    }
  }
  const labelNumber = (label: string) => Number(label.replace(/\D/g, "")) || 0;
  return [...seen.values()].sort((a, b) => labelNumber(a.label) - labelNumber(b.label));
}

function locatorFor(item: ExhibitItem) {
  if (item.pageStart == null) return "Page unavailable";
  if (item.pageEnd != null && item.pageEnd !== item.pageStart) return `pp. ${item.pageStart}–${item.pageEnd}`;
  return `p. ${item.pageStart}`;
}

/**
 * The cited passage itself, read from the same access-checked endpoint the viewer uses. Shown only when it
 * loads; never guessed from retrieval previews.
 */
function ExhibitQuote({ itemId }: { itemId: string }) {
  const [quote, setQuote] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/evidence/${itemId}`, { cache: "no-store", signal: ctl.signal })
      .then(async (res) => {
        if (!res.ok) return setQuote(null);
        const data = (await res.json()) as { sourceDeleted?: boolean; quote?: string };
        setQuote(!data.sourceDeleted && typeof data.quote === "string" && data.quote.trim() ? data.quote : null);
      })
      .catch((e) => {
        if (e?.name !== "AbortError") setQuote(null);
      });
    return () => ctl.abort();
  }, [itemId]);

  if (quote === null) return null;
  if (quote === undefined) {
    return (
      <div className="mt-2.5 space-y-1.5" aria-hidden="true">
        <div className="h-2 w-full rounded-sm bg-muted" />
        <div className="h-2 w-4/5 rounded-sm bg-muted" />
      </div>
    );
  }
  return (
    <blockquote className="mt-2.5 line-clamp-4 text-[13px] leading-5 text-foreground/85">
      &ldquo;{quote}&rdquo;
    </blockquote>
  );
}

/** Before the first question: what an exhibit is, drawn with the real anatomy. */
function ExhibitsEmptyState() {
  return (
    <div className="pt-2">
      <p className="text-[13px] leading-5 text-muted-foreground">
        Each answer lists its exhibits here: the passages it cites, in order. Open one to read it at its page.
      </p>
      <figure aria-hidden="true" className="mt-5 select-none">
        <div className="rounded-md border border-dashed border-rule p-3 opacity-80">
          <div className="flex items-start gap-2.5">
            <span className="exhibit-tag ml-0 mt-0.5 cursor-default">E1</span>
            <div className="flex-1 space-y-1.5 pt-1">
              <div className="h-2 w-3/4 rounded-sm bg-muted" />
              <div className="h-2 w-1/3 rounded-sm bg-muted" />
            </div>
          </div>
        </div>
        <figcaption className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 font-mono text-[10.5px] leading-4 text-muted-foreground">
          <span>tag</span><span>where it appears in the answer</span>
          <span>source</span><span>the file it came from</span>
          <span>locator</span><span>page or section of the passage</span>
        </figcaption>
      </figure>
    </div>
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
    <section data-testid="retrieval-details" className="space-y-3 text-xs">
      <h3 className="text-xs font-semibold text-muted-foreground">Retrieval</h3>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="stamp normal-case text-foreground">{retrieval.profile}</span>
        {retrieval.configHash ? (
          <span className="stamp normal-case text-muted-foreground" title={retrieval.configHash}>
            cfg {retrieval.configHash.slice(0, 8)}
          </span>
        ) : null}
        {degraded ? (
          <span
            data-testid="degraded-badge"
            className="stamp normal-case text-bad"
          >
            Degraded: {retrieval.degraded.join(", ")}
          </span>
        ) : null}
      </div>
      {answerability ? (
        <div
          data-testid="answerability"
          className="space-y-1.5 rounded-md border border-border bg-background p-3"
        >
          <div className="flex flex-wrap items-center gap-1.5 font-medium">
            <span>Gate</span>
            <span
              data-testid="gate-state"
              className={
                answerability.state === "ANSWERABLE"
                  ? "stamp text-ok"
                  : "stamp text-bad"
              }
            >
              {answerability.state}
            </span>
            {!answerability.tauCalibrated ? (
              <span data-testid="gate-uncalibrated" className="stamp normal-case text-muted-foreground">
                gate uncalibrated
              </span>
            ) : null}
            {answerability.gateDegraded ? (
              <span data-testid="gate-degraded" className="stamp normal-case text-bad">
                no rerank score
              </span>
            ) : null}
          </div>
          <div className="font-mono text-[11px] leading-4 text-muted-foreground">
            {answerability.reason} · top score{" "}
            {answerability.topRerankScore === null ? "-" : answerability.topRerankScore.toFixed(3)} · τ{" "}
            {answerability.tau}
            {evidenceLabels && evidenceLabels.length > 0 ? ` · ${evidenceLabels.join(" ")}` : ""}
          </div>
        </div>
      ) : null}
      <ol aria-label="Stage timeline" className="divide-y divide-border rounded-md border border-border bg-background">
        {STAGES.map((stage) => {
          const ms = stageMs(retrieval.stageMs, stage.msKeys);
          const count = stage.countKey ? retrieval.counts[stage.countKey] : undefined;
          return (
            <li
              key={stage.key}
              data-testid={`stage-${stage.key}`}
              className="flex items-center justify-between px-3 py-1.5"
            >
              <span>{stage.label}</span>
              <span className="font-mono text-muted-foreground tabular-nums">
                {count !== undefined ? `${count} / ` : ""}
                {ms === null ? "-" : formatMs(ms)}
              </span>
            </li>
          );
        })}
      </ol>
      {chunks.length > 0 && (
        <div className="overflow-x-auto rounded-md border border-border bg-background"><table className="w-full border-collapse font-mono text-[10.5px]" aria-label="Candidates">
          <thead>
            <tr className="text-left text-muted-foreground [&>th]:px-1.5 [&>th]:font-medium">
              <th className="py-1 pr-1">#</th>
              <th className="py-1 pr-1">Source / section</th>
              <th className="py-1 px-1">Dense</th>
              <th className="py-1 px-1">Lex</th>
              <th className="py-1 px-1">Fused</th>
              <th className="py-1 px-1">Rerank</th>
              <th className="py-1 pl-1">Sel</th>
            </tr>
          </thead>
          <tbody>
            {chunks.map((chunk) => (
              <tr key={`${chunk.fileId}-${chunk.rank}`} className="border-t border-border align-top [&>td]:px-1.5">
                <td className="py-1 pr-1 tabular-nums">{chunk.rank}</td>
                <td className="py-1 pr-1">
                  <div className="truncate max-w-[120px]">{chunk.fileName}</div>
                  <div className="truncate max-w-[120px] text-muted-foreground">{chunk.section ?? "-"}</div>
                </td>
                <td className="py-1 px-1 tabular-nums">{rankCell(chunk.stageRanks?.dense)}</td>
                <td className="py-1 px-1 tabular-nums">{rankCell(chunk.stageRanks?.lexical)}</td>
                <td className="py-1 px-1 tabular-nums">{rankCell(chunk.stageRanks?.fused)}</td>
                <td className="py-1 px-1 tabular-nums">{rankCell(chunk.stageRanks?.reranked)}</td>
                <td className="py-1 pl-1">{chunk.selected ? "yes" : "-"}</td>
              </tr>
            ))}
          </tbody>
        </table></div>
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

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md border border-border bg-background px-3 py-2">
      <dt className="text-[11px] leading-4 text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 font-mono text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Step({
  label,
  step,
  active,
  done,
  isLast,
}: {
  label: string;
  step: number;
  active?: boolean;
  done?: boolean;
  isLast?: boolean;
}) {
  return (
    <li className="relative flex items-center gap-2.5 py-1.5 text-xs" aria-current={active ? "step" : undefined}>
      {!isLast && <span className="absolute left-[7px] top-[22px] h-[calc(100%-10px)] w-px bg-border" aria-hidden="true" />}
      <span
        className={`relative z-10 grid size-4 shrink-0 place-items-center rounded-full border ${
          active ? "border-foreground" : done ? "border-foreground bg-foreground text-background" : "border-rule"
        }`}
        aria-hidden="true"
      >
        {active ? <Loader2 className="size-2.5 animate-spin" /> : done ? <Check className="size-2.5" strokeWidth={3} /> : null}
      </span>
      <span className={active ? "font-medium" : done ? "text-foreground/85" : "text-muted-foreground"}>
        <span className="sr-only">Step {step}: </span>
        {label}
      </span>
    </li>
  );
}
