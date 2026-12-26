"use client";

import Link from "next/link";
import { File, FileArchive, FileSpreadsheet, FileText, History, Loader2, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { ConfirmDelete } from "@/components/confirm-delete";
import { ReadingNotes, ReuploadNote, SourceIngestStatus } from "@/components/source-ingest-status";
import type { SourceRow } from "@/components/sources-context";
import { UploadNewVersionButton } from "@/components/source-version-history";

function getFileIcon(type: string, name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  const className = "size-4 text-muted-foreground";
  if (type === "text/csv" || ext === "csv") return <FileSpreadsheet className={className} aria-hidden="true" />;
  if (ext === "docx") return <File className={className} aria-hidden="true" />;
  if (type === "application/pdf" || ["pdf", "md", "txt"].includes(ext ?? "")) return <FileText className={className} aria-hidden="true" />;
  return <FileArchive className={className} aria-hidden="true" />;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string | Date) {
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

const STATUS_COPY: Record<string, { label: string; tone: string; description: string }> = {
  uploading: { label: "Uploading", tone: "text-muted-foreground", description: "Waiting for the private upload to finish." },
  queued: { label: "Queued", tone: "text-muted-foreground", description: "Waiting to be indexed. This starts by itself." },
  processing: { label: "Indexing", tone: "text-foreground", description: "Being read and indexed." },
  retrying: { label: "Retrying", tone: "text-warn", description: "An attempt failed. Scribe will try again by itself." },
  failed: { label: "Failed", tone: "text-bad", description: "Indexing stopped." },
  ready: { label: "Ready", tone: "text-ok", description: "Searchable and ready to cite." },
  removing: { label: "Removing", tone: "text-muted-foreground", description: "Being deleted." },
};

export type SourceItemProps = {
  file: SourceRow;
  versionsOpen: boolean;
  /** Shown under the source while its version history is open. */
  versions: ReactNode;
  /** Another upload is running, so a new version has to wait. */
  uploadBusy: boolean;
  versionUploading: boolean;
  processing: boolean;
  retrying: boolean;
  /** Being deleted: still shown, but nothing can be done with it any more. */
  removing: boolean;
  onToggleVersions: () => void;
  onNewVersion: (file: globalThis.File) => void;
  onProcessNow: () => void;
  onRetry: () => void;
  onDelete: () => void;
};

/** One source in the list on /upload: what it is, where indexing stands, and what can be done with it. */
export function SourceItem({
  file,
  versionsOpen,
  versions,
  uploadBusy,
  versionUploading,
  processing,
  retrying,
  removing,
  onToggleVersions,
  onNewVersion,
  onProcessNow,
  onRetry,
  onDelete,
}: SourceItemProps) {
  const copy = STATUS_COPY[removing ? "removing" : file.status] ?? STATUS_COPY.ready;
  const canProcessNow = file.status === "queued" || file.status === "retrying";
  return (
    <li inert={removing} className="flex items-start gap-3 py-4 transition-opacity duration-150 inert:opacity-60">
      <div className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-md border border-border bg-paper">
        {getFileIcon(file.type, file.name)}
      </div>

      <div className="min-w-0 flex-1">
        <Link
          href={`/files/${file.id}`}
          title={file.name}
          className="block truncate text-[15px] font-medium text-foreground underline-offset-4 hover:underline"
        >
          {file.name}
        </Link>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-muted-foreground">
          <span>{formatFileSize(file.size)}</span>
          <span>{formatDate(file.createdAt)}</span>
          <span className={`stamp ${copy.tone}`} title={copy.description}>
            {copy.label}
          </span>
        </div>
        {file.status !== "ready" && file.status !== "failed" && (
          <p className="mt-1 text-xs leading-5 text-muted-foreground">{copy.description}</p>
        )}
        {file.status === "failed" && file.processingError && (
          <p className="mt-1 break-words text-xs leading-5 text-bad">{file.processingError}</p>
        )}
        <SourceIngestStatus
          status={file.status}
          stage={file.jobStage}
          attempts={file.jobAttempts}
          errorCode={file.jobErrorCode}
          lastError={file.jobLastError}
          embeddedChunks={file.jobEmbeddedChunks}
          expectedChunks={file.jobExpectedChunks}
          retrying={retrying}
          onRetry={file.hasOriginal ? onRetry : undefined}
        />
        {file.status === "ready" && <ReuploadNote reuploadRequiredAt={file.reuploadRequiredAt} />}
        <ReadingNotes warnings={file.warnings} />

        {(file.activeVersionId || canProcessNow) && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
            {file.activeVersionId && (
              <button
                type="button"
                className="relative flex min-h-8 items-center gap-1 text-xs text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground"
                onClick={onToggleVersions}
                aria-expanded={versionsOpen}
              >
                <History className="size-3" aria-hidden="true" />
                {versionsOpen ? "Hide versions" : "Versions"}
              </button>
            )}
            {file.activeVersionId && file.status === "ready" && (
              <UploadNewVersionButton onFile={onNewVersion} busy={versionUploading} disabled={uploadBusy} />
            )}
            {canProcessNow && (
              <button
                type="button"
                className="relative flex min-h-8 items-center gap-1 text-xs text-muted-foreground before:absolute before:-inset-1.5 before:content-[''] hover:text-foreground disabled:opacity-60"
                onClick={onProcessNow}
                disabled={processing}
              >
                {processing ? (
                  <Loader2 className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                ) : (
                  <RefreshCw className="size-3" aria-hidden="true" />
                )}
                Process now
              </button>
            )}
          </div>
        )}
        {versionsOpen && versions}
      </div>

      <ConfirmDelete tone="page" label={`Remove ${file.name}`} onConfirm={onDelete} />
    </li>
  );
}
