"use client";

import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { dayAndTime, fileSize } from "@/lib/format";
import type { SourceVersionView, VersionState } from "@/lib/ingestion/source-version-state";
import { cn } from "@/lib/utils";

const FAILED = new Set<VersionState>(["failed", "upload_failed"]);

function detail(version: SourceVersionView): string | null {
  switch (version.state) {
    case "duplicate":
      return version.duplicateOfNumber
        ? `Same file as v${version.duplicateOfNumber}; nothing was re-indexed.`
        : "Same file as an existing version; nothing was re-indexed.";
    case "failed":
      return version.isDesired || version.errorCode
        ? `Indexing failed${version.errorCode ? ` (${version.errorCode})` : ""}. The previous version is still searchable.`
        : "Indexing failed. The previous version is still searchable.";
    case "cancelled":
      return "Replaced by a newer upload before it finished.";
    case "superseded":
      return "Replaced by a newer version.";
    case "building":
    case "queued":
    case "retrying":
      return "The previous version stays searchable until this one is ready.";
    default:
      return null;
  }
}

export interface SourceVersionHistoryProps {
  versions: SourceVersionView[];
  loading?: boolean;
  /** A failed load: shown instead of "No version history yet", which would look like an empty history. */
  error?: string | null;
  onRetry?: () => void;
  /** Optional per-version action (T24: "Open original"). */
  renderAction?: (version: SourceVersionView) => ReactNode;
}

/** Version history of one Source: newest first, with each version's state and duplicates called out. */
export function SourceVersionHistory({ versions, loading, error, onRetry, renderAction }: SourceVersionHistoryProps) {
  if (loading && versions.length === 0) {
    return (
      <p className="caret mt-2 text-quiet" data-testid="versions-loading">
        Loading versions
      </p>
    );
  }
  if (error && versions.length === 0) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-x-2 text-red" role="alert" data-testid="versions-error">
        <span>{error}</span>
        {onRetry && (
          <Button type="button" variant="link" size="sm" onClick={onRetry}>
            Try again
          </Button>
        )}
      </div>
    );
  }
  if (versions.length === 0) {
    return (
      <p className="mt-2 text-quiet" data-testid="versions-empty">
        No version history yet.
      </p>
    );
  }
  return (
    <ol className="mt-3 space-y-3" data-testid="version-history">
      {versions.map((version) => {
        const note = detail(version);
        const active = version.state === "active";
        return (
          <li key={version.id} data-testid={`version-${version.versionNumber}`} data-state={version.state} className="grid grid-cols-[2.25rem_minmax(0,1fr)]">
            <span className={cn("tabular-nums", active ? "font-semibold" : "text-quiet")}>v{version.versionNumber}</span>
            <div>
              <p className="text-quiet">
                <span className={cn(FAILED.has(version.state) ? "font-medium text-red" : active && "font-semibold text-print")} data-testid="version-state">
                  {version.label}
                </span>
                {version.sizeBytes !== null && `, ${fileSize(version.sizeBytes)}`}, {dayAndTime(version.createdAt)}
              </p>
              {note && <p className="max-w-[60ch] text-quiet">{note}</p>}
              {renderAction?.(version)}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export interface UploadNewVersionButtonProps {
  onFile: (file: File) => void;
  busy?: boolean;
  disabled?: boolean;
}

/** "Upload new version" action: a button wrapping a hidden file input. */
export function UploadNewVersionButton({ onFile, busy, disabled }: UploadNewVersionButtonProps) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".pdf,.txt,.md,.csv,.docx"
        className="hidden"
        data-testid="new-version-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) onFile(file);
        }}
      />
      <Button type="button" variant="link" size="sm" className="font-medium" onClick={() => input.current?.click()} disabled={busy || disabled}>
        {busy ? "Uploading the new version…" : "Upload new version"}
      </Button>
    </>
  );
}
