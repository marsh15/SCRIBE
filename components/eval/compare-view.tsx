import Link from "next/link";
import type { ReactNode } from "react";
import { RunStamp, shortHash, shortId } from "@/components/eval/badges";
import { Button } from "@/components/ui/button";
import { TableSheet } from "@/components/workspace/side-page";
import { formatDelta, formatMetric, type EvalRun, type RunComparison } from "@/lib/eval/model";

export function CompareForm({ runs, a, b }: { runs: EvalRun[]; a?: string; b?: string }) {
  return (
    <form method="get" action="/eval/compare" className="mt-7 flex flex-wrap items-end gap-x-7 gap-y-4">
      {(["a", "b"] as const).map((k) => (
        <div key={k} className="max-w-full">
          <label htmlFor={`run-${k}`} className="mb-1.5 block font-semibold">
            Run {k.toUpperCase()}
            {k === "a" ? " (baseline)" : ""}
          </label>
          <select id={`run-${k}`} name={k} defaultValue={(k === "a" ? a : b) ?? ""} className="field w-80 max-w-full">
            <option value="">Choose a run</option>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>
                {[r.profileName, r.split, shortId(r.id), ...(r.measurement ? [] : ["not a measurement"])].join(", ")}
              </option>
            ))}
          </select>
        </div>
      ))}
      <Button type="submit">Compare runs</Button>
    </form>
  );
}

function Part({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="font-serif text-xl">
        {title}
      </h2>
      {children}
    </section>
  );
}

const Heads = ({ names }: { names: string[] }) => (
  <thead>
    <tr>
      {names.map((name) => (
        <th key={name} scope="col">
          {name}
        </th>
      ))}
    </tr>
  </thead>
);

export function CompareResult({ a, b, cmp }: { a: EvalRun; b: EvalRun; cmp: RunComparison }) {
  return (
    <div className="mt-10 space-y-12">
      <dl className="grid gap-x-10 gap-y-4 sm:grid-cols-2">
        {([["A", a], ["B", b]] as const).map(([label, run]) => (
          <div key={label}>
            <dt className="text-desk-quiet">Run {label}</dt>
            <dd>
              <Link href={`/eval/${run.id}`} className="font-serif text-lg text-pen hover:underline">
                {run.profileName}
              </Link>
              <span className="block text-desk-quiet">
                {run.datasetVersion}, {run.split}, config {shortHash(run.configHash)}
              </span>
              <RunStamp run={run} />
            </dd>
          </div>
        ))}
      </dl>
      {!cmp.comparable ? (
        <p role="alert" className="max-w-[68ch] text-base font-medium">
          {cmp.reason}
        </p>
      ) : (
        <>
          {cmp.includesNonMeasurement ? (
            <p role="note" className="max-w-[68ch] text-pretty text-base font-medium">
              At least one of these runs is not a measurement. The deltas below check the page and the pipeline plumbing; they say nothing about quality.
            </p>
          ) : null}
          <Part id="ov-heading" title="Overall deltas (B minus A)">
            <TableSheet
              label="Overall deltas"
              minWidth={680}
              caption="Mean of each metric in run A and run B, and the paired bootstrap difference with its 95 percent interval."
            >
              <Heads names={["Metric", "A", "B", "Paired cases", "Mean difference [95% CI]", "Interval excludes 0"]} />
              <tbody>
                {cmp.overall.map((o) => (
                  <tr key={o.metric}>
                    <th scope="row">{o.metric}</th>
                    <td className="num">{formatMetric(o.a)}</td>
                    <td className="num">{formatMetric(o.b)}</td>
                    <td>{o.paired.n}</td>
                    <td className="num">
                      {formatDelta(o.paired.meanDiff)} [{formatDelta(o.paired.lo)}, {formatDelta(o.paired.hi)}]
                    </td>
                    <td>{o.paired.n === 0 ? "n/a" : o.paired.significant ? <span className="font-semibold">Yes</span> : "No"}</td>
                  </tr>
                ))}
              </tbody>
            </TableSheet>
            <p className="max-w-[80ch] text-pretty text-desk-quiet">
              Paired percentile bootstrap over shared questions, seeded, 2,000 resamples (a TypeScript implementation; the
              scribe-eval compare command uses 10,000 resamples so the last digits can differ).
            </p>
          </Part>

          <Part id="pc-heading" title={`Per category (${cmp.metric})`}>
            <TableSheet
              label="Per-category deltas"
              minWidth={540}
              caption={`Mean ${cmp.metric} for each category in runs A and B and the plain difference. No interval: categories hold few questions.`}
            >
              <Heads names={["Category", "Cases", "A", "B", "B minus A"]} />
              <tbody>
                {cmp.perCategory.map((c) => (
                  <tr key={c.category}>
                    <th scope="row">{c.category}</th>
                    <td>{c.n}</td>
                    <td className="num">{formatMetric(c.a)}</td>
                    <td className="num">{formatMetric(c.b)}</td>
                    <td className="num">{formatDelta(c.delta)}</td>
                  </tr>
                ))}
              </tbody>
            </TableSheet>
          </Part>

          <Part id="pq-heading" title={`Questions that changed (${cmp.questions.length})`}>
            {cmp.questions.length === 0 ? (
              <p>No question differs between these runs on {cmp.metric}.</p>
            ) : (
              <TableSheet
                label="Per-question deltas"
                minWidth={760}
                caption={`Questions where ${cmp.metric} or the failure category differs between run A and run B, largest change first.`}
              >
                <Heads names={["Question", "A", "B", "B minus A", "Failure A to B"]} />
                <tbody>
                  {cmp.questions.map((q) => (
                    <tr key={q.caseId}>
                      <th scope="row" className="max-w-sm">
                        {q.question && <span className="block font-serif text-base">{q.question}</span>}
                        <span className="text-quiet">
                          {q.category}, {q.caseId}
                        </span>
                      </th>
                      <td className="num">{formatMetric(q.a)}</td>
                      <td className="num">{formatMetric(q.b)}</td>
                      <td className="num">{formatDelta(q.delta)}</td>
                      <td>
                        {q.failureA ?? "passes"} to {q.failureB ?? "passes"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </TableSheet>
            )}
          </Part>
        </>
      )}
    </div>
  );
}
