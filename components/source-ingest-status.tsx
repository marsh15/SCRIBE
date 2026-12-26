"use client";

import { Loader2, RotateCcw, TriangleAlert } from "lucide-react";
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
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1" data-testid="ingest-status">
      {stageLabel && (
        <span className="font-mono text-[11px] text-muted-foreground" data-testid="ingest-stage">
          Stage: {stageLabel}
        </span>
      )}
      {hasProgress && (
        <div className="flex min-w-40 items-center gap-2" data-testid="ingest-progress">
          {progressPct === null ? (
            <span className="font-mono text-[11px] text-muted-foreground">Progress unavailable</span>
          ) : (
            <>
              <div
                className="h-1.5 min-w-16 flex-1 overflow-hidden rounded-sm bg-muted"
                role="progressbar"
                aria-label="Source ingestion progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={progressPct}
                aria-valuetext={`${progressPct}%; ${embeddedChunks} of ${expectedChunks} passages embedded`}
              >
                <div className="h-full bg-rag" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="font-mono text-[11px] text-muted-foreground">{progressPct}%</span>
            </>
          )}
        </div>
      )}
      {attempts > 1 && (
        <span className="font-mono text-[11px] text-muted-foreground" data-testid="ingest-attempts">
          Attempts: {attempts}
        </span>
      )}
      {errorCode && (status === "failed" || status === "retrying") && (
        <span className="font-mono text-[11px] text-destructive/80" data-testid="ingest-error-code" title={lastError ?? undefined}>
          {errorCode}
        </span>
      )}
      {status === "failed" && onRetry && (
        <Button
          variant="secondary"
          size="sm"
          className="relative h-8 rounded-sm px-2 font-mono text-[11px] before:absolute before:-inset-1.5 before:content-['']"
          onClick={onRetry}
          disabled={retrying}
        >
          {retrying ? <Loader2 className="mr-1 size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <RotateCcw className="mr-1 size-3" aria-hidden="true" />}
          Retry
        </Button>
      )}
    </div>
  );
}

/** What is missing from a source that is ready: an answer can only use what was read. */
export function ReadingNotes({ warnings }: { warnings: readonly string[] }) {
  return describeWarnings(warnings).map((note) => (
    <p key={note} className="mt-1 flex items-start gap-1.5 text-xs leading-5 text-foreground" data-testid="reading-note">
      <TriangleAlert className="mt-1 size-3 shrink-0 text-warn" aria-hidden="true" /> {note}
    </p>
  ));
}

/** T22: a legacy Source whose original file is gone keeps working on the old index; uploading it again upgrades it. */
export function ReuploadNote({ reuploadRequiredAt }: { reuploadRequiredAt?: string | Date | null }) {
  if (!reuploadRequiredAt) return null;
  return (
    <p
      className="mt-1 font-mono text-[11px] text-muted-foreground"
      data-testid="reupload-note"
      title="The original file is no longer available, so this Source still uses the older index. Upload it again to upgrade it."
    >
      Re-upload to upgrade
    </p>
  );
}
