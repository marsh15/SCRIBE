"use client";

import { Loader2, Upload } from "lucide-react";
import { useRef, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { SourceVersionView, VersionState } from "@/lib/ingestion/source-version-state";

const TONE: Record<VersionState, string> = {
  active: "bg-rag/15 text-rag",
  building: "bg-rag/15 text-rag",
  queued: "bg-muted text-muted-foreground",
  uploading: "bg-muted text-muted-foreground",
  retrying: "bg-accent/15 text-accent",
  failed: "bg-destructive/10 text-destructive",
  upload_failed: "bg-destructive/10 text-destructive",
  duplicate: "bg-muted text-muted-foreground",
  superseded: "bg-muted text-muted-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

function formatSize(bytes: number | null) {
  if (bytes === null) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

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
      <p className="mt-2 flex items-center gap-1.5 font-mono text-[11px] text-muted-foreground" data-testid="versions-loading">
        <Loader2 className="h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden="true" /> Loading versions
      </p>
    );
  }
  if (error && versions.length === 0) {
    return (
      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-bad" role="alert" data-testid="versions-error">
        <span>{error}</span>
        {onRetry && (
          <button
            type="button"
            onClick={onRetry}
            className="relative font-mono underline underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
          >
            Try again
          </button>
        )}
      </div>
    );
  }
  if (versions.length === 0) {
    return (
      <p className="mt-2 font-mono text-[11px] text-muted-foreground" data-testid="versions-empty">
        No version history yet.
      </p>
    );
  }
  return (
    <ol className="mt-2 space-y-1.5 border-l border-border/60 pl-3" data-testid="version-history">
      {versions.map((version) => {
        const note = detail(version);
        return (
          <li key={version.id} data-testid={`version-${version.versionNumber}`} data-state={version.state}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-mono text-[11px] text-foreground">v{version.versionNumber}</span>
              <span className={`rounded-sm px-1.5 py-0.5 font-mono text-[11px]  ${TONE[version.state]}`} data-testid="version-state">
                {version.label}
              </span>
              <span className="font-mono text-[11px] text-muted-foreground">{formatSize(version.sizeBytes)}</span>
              <span className="font-mono text-[11px] text-muted-foreground">
                {new Date(version.createdAt).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
              </span>
            </div>
            {note && <p className="text-[11px] text-muted-foreground">{note}</p>}
            {renderAction?.(version)}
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
      <Button
        variant="secondary"
        size="sm"
        className="relative h-8 shrink-0 rounded-sm px-2 text-[11px] font-mono before:absolute before:-inset-y-1.5 before:inset-x-0 before:content-['']"
        onClick={() => input.current?.click()}
        disabled={busy || disabled}
      >
        {busy ? <Loader2 className="mr-1.5 h-3 w-3 animate-spin motion-reduce:animate-none" aria-hidden="true" /> : <Upload className="mr-1.5 h-3 w-3" />}
        Upload new version
      </Button>
    </>
  );
}
