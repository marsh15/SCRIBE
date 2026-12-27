"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { ConfirmDelete } from "@/components/confirm-delete";
import { useFlag } from "@/components/source-flag";
import { ReadingNotes, ReuploadNote, SourceIngestStatus } from "@/components/source-ingest-status";
import type { SourceRow } from "@/components/sources-context";
import { UploadNewVersionButton } from "@/components/source-version-history";
import { Button } from "@/components/ui/button";
import { dayAndTime, fileSize } from "@/lib/format";
import { cn } from "@/lib/utils";

const STATUS_COPY: Record<string, { label: string; description: string }> = {
  uploading: { label: "Uploading", description: "Waiting for the private upload to finish." },
  queued: { label: "Queued", description: "Waiting to be indexed. This starts by itself." },
  processing: { label: "Indexing", description: "Being read and indexed." },
  retrying: { label: "Retrying", description: "An attempt failed. Scribe will try again by itself." },
  failed: { label: "Failed", description: "Indexing stopped." },
  ready: { label: "Ready", description: "Searchable and ready to cite." },
  removing: { label: "Removing", description: "Being deleted." },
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
  const status = removing ? "removing" : file.status;
  const copy = STATUS_COPY[status] ?? STATUS_COPY.ready;
  const canProcessNow = file.status === "queued" || file.status === "retrying";
  const flag = useFlag()(file.id);
  return (
    <li
      inert={removing}
      data-flag={status === "ready" ? flag : 0}
      data-source={file.id}
      className="relative py-3.5 pl-5 pr-2 transition-opacity duration-150 inert:opacity-55 sm:pl-7 sm:pr-4"
    >
      <span className="source-flag source-flag-out" aria-hidden="true" />
      {/* On a phone the actions stand in a line of their own, under the name. */}
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-1 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
        <div className="min-w-0">
          <Link href={`/files/${file.id}`} title={file.name} className="block truncate text-base font-semibold underline-offset-4 hover:underline">
            {file.name}
          </Link>
          <p className="text-quiet">
            <span title={copy.description} className={cn(status !== "ready" && "font-medium", status === "failed" ? "text-red" : status !== "ready" && "text-print")}>
              {copy.label}
            </span>
            , {fileSize(file.size)}, added {dayAndTime(file.createdAt)}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-1 empty:hidden max-sm:order-last max-sm:col-span-full max-sm:-ml-2.5 max-sm:mt-1">
          {canProcessNow && (
            <Button type="button" variant="secondary" size="sm" className="max-sm:ml-2.5" onClick={onProcessNow} disabled={processing}>
              {processing ? "Starting…" : "Process now"}
            </Button>
          )}
          {file.activeVersionId && file.status === "ready" && <UploadNewVersionButton onFile={onNewVersion} busy={versionUploading} disabled={uploadBusy} />}
          {file.activeVersionId && (
            <Button type="button" variant="link" size="sm" className="font-medium" onClick={onToggleVersions} aria-expanded={versionsOpen}>
              {versionsOpen ? "Hide versions" : "Versions"}
            </Button>
          )}
        </div>
        <ConfirmDelete always label={`Remove ${file.name}`} onConfirm={onDelete} />
      </div>

      {file.status !== "ready" && file.status !== "failed" && <p className="text-quiet">{copy.description}</p>}
      {file.status === "failed" && file.processingError && <p className="max-w-[60ch] text-red [overflow-wrap:anywhere]">{file.processingError}</p>}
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
      {versionsOpen && versions}
    </li>
  );
}
