import Link from "next/link";
import { BestBadge, RunStamp, formatWhen, modelList, shortCommit, shortHash, shortId } from "@/components/eval/badges";
import { TableSheet } from "@/components/workspace/side-page";
import { bestRunIds, formatInterval, metricNames, type EvalRun } from "@/lib/eval/model";

export function RunList({ runs, compareA }: { runs: EvalRun[]; compareA?: string }) {
  const best = bestRunIds(runs);
  if (runs.length === 0) {
    return (
      <p className="sheet mt-8 px-6 py-5">
        No eval runs have been published yet. Publish one with{" "}
        <code className="font-mono text-xs">scribe-eval publish-run &lt;run dir&gt; --database-url …</code>.
      </p>
    );
  }
  return (
    <div className="mt-8">
      <TableSheet
        label="Eval runs"
        minWidth={1000}
        caption="Eval runs, newest first, with dataset version, split, profile, configuration hash, commit, model ids, status and key metrics with 95 percent confidence intervals."
      >
        <thead>
          <tr>
            <th scope="col">Run</th>
            <th scope="col">Dataset and split</th>
            <th scope="col">Profile and build</th>
            <th scope="col">Models</th>
            <th scope="col">Key metrics (95% CI)</th>
            <th scope="col">Compare</th>
          </tr>
        </thead>
        <tbody>
          {runs.map((r) => (
            <tr key={r.id} data-run-id={r.id}>
              <th scope="row">
                <Link href={`/eval/${r.id}`} className="relative inline-block font-semibold text-pen before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] hover:underline">
                  {r.profileName}
                </Link>
                <span className="block text-quiet">
                  {r.kind}, {shortId(r.id)}
                </span>
                <span className="mt-1 block">
                  <RunStamp run={r} />
                  {best.has(r.id) ? (
                    <>
                      <br />
                      <BestBadge />
                    </>
                  ) : null}
                </span>
              </th>
              <td>
                {r.datasetVersion}
                <span className="block text-quiet">
                  {r.split} split, {r.caseCount} cases
                </span>
                <span className="block text-quiet">{formatWhen(r.startedAt)}</span>
              </td>
              <td className="whitespace-nowrap">
                <span className="block">config {shortHash(r.configHash)}</span>
                <span className="block text-quiet">commit {shortCommit(r.commit)}</span>
              </td>
              <td className="max-w-64 text-quiet [overflow-wrap:anywhere]">{modelList(r.modelIds)}</td>
              <td>
                <ul>
                  {metricNames(r.kind).map((m) => (
                    <li key={m} className="flex justify-between gap-5 whitespace-nowrap">
                      <span className="text-quiet">{m}</span> <span className="num">{formatInterval(r.overall[m])}</span>
                    </li>
                  ))}
                </ul>
              </td>
              <td>
                <Link
                  href={compareA && compareA !== r.id ? `/eval/compare?a=${compareA}&b=${r.id}` : `/eval?a=${r.id}`}
                  className="relative inline-block whitespace-nowrap font-semibold text-pen before:absolute before:-inset-x-2 before:-inset-y-3 before:content-[''] hover:underline"
                >
                  {!compareA ? "Set as A" : compareA === r.id ? "Selected as A" : `Compare with ${shortId(compareA)}`}
                </Link>
              </td>
            </tr>
          ))}
        </tbody>
      </TableSheet>
    </div>
  );
}
