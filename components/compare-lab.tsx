"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageTitle, TableSheet } from "@/components/workspace/side-page";
import {
  COMPARE_MAX_PROFILES,
  COMPARE_MIN_PROFILES,
  COMPARE_PROFILES,
  degradedLabel,
  describeMovement,
  formatCost,
  orderedStages,
  type AlignmentRow,
  type CompareProfileResult,
  type CompareResponse,
} from "@/lib/compare";
import { SIGNED_OUT } from "@/lib/signed-out";
import { cn } from "@/lib/utils";

const DEFAULT_SELECTION = ["dense-only", "hybrid-rrf", "hybrid-rrf-rerank"];
const label = (name: string) => COMPARE_PROFILES.find((p) => p.name === name)?.label ?? name;

type Failure = { message: string };

/** One run of the comparison. While `busy`, the previous result stays on screen until the new one arrives. */
type RunState =
  | { status: "idle" }
  | { status: "busy"; data: CompareResponse | null }
  | { status: "done"; data: CompareResponse }
  | { status: "failed"; failure: Failure };

async function readFailure(res: Response): Promise<Failure> {
  const j = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (res.status === 401) return { message: SIGNED_OUT };
  return { message: j?.error?.message ?? "The comparison could not be completed. Please retry." };
}

function Score({ name, rank, score, showScores }: { name: string; rank: number | null; score: number | null; showScores: boolean }) {
  if (rank === null) return null;
  return (
    <span className="whitespace-nowrap">
      {name} #{rank}
      {showScores && score !== null ? ` (${score.toFixed(4)})` : ""}
    </span>
  );
}

function Cell({
  row, profile, baseline, result, showScores, limit,
}: { row: AlignmentRow; profile: string; baseline: string; result: CompareProfileResult | undefined; showScores: boolean; limit: number }) {
  const rank = row.ranks[profile];
  const isBaseline = profile === baseline;
  const m = describeMovement(row.movement[profile], isBaseline);
  const detail = result?.results.find((r) => r.chunk_id === row.chunk_id);
  // Which way a passage moved is told in words. Weight only helps the eye to find what is better or new.
  const gained = !isBaseline && ["up", "new"].includes(row.movement[profile]?.direction ?? "");
  const movement = (
    <span className={cn("block", gained ? "font-semibold" : "text-quiet")}>
      {m.arrow ? <span aria-hidden="true">{m.arrow} </span> : null}
      {m.text}
    </span>
  );
  return (
    <td>
      {rank === null ? (
        <p className="text-quiet">
          Not in top {limit}
          {!isBaseline && m.text !== "not returned" ? movement : null}
        </p>
      ) : (
        <>
          <p>
            <span className="font-serif text-lg">Rank {rank}</span>
            {movement}
          </p>
          {detail ? (
            <p className="mt-1 flex flex-wrap gap-x-3 text-xs text-quiet">
              <Score name="dense" rank={detail.dense_rank} score={detail.dense_score} showScores={showScores} />
              <Score name="lexical" rank={detail.lexical_rank} score={detail.lexical_score} showScores={showScores} />
              <Score name="fused" rank={detail.fusion_rank} score={detail.fusion_score} showScores={showScores} />
              <Score name="rerank" rank={detail.rerank_rank} score={detail.rerank_score} showScores={showScores} />
              {detail.in_context ? <span>in context</span> : null}
            </p>
          ) : null}
        </>
      )}
    </td>
  );
}

