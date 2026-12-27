import type { ReactNode } from "react";
import { RunStamp, formatWhen, modelList, shortCommit, shortHash } from "@/components/eval/badges";
import {
  failureCounts,
  formatInterval,
  formatMetric,
  metricNames,
  type EvalCaseResult,
  type EvalRun,
} from "@/lib/eval/model";
import { PageTitle, TableSheet } from "@/components/workspace/side-page";
import { count } from "@/lib/format";

export function RunHeader({ run }: { run: EvalRun }) {
  const prompts = Object.entries(run.promptVersions).map(([k, v]) => `${k}: ${v}`).join(", ");
  return (
    <section aria-labelledby="run-heading">
      <PageTitle id="run-heading">{run.profileName}</PageTitle>
      <p className="mt-1 text-base">
        <RunStamp run={run} />
      </p>
      {!run.measurement ? (
        <p role="note" className="mt-3 max-w-[68ch] text-pretty text-base">
          This run is <strong className="font-semibold">not a measurement</strong>
          {run.seeded ? " (seeded test data used to exercise this page)" : " (a fake component was used)"}. Its numbers show that the plumbing
          works, not how well Scribe performs. It is never highlighted as a best run.
        </p>
      ) : null}
      <dl className="sheet mt-6 grid gap-x-10 gap-y-5 px-6 py-6 sm:grid-cols-2 lg:grid-cols-3">
        <Item label="Run id" value={run.id} />
        <Item label="Kind" value={run.kind === "answer" ? "Answer-level" : "Retrieval"} />
        <Item label="Dataset version and split" value={`${run.datasetVersion}, ${run.split} (${count(run.caseCount, "case")})`} />
        <Item label="Config hash" value={shortHash(run.configHash)} />
        <Item label="Code commit" value={shortCommit(run.commit)} />
        <Item label="Started" value={formatWhen(run.startedAt)} />
        <Item label="Model ids" value={modelList(run.modelIds)} />
        <Item label="Prompt versions" value={prompts || "none recorded"} />
      </dl>
    </section>
  );
}

function Item({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-quiet">{label}</dt>
      <dd className="[overflow-wrap:anywhere]">{value}</dd>
    </div>
  );
}

const Heading = ({ id, children }: { id: string; children: ReactNode }) => (
  <h2 id={id} className="font-serif text-xl">
    {children}
  </h2>
);

