"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { parseRetrievalTraceDetails, type RetrievalTraceDetails } from "@/lib/evidence/diagnostics";
import type { RagToolResult } from "@/lib/rag-types";

const STAGE_NAMES: Record<string, string> = {
  embed: "Embedding", lexical_plus_embed_wait: "Lexical + embedding wait", dense: "Dense search",
  hydrate: "Hydrate", fusion: "Fusion", rerank: "Rerank", pack: "Pack", parents_prefetch: "Parent prefetch",
  trace_persist: "Trace persistence", request_total: "Request total", total: "Search total",
};
const number = (value: number | null | undefined) => typeof value === "number" && Number.isFinite(value) ? String(value) : "unavailable";

export function AnswerRetrievalDiagnostics({ results }: { results: RagToolResult[] }) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary className="inline-flex min-h-11 list-none items-center font-semibold text-pen hover:underline hover:underline-offset-4 [&::-webkit-details-marker]:hidden">Search diagnostics</summary>
      {open &&
        (results.length ? (
          <div className="mb-5 mt-1 space-y-8 text-print">
            {results.map((result, i) => (
              <SearchResult key={`${result.traceId ?? "search"}-${i}`} result={result} index={i} />
            ))}
          </div>
        ) : (
          <p className="mb-3">No search diagnostics are available for this answer.</p>
        ))}
    </details>
  );
}

const Unknown = ({ children }: { children: ReactNode }) => <p className="text-quiet">{children}</p>;