function ProfileRecord({ p, isBaseline }: { p: CompareProfileResult; isBaseline: boolean }) {
  const total = p.stage_ms.total ?? p.stage_ms.request_total;
  const facts: [string, ReactNode][] = [
    ["Returned", p.results.length === 1 ? "1 result" : `${p.results.length} results`],
    ...(total !== undefined ? [["Retrieval total", `${total} ms`] satisfies [string, ReactNode]] : []),
    ...orderedStages(p.stage_ms).map(([stage, ms]): [string, ReactNode] => [stage.replace(/_/g, " "), `${ms} ms`]),
    ["Rerank", `${p.cost.rerank_documents} docs, ${p.cost.rerank_tokens} tokens`],
    [
      "Cost",
      <>
        {formatCost(p.cost)} <span className="text-quiet">({p.cost.note})</span>
      </>,
    ],
  ];
  return (
    <section aria-labelledby={`card-${p.profile}`}>
      <h3 id={`card-${p.profile}`} className="font-semibold">
        {label(p.profile)}
        {isBaseline ? <span className="font-normal text-quiet"> (baseline)</span> : null}
      </h3>
      <p className="text-xs text-quiet [overflow-wrap:anywhere]">
        {p.profile}, config {p.config_hash.slice(0, 10)}
      </p>
      {p.degraded.length > 0 ? (
        <ul className="mt-2 space-y-1" aria-label={`Degraded: ${label(p.profile)}`}>
          {p.degraded.map((d) => (
            <li key={d} role="status" className="flex items-start gap-1.5 font-semibold">
              <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
              <span>Degraded: {degradedLabel(d)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-0.5 tabular-nums">
        {facts.map(([name, value]) => (
          <div key={name} className="contents">
            <dt className="text-quiet">{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

export function CompareLab() {
  const queryId = useId();
  const baselineId = useId();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string[]>(DEFAULT_SELECTION);
  const [baseline, setBaseline] = useState<string>(DEFAULT_SELECTION[0]);
  const [showScores, setShowScores] = useState(false);
  const [run, setRun] = useState<RunState>({ status: "idle" });
  const busy = run.status === "busy";
  const failure = run.status === "failed" ? run.failure : null;
  const data = run.status === "busy" || run.status === "done" ? run.data : null;
  const requestRef = useRef(0);

  const ordered = COMPARE_PROFILES.map((p) => p.name).filter((n) => selected.includes(n));
  const baselineName = ordered.includes(baseline) ? baseline : ordered[0];
  const countOk = ordered.length >= COMPARE_MIN_PROFILES && ordered.length <= COMPARE_MAX_PROFILES;
  const canRun = query.trim().length > 0 && countOk && !busy;

  const toggle = (name: string) =>
    setSelected((cur) => (cur.includes(name) ? cur.filter((n) => n !== name) : [...cur, name]));

  async function runComparison(e: React.FormEvent) {
    e.preventDefault();
    if (!canRun) return;
    const mine = ++requestRef.current;
    setRun((current) => ({ status: "busy", data: current.status === "busy" || current.status === "done" ? current.data : null }));
    const profiles = [baselineName, ...ordered.filter((n) => n !== baselineName)];
    try {
      const res = await fetch("/api/compare", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ query: query.trim(), profiles, limit: 10 }),
      });
      if (mine !== requestRef.current) return;
      if (!res.ok) {
        const failed = await readFailure(res);
        if (mine === requestRef.current) setRun({ status: "failed", failure: failed });
      } else {
        const body = (await res.json()) as CompareResponse;
        if (mine === requestRef.current) setRun({ status: "done", data: body });
      }
    } catch {
      if (mine === requestRef.current) {
        setRun({
          status: "failed",
          failure: { message: "The comparison could not be completed. Check your connection and retry." },
        });
      }
    }
  }

  const byProfile = new Map((data?.profile_results ?? []).map((p) => [p.profile, p]));
  const columns = data?.profiles ?? [];

  return (
    <>
      <PageTitle
        intro={
          <>
            Run one query through two to five retrieval profiles at the same moment. All profiles read one database snapshot and share one query
            embedding, so differences come from the profile, not from timing.
          </>
        }
      >
        Retrieval lab
      </PageTitle>

      <form onSubmit={runComparison} className="mt-7 space-y-7" aria-describedby="compare-help">
        <div>
          <label htmlFor={queryId} className="mb-1.5 block font-semibold">
            Query
          </label>
          <input
            id={queryId}
            type="text"
            value={query}
            maxLength={2000}
            onChange={(e) => setQuery(e.target.value)}
            className="field w-full max-w-[56rem] font-serif text-[1.0625rem]"
            placeholder="Ask something your sources can answer"
            autoComplete="off"
          />
        </div>

        <fieldset>
          <legend className="font-semibold">
            Profiles (choose {COMPARE_MIN_PROFILES} to {COMPARE_MAX_PROFILES})
          </legend>
          <ul className="-ml-2 mt-1 grid gap-x-6 sm:grid-cols-2 xl:grid-cols-3">
            {COMPARE_PROFILES.map((p) => {
              const checked = selected.includes(p.name);
              const atMax = !checked && selected.length >= COMPARE_MAX_PROFILES;
              return (
                <li key={p.name}>
                  <label className={cn("flex min-h-11 cursor-pointer items-start gap-3 rounded-md p-2 hover:bg-press", atMax && "cursor-default opacity-60")}>
                    <input type="checkbox" className="mt-px" checked={checked} disabled={atMax} onChange={() => toggle(p.name)} />
                    <span>
                      <span className="block font-medium">{p.label}</span>
                      <span className="block text-xs text-desk-quiet">{p.summary}</span>
                    </span>
                  </label>
                </li>
              );
            })}
          </ul>
          <p id="compare-help" className="mt-2 text-desk-quiet" aria-live="polite">
            {ordered.length} selected.{" "}
            {countOk ? "" : `Select between ${COMPARE_MIN_PROFILES} and ${COMPARE_MAX_PROFILES} profiles to compare.`}
          </p>
        </fieldset>

        <div className="flex flex-wrap items-end gap-x-7 gap-y-4">
          <div className="max-w-full">
            <label htmlFor={baselineId} className="mb-1.5 block font-semibold">
              Measure movement against
            </label>
            <select id={baselineId} value={baselineName ?? ""} onChange={(e) => setBaseline(e.target.value)} className="field max-w-full" disabled={ordered.length === 0}>
              {ordered.map((n) => (
                <option key={n} value={n}>
                  {label(n)}
                </option>
              ))}
            </select>
          </div>
          <label className="flex min-h-11 items-center gap-2.5">
            <input type="checkbox" checked={showScores} onChange={(e) => setShowScores(e.target.checked)} />
            Show raw scores
          </label>
          <Button type="submit" disabled={!canRun}>
            {busy ? "Comparing" : "Compare profiles"}
          </Button>
        </div>
      </form>

      <div aria-live="polite" role="status" className="mt-6 min-h-6 max-w-[80ch] text-base">
        {busy ? <p className="caret">Comparing profiles</p> : null}
        {failure ? <p className="font-medium text-red">{failure.message}</p> : null}
        {data && !busy ? (
          <p>
            Compared {data.profiles.length} profiles in one snapshot. Query embedded {data.shared.embedding.calls} time
            {data.shared.embedding.calls === 1 ? "" : "s"}. Total {data.request_total_ms} ms. Estimated cost{" "}
            {formatCost(data.cost)} ({data.cost.note}).
            {data.shared.embedding.is_fake ? " Fake embedder in use: ranks are not meaningful." : ""}
          </p>
        ) : null}
      </div>

      {data ? (
        <div className={cn("mt-6 space-y-12 transition-opacity", busy && "opacity-60")}>
          <div className="sheet grid gap-x-12 gap-y-9 px-6 py-6 md:grid-cols-2 xl:grid-cols-3">
            {columns.map((n) => {
              const p = byProfile.get(n);
              return p ? <ProfileRecord key={n} p={p} isBaseline={n === data.alignment.baseline} /> : null;
            })}
          </div>

          <section aria-labelledby="aligned-heading">
            <h2 id="aligned-heading" className="font-serif text-xl">
              Aligned rankings
            </h2>
            <p className="mb-4 mt-1 max-w-[80ch] text-pretty text-desk-quiet">
              Each row is one passage. Each column shows that profile&apos;s rank and how far the passage moved compared with the
              baseline ({label(data.alignment.baseline)}). Ranks cover the top {data.limit} of each profile; &quot;Not in top&quot; means
              outside that list, not that it was never retrieved. Scores from different rankers are shown separately and never added.
            </p>
            {data.alignment.rows.length === 0 ? (
              <p className="sheet px-6 py-5">No profile returned any passage for this query.</p>
            ) : (
              <TableSheet
                label="Aligned rankings"
                minWidth={760}
                caption={`Passages returned by ${columns.map(label).join(", ")}, with rank and movement against the baseline profile.`}
              >
                <thead>
                  <tr>
                    <th scope="col">Passage</th>
                    {columns.map((n) => (
                      <th key={n} scope="col">
                        {label(n)}
                        {n === data.alignment.baseline ? <span className="block font-normal text-quiet">baseline</span> : null}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.alignment.rows.map((row) => (
                    <tr key={row.chunk_id}>
                      <th scope="row" className="w-80 min-w-64 max-w-80">
                        <span className="block font-semibold [overflow-wrap:anywhere]">{row.doc_name}</span>
                        {row.heading_text ? <span className="block text-xs text-quiet">{row.heading_text}</span> : null}
                        <span className="mt-1 block font-serif text-quiet [overflow-wrap:anywhere]">{row.snippet}</span>
                      </th>
                      {columns.map((n) => (
                        <Cell
                          key={n}
                          row={row}
                          profile={n}
                          baseline={data.alignment.baseline}
                          result={byProfile.get(n)}
                          showScores={showScores}
                          limit={data.limit}
                        />
                      ))}
                    </tr>
                  ))}
                </tbody>
              </TableSheet>
            )}
          </section>

          <section aria-labelledby="summary-heading">
            <h2 id="summary-heading" className="font-serif text-xl">
              Movement summary
            </h2>
            <ul className="mt-3 max-w-[80ch] space-y-2">
              {columns.map((n) => {
                const s = data.alignment.summary[n];
                if (!s) return null;
                return (
                  <li key={n}>
                    <span className="font-semibold">{label(n)}:</span>{" "}
                    {n === data.alignment.baseline
                      ? `the baseline, ${s.returned} passages.`
                      : `${s.up} up, ${s.down} down, ${s.same} same rank, ${s.new} new, ${s.dropped} dropped. Overlap with baseline: ${s.overlap_with_baseline} passages (Jaccard ${s.jaccard_with_baseline.toFixed(2)}).`}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>
      ) : null}
    </>
  );
}
