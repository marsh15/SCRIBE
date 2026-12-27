"use client";

import { Button } from "@/components/ui/button";
import { describeWarnings } from "@/lib/ingestion/reading-warnings";

export interface IngestStatusProps {
  status: string;
  stage?: string | null;
  attempts?: number;
  errorCode?: string | null;
  lastError?: string | null;
  embeddedChunks?: number | null;
  expectedChunks?: number | null;
  retrying?: boolean;
  onRetry?: () => void;
}

const STAGE_LABEL: Record<string, string> = {
  PARSE: "Reading document",
  CHUNK: "Splitting into passages",
  EMBED: "Embedding passages",
  DONE: "Finished",
  FAILED: "Stopped",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Replaced by a newer version",
};

/**
 * Stage, attempts and last error code for one Source, plus Retry once indexing has failed. A ready Source shows this only
 * while a newer version of it is being indexed.
 */
export function SourceIngestStatus({ status, stage, attempts = 0, errorCode, lastError, embeddedChunks, expectedChunks, retrying, onRetry }: IngestStatusProps) {
  const hasProgress = typeof embeddedChunks === "number" && typeof expectedChunks === "number";
  if (status === "uploading" && !hasProgress) return null;
  if (status === "ready" && !(hasProgress && embeddedChunks < expectedChunks)) return null;
  const progressPct = hasProgress && expectedChunks > 0
    ? Math.min(100, Math.round((1000 * embeddedChunks) / expectedChunks) / 10)
    : null;
  const stageLabel = stage ? (STAGE_LABEL[stage] ?? stage) : null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-quiet" data-testid="ingest-status">
      {stageLabel && status !== "failed" && <span data-testid="ingest-stage">{stageLabel}</span>}
      {hasProgress &&
        (progressPct === null ? (
          <span data-testid="ingest-progress">Progress unavailable</span>
        ) : (
          <span className="flex w-52 max-w-full items-center gap-2.5" data-testid="ingest-progress">
            <span
              className="h-1 min-w-16 flex-1 overflow-hidden rounded-[1px] bg-press-more"
              role="progressbar"
              aria-label="Source ingestion progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progressPct}
              aria-valuetext={`${progressPct}%; ${embeddedChunks} of ${expectedChunks} passages embedded`}
            >
              <span className="block h-full bg-print" style={{ width: `${progressPct}%` }} />
            </span>
            <span className="tabular-nums">{progressPct}%</span>
          </span>
        ))}
      {attempts > 1 && <span data-testid="ingest-attempts">Attempts: {attempts}</span>}
      {errorCode && (status === "failed" || status === "retrying") && (
        <span title={lastError ?? undefined}>
          Error code{" "}
          <span className="[overflow-wrap:anywhere]" data-testid="ingest-error-code">
            {errorCode}
          </span>
        </span>
      )}
      {status === "failed" && onRetry && (
        <Button variant="secondary" size="sm" className="text-print" onClick={onRetry} disabled={retrying}>
          {retrying ? "Retrying…" : "Retry"}
        </Button>
      )}
    </div>
  );
}

/** What is missing from a source that is ready: an answer can only use what was read. */
export function ReadingNotes({ warnings }: { warnings: readonly string[] }) {
  return describeWarnings(warnings).map((note) => (
    <p key={note} className="mt-1 max-w-[60ch] text-pretty font-medium" data-testid="reading-note">
      {note}
    </p>
  ));
}

/** T22: a legacy Source whose original file is gone keeps working on the old index; uploading it again upgrades it. */
export function ReuploadNote({ reuploadRequiredAt }: { reuploadRequiredAt?: string | Date | null }) {
  if (!reuploadRequiredAt) return null;
  return (
    <p
      className="mt-1 font-medium"
      data-testid="reupload-note"
      title="The original file is no longer available, so this Source still uses the older index. Upload it again to upgrade it."
    >
      Re-upload to upgrade
    </p>
  );
}
