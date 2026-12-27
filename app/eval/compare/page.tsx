import type { Metadata } from "next";
import { CompareForm, CompareResult } from "@/components/eval/compare-view";
import { PageTitle } from "@/components/workspace/side-page";
import { compareRuns, UUID_RE } from "@/lib/eval/model";
import { getEvalRun, listEvalResults, listEvalRuns } from "@/lib/eval/queries";

export const metadata: Metadata = { title: "Compare eval runs" };
export const dynamic = "force-dynamic";

export default async function EvalComparePage({ searchParams }: { searchParams: Promise<{ a?: string; b?: string }> }) {
  const { a, b } = await searchParams;
  const runs = await listEvalRuns();
  const [runA, runB] =
    a && b && UUID_RE.test(a) && UUID_RE.test(b) ? await Promise.all([getEvalRun(a), getEvalRun(b)]) : [null, null];
  let body: React.ReactNode = null;
  if (runA && runB) {
    const [ra, rb] = await Promise.all([listEvalResults(runA.id), listEvalResults(runB.id)]);
    body = <CompareResult a={runA} b={runB} cmp={compareRuns(runA, runB, ra, rb)} />;
  } else if (a || b) {
    body = <p role="alert" className="mt-8 text-base font-medium text-red">One of the selected runs was not found.</p>;
  }
  return (
    <>
      <PageTitle intro="Pick two runs on the same dataset version and split. Differences are paired by question.">Compare eval runs</PageTitle>
      <CompareForm runs={runs} a={runA?.id} b={runB?.id} />
      {body}
    </>
  );
}