export function CategoryTable({ run }: { run: EvalRun }) {
  const metrics = metricNames(run.kind);
  const cats = Object.keys(run.perCategory).sort();
  return (
    <section aria-labelledby="cat-heading" className="space-y-3">
      <Heading id="cat-heading">Overall and per category</Heading>
      <TableSheet
        label="Per-category metrics"
        minWidth={720}
        caption="Mean of each metric overall and for each question category, with 95 percent bootstrap confidence intervals."
      >
        <thead>
          <tr>
            <th scope="col">Category</th>
            <th scope="col">Cases</th>
            {metrics.map((m) => (
              <th key={m} scope="col">
                {m}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          <tr className="*:font-semibold">
            <th scope="row">Overall</th>
            <td>{run.overall[metrics[0]]?.n ?? "n/a"}</td>
            {metrics.map((m) => (
              <td key={m} className="num">{formatInterval(run.overall[m])}</td>
            ))}
          </tr>
          {cats.map((c) => (
            <tr key={c}>
              <th scope="row">{c}</th>
              <td>{run.perCategory[c][metrics[0]]?.n ?? "n/a"}</td>
              {metrics.map((m) => (
                <td key={m} className="num">{formatInterval(run.perCategory[c][m])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </TableSheet>
      {run.abstention ? (
        <p className="text-desk-quiet">
          False-abstain rate {formatMetric(run.abstention.falseAbstainRate)}; abstention recall {formatMetric(run.abstention.abstentionRecall)}.
        </p>
      ) : null}
    </section>
  );
}

export function FailureSummary({ results }: { results: EvalCaseResult[] }) {
  const counts = failureCounts(results);
  return (
    <section aria-labelledby="fail-sum-heading" className="space-y-2">
      <Heading id="fail-sum-heading">Failing questions by category</Heading>
      {counts.length === 0 ? (
        <p>No failing questions recorded for this run.</p>
      ) : (
        <dl className="grid max-w-80 grid-cols-[minmax(0,1fr)_auto] gap-x-8 gap-y-1 text-base tabular-nums">
          {counts.map((c) => (
            <div key={c.category} className="contents">
              <dt>{c.category}</dt>
              <dd className="text-right">{c.count}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}

export function FailureDrilldown({ results, kind }: { results: EvalCaseResult[]; kind: EvalRun["kind"] }) {
  const failing = results.filter((r) => r.failure);
  if (failing.length === 0) return null;
  return (
    <section aria-labelledby="fail-heading" className="space-y-2">
      <Heading id="fail-heading">Failing questions ({failing.length})</Heading>
      <p className="max-w-[80ch] text-pretty text-desk-quiet">
        Each question is classified from its result and the gold evidence. &quot;unclassified&quot; means the stored data did not
        identify a cause; nothing is guessed. Open a question for its candidates.
      </p>
      <ul className="sheet mt-4 py-2">
        {failing.map((r) => (
          <li key={r.caseId}>
            <details>
              <summary className="list-none px-6 py-3 hover:bg-press [&::-webkit-details-marker]:hidden">
                <span className="block font-serif text-base text-pen">{r.question ?? "Question text not available"}</span>
                <span className="block text-quiet">
                  <span className="font-medium text-print">{r.failure}</span>, {r.category}, {r.caseId}
                </span>
              </summary>
              <div className="space-y-3 px-6 pb-6 pt-1">
                {r.traceId ? (
                  <p className="[overflow-wrap:anywhere]">Trace id: {r.traceId}</p>
                ) : (
                  <p className="text-quiet">No trace id was recorded for this question.</p>
                )}
                {r.answer !== null ? (
                  <p className="max-w-[68ch] font-serif text-base">
                    <span className="font-semibold">Answer{r.abstained ? " (abstained)" : ""}:</span> {r.answer}
                  </p>
                ) : null}
                {r.claims.length ? (
                  <ul className="max-w-[80ch] space-y-1">
                    {r.claims.map((c, i) => (
                      <li key={i}>
                        <span className="font-medium">{c.status ?? "no status"}</span> {c.text}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {kind === "retrieval" ? <CandidateTable result={r} /> : null}
              </div>
            </details>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CandidateTable({ result }: { result: EvalCaseResult }) {
  if (result.candidates.length === 0) {
    return <p className="text-quiet">No candidates were stored for this question (the ranking was empty).</p>;
  }
  return (
    <div className="-mx-6 overflow-x-auto" tabIndex={0} role="region" aria-label={`Candidates for ${result.caseId}, scrollable`}>
      <table className="figures min-w-[36rem]">
        <caption className="sr-only">Top candidates retrieved for {result.caseId}, best first, and whether each matches gold evidence.</caption>
        <thead>
          <tr>
            <th scope="col">Rank</th>
            <th scope="col">Document</th>
            <th scope="col">Score</th>
            <th scope="col">Gold evidence</th>
            <th scope="col">Passage</th>
          </tr>
        </thead>
        <tbody>
          {result.candidates.map((c) => (
            <tr key={c.rank}>
              <td>{c.rank}</td>
              <td>
                {c.doc ?? "unknown"}
                {c.method ? <span className="block text-quiet">{c.method}</span> : null}
              </td>
              <td className="num">{formatMetric(c.score)}</td>
              <td>{c.gold === null ? "n/a" : c.gold ? <span className="font-semibold">Match</span> : <span className="text-quiet">No match</span>}</td>
              <td className="max-w-md font-serif text-quiet">{c.text}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