/** Numbers under one another: what was measured on the left, the figure on the right. Read out it is "Dense search: 12". */
function Figures({ title, rows }: { title: string; rows: [string, number][] }) {
  return (
    <div>
      <p className="font-medium">{title}</p>
      <ul className="mt-1 max-w-72">
        {rows.map(([name, value]) => (
          <li key={name} className="flex justify-between gap-6 tabular-nums">
            <span>
              {name}
              <span className="sr-only">: </span>
            </span>
            <span>{value}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

const ranks = (dense?: number | null, lexical?: number | null, fused?: number | null, reranked?: number | null) =>
  `dense ${number(dense)}, lexical ${number(lexical)}, fused ${number(fused)}, reranked ${number(reranked)}`;

function SearchResult({ result, index }: { result: RagToolResult; index: number }) {
  const { retrieval, answerability: gate } = result;
  const stages = Object.entries(retrieval?.stageMs ?? {}).filter(([, value]) => Number.isFinite(value));
  const counts = Object.entries(retrieval?.counts ?? {}).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1]));
  return (
    <section className="min-w-0 space-y-3 [overflow-wrap:anywhere]" aria-label={`Search ${index + 1}`}>
      <div>
        <p className="font-serif text-base">
          <span className="sr-only">Search query: </span>
          {result.query || "Unavailable"}
        </p>
        <p>
          Status: {result.status}
          {result.message ? `. ${result.message}` : ""}
        </p>
        {retrieval && (
          <p>
            Profile: {retrieval.profile}
            {retrieval.configHash ? `, configuration ${retrieval.configHash}` : ""}
            {retrieval.degraded.length ? `, degraded: ${retrieval.degraded.join(", ")}` : ""}
          </p>
        )}
        {retrieval?.snapshotAt && (
          <p>
            Snapshot statement started at <time dateTime={retrieval.snapshotAt}>{retrieval.snapshotAt}</time>
          </p>
        )}
        {gate ? (
          <p>
            Answerability: {gate.state}, {gate.reason}
            {gate.state !== "RETRIEVAL_FAILED" &&
              `. Top rerank score ${number(gate.topRerankScore)}, cutoff ${number(gate.tau)}${gate.tauCalibrated ? "" : " (uncalibrated)"}${gate.gateDegraded ? ", rerank score unavailable" : ""}`}
          </p>
        ) : (
          <Unknown>Answerability unavailable.</Unknown>
        )}
        {result.engine !== "python" && !retrieval && (
          <p>
            Search limit: {number(result.topK)}, similarity threshold: {number(result.threshold)}. Embedding {number(result.timings.embeddingMs)} ms, retrieval{" "}
            {number(result.timings.retrievalMs)} ms, total {number(result.timings.totalMs)} ms
          </p>
        )}
      </div>
      <div className="flex flex-wrap gap-x-14 gap-y-3 *:min-w-56">
        {stages.length ? <Figures title="Recorded stage timings (ms)" rows={stages.map(([key, value]) => [STAGE_NAMES[key] ?? key, value])} /> : <Unknown>Stage timings unavailable.</Unknown>}
        {counts.length > 0 && <Figures title="Recorded counts" rows={counts} />}
      </div>
      {result.chunks.length > 0 && retrieval && (
        <div>
          <p className="font-medium">Candidate stage ranks (positions, not confidence; unavailable means not recorded):</p>
          <ul className="mt-1 space-y-1">
            {result.chunks.map((chunk, i) => (
              <li key={i}>
                Candidate {chunk.rank}: {ranks(chunk.stageRanks?.dense, chunk.stageRanks?.lexical, chunk.stageRanks?.fused, chunk.stageRanks?.reranked)};{" "}
                {chunk.selected === true ? "selected" : chunk.selected === false ? "not selected" : "selection unavailable"}
              </li>
            ))}
          </ul>
        </div>
      )}
      {result.traceId && retrieval?.engine === "python" ? <TraceDetails key={result.traceId} traceId={result.traceId} /> : <Unknown>Stored trace details unavailable.</Unknown>}
    </section>
  );
}

type Load = { state: "idle" | "loading" | "error" | "notFound" } | { state: "ready"; data: RetrievalTraceDetails };
function TraceDetails({ traceId }: { traceId: string }) {
  const [load, setLoad] = useState<Load>({ state: "idle" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!attempt) return;
    const controller = new AbortController();
    setLoad({ state: "loading" });
    fetch(`/api/retrieval-traces/${encodeURIComponent(traceId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (controller.signal.aborted) return;
        if (response.status === 404) return setLoad({ state: "notFound" });
        if (!response.ok) return setLoad({ state: "error" });
        const data = parseRetrievalTraceDetails(await response.json());
        if (!controller.signal.aborted) setLoad(data?.trace.id === traceId ? { state: "ready", data } : { state: "error" });
      }).catch(() => { if (!controller.signal.aborted) setLoad({ state: "error" }); });
    return () => controller.abort();
  }, [traceId, attempt]);
  const cost = load.state === "ready" ? load.data.trace.cost : undefined;
  return (
    <div>
      {(load.state === "error" || load.state === "notFound") && (
        <p role="alert" className="text-red">
          {load.state === "error" ? "Stored trace could not be loaded." : "Stored trace not found or unavailable."}
        </p>
      )}
      {(load.state === "idle" || load.state === "error" || load.state === "notFound") && (
        <Button variant="secondary" size="sm" className="my-1.5" onClick={() => setAttempt((n) => n + 1)}>
          {load.state === "idle" ? "Load stored trace details" : "Retry stored trace"}
        </Button>
      )}
      {load.state === "loading" && <p role="status" className="caret">Loading stored trace</p>}
      {load.state === "ready" && (
        <div className="space-y-2">
          <p>
            {cost
              ? `Retrieval cost: ${cost.usd === null ? "unavailable" : `$${cost.usd}`}${cost.estimated ? " (estimated)" : ""}${cost.prices_as_of ? `, prices as of ${cost.prices_as_of}` : ""}`
              : "Retrieval cost unavailable."}
          </p>
          {cost && (
            <p>
              Embedding tokens: {number(cost.embed_tokens)}, rerank tokens: {number(cost.rerank_tokens)}
              {cost.estimated ? " (estimated)" : ""}
            </p>
          )}
          <Unknown>Dense similarity, lexical relevance and reranker scores use different scales; they are not claim-verification scores.</Unknown>
          {load.data.candidates.map((candidate, i) => (
            <div key={i}>
              <p>
                <span className="font-medium">{candidate.source_unavailable ? "Source unavailable" : (candidate.source_name ?? "Source unavailable")}</span>
                {candidate.source_unavailable ? "" : candidate.version_number != null ? `, version ${candidate.version_number}` : candidate.source_version_id ? `, version ID ${candidate.source_version_id}` : ""}:{" "}
                {ranks(candidate.dense_rank, candidate.lexical_rank, candidate.fusion_rank, candidate.rerank_rank)}; {candidate.selected ? "selected" : "not selected"}
              </p>
              <p>
                Recorded scores: dense {number(candidate.dense_score)}, lexical {number(candidate.lexical_score)}, reranker {number(candidate.rerank_score)}
              </p>
            </div>
          ))}
          {load.data.candidates_truncated && <p>Additional candidates omitted.</p>}
        </div>
      )}
    </div>
  );
}
