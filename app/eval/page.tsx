import type { Metadata } from "next";
import { RunList } from "@/components/eval/run-list";
import { PageTitle } from "@/components/workspace/side-page";
import { listEvalRuns } from "@/lib/eval/queries";
import { UUID_RE } from "@/lib/eval/model";

export const metadata: Metadata = { title: "Eval runs", description: "Measured retrieval and answer quality runs." };
export const dynamic = "force-dynamic";

export default async function EvalPage({ searchParams }: { searchParams: Promise<{ a?: string }> }) {
  const { a } = await searchParams;
  const runs = await listEvalRuns();
  const compareA = a && UUID_RE.test(a) && runs.some((r) => r.id === a) ? a : undefined;
  return (
    <>
      <PageTitle
        intro={
          <>
            Runs against the eval workspace corpus. Every run records its dataset version, configuration hash, commit and model ids. A run that
            used a fake component or seeded test data is labelled and is never highlighted as best.
          </>
        }
      >
        Eval runs
      </PageTitle>
      <RunList runs={runs} compareA={compareA} />
    </>
  );
}
