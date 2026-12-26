"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { PageTitle, SidePage } from "@/components/workspace/side-page";
import { count } from "@/lib/format";
import { cn } from "@/lib/utils";

interface MigrationSource {
  sourceId: number;
  name: string;
  state: string;
  stage: string;
  embeddedChunks: number;
  expectedChunks: number;
  progressPct: number | null;
  errorCode: string | null;
}

interface MigrationData {
  sources: MigrationSource[];
  totals: {
    sources: number;
    embeddedChunks: number;
    expectedChunks: number;
    progressPct: number | null;
    failures: number;
  };
  failures: Array<{ sourceId: number; name: string; stage: string; errorCode: string | null; lastError: string | null }>;
}

const LABELS: Record<string, string> = {
  upgraded: "Finished",
  building: "In progress",
  pending: "Waiting",
  failed: "Failed",
  stalled: "Needs attention",
  no_blob: "Original file unavailable",
  reupload: "Re-upload required",
  newer_upload: "Newer upload pending",
};

function Progress({ label, value, embedded, expected }: { label: string; value: number | null; embedded: number; expected: number }) {
  if (value === null) return <p className="mt-1 text-quiet">Progress unavailable: {embedded} embedded, expected count unknown</p>;
  return (
    <div className="mt-2">
      <div
        className="h-1 overflow-hidden rounded-[1px] bg-press-more"
        role="progressbar"
        aria-label={`${label} progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={`${value}%; ${embedded} of ${expected} passages embedded`}
      >
        <div className="h-full bg-print" style={{ width: `${value}%` }} />
      </div>
      <p className="mt-1 flex gap-2.5 tabular-nums text-quiet">
        <span className="text-print">{value}%</span>
        <span className="sr-only"> · </span>
        <span>
          {embedded} of {expected} passages embedded
        </span>
      </p>
    </div>
  );
}

export function MigrationDashboard() {
  const [data, setData] = useState<MigrationData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState<number | null>(null);
  const [pollRevision, setPollRevision] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      try {
        const response = await fetch("/api/admin/migration", { cache: "no-store" });
        if (!response.ok) throw new Error("Could not load migration progress");
        const next = await response.json() as MigrationData;
        if (cancelled) return;
        setData(next);
        setError(null);
        const pending = next.sources.some((source) => ["building", "pending", "stalled"].includes(source.state));
        if (pending) timeout = setTimeout(poll, 5000);
      } catch {
        if (cancelled) return;
        setError("Could not load migration progress. Try refreshing.");
        timeout = setTimeout(poll, 5000);
      }
    };
    void poll();
    return () => {
      cancelled = true;
      if (timeout) clearTimeout(timeout);
    };
  }, [pollRevision]);

  const retry = async (sourceId: number) => {
    setRetrying(sourceId);
    try {
      const response = await fetch("/api/admin/migration", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceId }),
      });
      if (!response.ok) throw new Error("Could not retry this migration job");
      setPollRevision((revision) => revision + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not retry this migration job");
    } finally {
      setRetrying(null);
    }
  };

  return (
    <SidePage>
      <PageTitle intro="Structural index backfill, structural-v1.">Migration progress</PageTitle>
      {error && (
        <p className="mt-4 text-base font-medium text-red" role="alert">
          {error}
        </p>
      )}
      {!data ? (
        <p className="caret mt-7 text-desk-quiet" role="status">
          Loading migration progress
        </p>
      ) : (
        <div className="mt-7 max-w-[46rem] space-y-10">
          <section aria-label="Overall migration progress" className="sheet px-6 py-6 sm:px-8">
            <p className="text-base">
              {count(data.totals.sources, "source")}, {count(data.totals.failures, "failure")}
            </p>
            <Progress label="Overall migration" value={data.totals.progressPct} embedded={data.totals.embeddedChunks} expected={data.totals.expectedChunks} />
          </section>

          <section aria-label="Sources">
            {data.sources.length === 0 ? (
              <p>No sources need migration.</p>
            ) : (
              <div className="sheet space-y-6 px-6 py-6 sm:px-8">
                {data.sources.map((source) => (
                  <article key={source.sourceId}>
                    <h2 className="truncate font-semibold" title={source.name}>
                      {source.name}
                    </h2>
                    <p className="text-quiet">
                      <span className={cn(source.state === "failed" && "font-medium text-red")}>{LABELS[source.state] ?? source.state}</span>, stage: <span className="lowercase">{source.stage.replace(/_/g, " ")}</span>
                    </p>
                    <Progress label={source.name} value={source.progressPct} embedded={source.embeddedChunks} expected={source.expectedChunks} />
                  </article>
                ))}
              </div>
            )}
          </section>

          {data.failures.length > 0 && (
            <section aria-label="Migration failures">
              <h2 className="font-serif text-xl">Failures</h2>
              <ul className="mt-3 space-y-5">
                {data.failures.map((failure) => (
                  <li key={failure.sourceId}>
                    <p className="font-semibold [overflow-wrap:anywhere]">{failure.name}</p>
                    <p className="text-desk-quiet">
                      Stopped at <span className="lowercase">{failure.stage.replace(/_/g, " ")}</span>
                      {failure.errorCode ? `, error code ${failure.errorCode}` : ""}
                    </p>
                    {failure.lastError && <p className="text-desk-quiet [overflow-wrap:anywhere]">{failure.lastError}</p>}
                    <Button className="mt-2" variant="secondary" onClick={() => void retry(failure.sourceId)} disabled={retrying === failure.sourceId}>
                      {retrying === failure.sourceId ? "Retrying…" : "Retry"}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    </SidePage>
  );
}
