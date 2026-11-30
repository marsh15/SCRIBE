"use client";

import { useState, useCallback, useRef, useEffect } from "react";
import { getFiles, deleteFile, retrySource, getSourceVersions } from "@/app/files/actions";
import { ReuploadNote, SourceIngestStatus } from "@/components/source-ingest-status";
import { SourceVersionHistory, UploadNewVersionButton } from "@/components/source-version-history";
import type { SourceVersionView } from "@/lib/ingestion/source-version-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Loader2,
  UploadCloud,
  FileText,
  File,
  FileSpreadsheet,
  FileArchive,
  Trash2,
  CheckCircle2,
  AlertCircle,
  X,
  RefreshCw,
  History,
} from "lucide-react";
import { ThreePaneLayout } from "@/components/three-pane-layout";
import { useSourceUpload } from "@/hooks/useSourceUpload";

function getFileIcon(type: string, name: string) {
  const ext = name.split(".").pop()?.toLowerCase();
  if (type === "application/pdf" || ext === "pdf")
    return <FileText className="size-4 text-muted-foreground" />;
  if (type === "text/csv" || ext === "csv")
    return <FileSpreadsheet className="size-4 text-muted-foreground" />;
  if (ext === "docx" || ext === "doc")
    return <File className="size-4 text-muted-foreground" />;
  if (ext === "md" || ext === "txt")
    return <FileText className="size-4 text-muted-foreground" />;
  return <FileArchive className="w-4 h-4 text-muted-foreground" />;
}

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(dateStr: string) {
  return new Date(dateStr).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getStatusCopy(status: string) {
  switch (status) {
    case "uploading":
      return {
        label: "Uploading",
        tone: "text-muted-foreground",
        description: "Waiting for the private upload to complete.",
      };
    case "queued":
      return {
        label: "Queued",
        tone: "text-muted-foreground",
        description: "Ready for indexing. You can start it now.",
      };
    case "processing":
      return {
        label: "Indexing",
        tone: "text-foreground",
        description: "Extracting text, chunking, and embedding.",
      };
    case "retrying":
      return {
        label: "Retrying",
        tone: "text-warn",
        description: "A previous attempt failed. Scribe will try again.",
      };
    case "failed":
      return {
        label: "Failed",
        tone: "text-bad",
        description: "Indexing stopped. Check the error below.",
      };
    default:
      return {
        label: "Ready",
        tone: "text-ok",
        description: "Available for retrieval and citation.",
      };
  }
}

export default function DocumentUpload() {
  const [isDragging, setIsDragging] = useState(false);
  const [message, setMessage] = useState<{
    type: "error" | "success";
    text: string;
  } | null>(null);
  const [files, setFiles] = useState<any[]>([]);
  const [deletingId, setDeletingId] = useState<number | null>(null);
  const [processingNowId, setProcessingNowId] = useState<number | null>(null);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [versionsOpenId, setVersionsOpenId] = useState<number | null>(null);
  const [versions, setVersions] = useState<SourceVersionView[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionUploadId, setVersionUploadId] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const {
    state: sourceUpload,
    uploadSource,
    uploadNewVersion,
    processSourceNow,
    reset: resetUpload,
  } = useSourceUpload();
  const isUploading = sourceUpload.status === "reserving" || sourceUpload.status === "uploading";
  const hasPendingIngestion = isUploading || files.some((file) =>
    ["uploading", "queued", "processing", "retrying"].includes(file.status)
  );

  const fetchFiles = useCallback(async () => {
    const data = await getFiles();
    setFiles(data);
  }, []);

  useEffect(() => {
    fetchFiles();
  }, [fetchFiles]);

  const fetchVersions = useCallback(async (sourceId: number) => {
    setVersions(await getSourceVersions(sourceId));
  }, []);

  // keep the open version history fresh while any version is still on its way to becoming searchable
  useEffect(() => {
    if (versionsOpenId === null) return;
    const inFlight = versions.some((v) => ["uploading", "queued", "building", "retrying"].includes(v.state));
    if (!inFlight) return;
    const interval = setInterval(() => {
      fetchVersions(versionsOpenId).catch(() => {
        // noop
      });
    }, 5000);
    return () => clearInterval(interval);
  }, [versionsOpenId, versions, fetchVersions]);

  const toggleVersions = async (sourceId: number) => {
    if (versionsOpenId === sourceId) {
      setVersionsOpenId(null);
      return;
    }
    setVersionsOpenId(sourceId);
    setVersions([]);
    setVersionsLoading(true);
    await fetchVersions(sourceId);
    setVersionsLoading(false);
  };

  const handleNewVersion = async (sourceId: number, file: File) => {
    setMessage(null);
    setVersionUploadId(sourceId);
    const result = await uploadNewVersion(sourceId, file);
    setVersionUploadId(null);
    if (result.success) {
      setMessage({
        type: "success",
        text: `Version ${result.versionNumber} uploaded. The current version stays searchable until it is indexed.`,
      });
      setVersionsOpenId(sourceId);
      await fetchVersions(sourceId);
    } else {
      setMessage({ type: "error", text: result.error });
    }
    await fetchFiles();
  };

  useEffect(() => {
    const hasPending = files.some((file) =>
      ["uploading", "queued", "processing", "retrying"].includes(file.status)
    );
    if (!hasPending) return;

    const interval = setInterval(() => {
      fetchFiles().catch(() => {
        // noop
      });
    }, 5000);

    return () => clearInterval(interval);
  }, [files, fetchFiles]);

  const processFile = async (file: File) => {
    setMessage(null);
    resetUpload();
    const result = await uploadSource(file);
    if (result.success) {
      setMessage({
        type: "success",
        text:
          result.status === "ready"
            ? "Source indexed and ready to cite."
            : result.status === "processing"
              ? "Source uploaded securely. Indexing has started."
              : "Source uploaded securely and queued for indexing.",
      });
      if (fileInputRef.current) fileInputRef.current.value = "";
      await fetchFiles();
    } else {
      setMessage({ type: "error", text: result.error });
      await fetchFiles();
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processFile(file);
  };

  const handleDeleteFile = async (id: number) => {
    setDeletingId(id);
    await deleteFile(id);
    await fetchFiles();
    setDeletingId(null);
  };

  const handleProcessNow = async (id: number) => {
    setProcessingNowId(id);
    setMessage(null);
    try {
      const result = await processSourceNow(id);
      await fetchFiles();
      setMessage({
        type: "success",
        text:
          (result.ready ?? 0) > 0
            ? "Source indexed and ready to cite."
            : (result.claimed ?? 0) > 0
              ? "Indexing started. The Source list will refresh while it finishes."
              : "No queued work was ready yet. Scribe will keep checking.",
      });
    } catch (error) {
      setMessage({
        type: "error",
        text: error instanceof Error ? error.message : "Could not start indexing",
      });
    } finally {
      setProcessingNowId(null);
    }
  };

  const handleRetry = async (id: number) => {
    setRetryingId(id);
    setMessage(null);
    const result = await retrySource(id);
    if (!result.success) setMessage({ type: "error", text: result.error ?? "Could not retry this Source" });
    await fetchFiles();
    setRetryingId(null);
  };

  const handleClearAll = async () => {
    if (
      !confirm(
        "Delete ALL files from your knowledge base?\nThis will remove all documents and their embeddings. This cannot be undone.",
      )
    )
      return;
    for (const file of files) {
      await deleteFile(file.id);
    }
    await fetchFiles();
  };

  return (
    <ThreePaneLayout status={hasPendingIngestion ? "submitted" : "ready"}>
      <div className="flex flex-col h-full relative bg-background">
        {/* Header Bar */}
        <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5 sm:px-8">
          <h1 className="text-sm font-semibold">Sources</h1>
          {files.length > 0 && (
            <span className="text-xs text-muted-foreground">
              {files.length} source{files.length !== 1 ? "s" : ""}
            </span>
          )}
        </header>

        {/* Main Content */}
        <div className="flex-1 overflow-y-auto px-5 sm:px-8">
          <div className="mx-auto max-w-[44rem] space-y-12 py-10">
            <section>
              <div className="mb-6">
                <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.022em]">Add a source</h2>
                <p className="mt-2 max-w-[56ch] text-[15px] leading-7 text-muted-foreground">
                  Answers can only cite what is here. Each file is read and indexed in the background; you can ask
                  questions as soon as it shows Ready.
                </p>
              </div>

              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                onClick={() => !isUploading && fileInputRef.current?.click()}
                onKeyDown={(event) => {
                  if (!isUploading && (event.key === "Enter" || event.key === " ")) {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                role="button"
                tabIndex={isUploading ? -1 : 0}
                aria-disabled={isUploading}
                aria-label="Upload a Source document"
                className={`
                                    relative cursor-pointer rounded-lg border border-dashed p-8 text-center transition-[border-color,background-color] duration-200 sm:p-10
                                    ${isDragging
                    ? "border-foreground bg-paper"
                    : "border-rule bg-paper/60 hover:border-foreground/60 hover:bg-paper"
                  }
                                    ${isUploading ? "pointer-events-none opacity-60" : ""}
                                `}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".pdf,.txt,.md,.csv,.docx"
                  onChange={handleFileUpload}
                  onClick={(e) => e.stopPropagation()}
                  disabled={isUploading}
                  className="hidden"
                />

                {isUploading ? (
                  <div className="flex flex-col items-center gap-4 py-4">
                    <Loader2 className="size-6 animate-spin text-foreground" />
                    <div>
                      <p className="text-sm font-medium text-foreground">
                        {sourceUpload.status === "reserving"
                          ? "Reserving private upload"
                          : `Uploading Source, ${sourceUpload.progress}%`}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        Private upload, then indexing in the background
                      </p>
                    </div>
                    <div
                      className="h-1 w-56 overflow-hidden rounded-full bg-border"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={
                        sourceUpload.status === "reserving" ? 20 : sourceUpload.progress
                      }
                    >
                      <div
                        className={`h-full rounded-full bg-foreground transition-[width] duration-500 ${sourceUpload.status === "reserving" ? "animate-pulse" : ""}`}
                        style={{
                          width: sourceUpload.status === "reserving"
                            ? "20%"
                            : `${sourceUpload.progress}%`,
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-3 py-4">
                    <div
                      className={`
                        grid size-12 place-items-center rounded-md border transition-colors
                        ${isDragging ? "border-foreground bg-background" : "border-border bg-background"}
                      `}
                    >
                      <UploadCloud
                        className={`size-5 transition-colors ${isDragging ? "text-foreground" : "text-muted-foreground"}`}
                      />
                    </div>
                    <div>
                      <p className="text-[15px] text-foreground">
                        <span className="font-semibold underline decoration-rule underline-offset-4">Choose a file</span>{" "}
                        or drop it here
                      </p>
                      <p className="mt-2 font-mono text-[11px] text-muted-foreground">PDF · DOCX · MD · TXT · CSV</p>
                      <p className="mx-auto mt-4 max-w-sm text-xs leading-5 text-muted-foreground">
                        Private by default. Originals go to private storage and are indexed in the background.
                      </p>
                    </div>
                  </div>
                )}
              </div>

              {/* Status Messages */}
              {message && (
                <div className="mt-4 animate-in fade-in slide-in-from-bottom-2 duration-300">
                  <Alert
                    variant={
                      message.type === "error" ? "destructive" : "default"
                    }
                    className={`relative rounded-md border ${message.type === "success" ? "border-ok/40 bg-ok/5" : ""}`}
                  >
                    <div className="flex items-start gap-2 w-full">
                      {message.type === "success" ? (
                        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-ok" />
                      ) : (
                        <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                      )}
                      <div className="flex-1 min-w-0">
                        <AlertTitle className="text-sm font-semibold">
                          {message.type === "error"
                            ? "Source intake error"
                            : "Source queued"}
                        </AlertTitle>
                        <AlertDescription className="font-sans text-sm mt-1 break-words">
                          {message.text}
                        </AlertDescription>
                      </div>
                      <button
                        onClick={() => setMessage(null)}
                        className="-m-2 grid size-9 shrink-0 place-items-center rounded-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        aria-label="Dismiss upload message"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </Alert>
                </div>
              )}
            </section>

            {/* Indexed Documents List */}
            {files.length > 0 && (
              <section className="animate-in fade-in duration-300">
                <div className="flex items-center justify-between mb-4">
                  <h2 className="text-sm font-semibold">Your sources</h2>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-9 rounded-sm text-xs text-muted-foreground hover:bg-bad/10 hover:text-bad"
                    onClick={handleClearAll}
                  >
                    <Trash2 className="mr-1.5 size-3.5" />
                    Remove all
                  </Button>
                </div>

                <div className="divide-y divide-border border-y border-border">
                  {files.map((file) => {
                    const isDeleting = deletingId === file.id;
                    const status = file.status || "ready";
                    const statusCopy = getStatusCopy(status);
                    const canProcessNow = ["queued", "retrying"].includes(status);
                    return (
                      <div
                        key={file.id}
                        className={`
                                                    group flex items-start gap-3 py-4 transition-opacity
                                                    ${isDeleting ? "opacity-40" : ""}
                                                `}
                      >
                        {/* File Icon */}
                        <div className="mt-0.5 grid size-9 shrink-0 place-items-center rounded-md border border-border bg-paper">
                          {getFileIcon(file.type, file.name)}
                        </div>

                        {/* File Info */}
                        <div className="flex-1 min-w-0">
                          <p className="truncate text-[15px] font-medium text-foreground" title={file.name}>
                            {file.name}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {formatFileSize(file.size)}
                            </span>
                            <span className="font-mono text-[11px] text-muted-foreground">
                              {formatDate(file.createdAt)}
                            </span>
                            <span
                              className={`stamp ${statusCopy.tone}`}
                              title={statusCopy.description}
                            >
                              {statusCopy.label}
                            </span>
                          </div>
                          {status !== "ready" && status !== "failed" && (
                            <p className="mt-1 truncate text-xs text-muted-foreground">
                              {statusCopy.description}
                            </p>
                          )}
                          {status === "failed" && file.processingError && (
                            <p className="mt-1 truncate font-mono text-[11px] text-bad">
                              {file.processingError}
                            </p>
                          )}
                          <SourceIngestStatus
                            status={status}
                            stage={file.jobStage}
                            attempts={file.jobAttempts}
                            errorCode={file.jobErrorCode}
                            lastError={file.jobLastError}
                            embeddedChunks={file.jobEmbeddedChunks}
                            expectedChunks={file.jobExpectedChunks}
                            retrying={retryingId === file.id}
                            onRetry={() => handleRetry(file.id)}
                          />
                          {status === "ready" && <ReuploadNote reuploadRequiredAt={file.reuploadRequiredAt} />}
                          {file.activeVersionId && (
                            <button
                              type="button"
                              className="mt-1 flex min-h-8 items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                              onClick={() => toggleVersions(file.id)}
                              aria-expanded={versionsOpenId === file.id}
                            >
                              <History className="h-3 w-3" />
                              {versionsOpenId === file.id ? "Hide versions" : "Versions"}
                            </button>
                          )}
                          {versionsOpenId === file.id && (
                            <SourceVersionHistory versions={versions} loading={versionsLoading} />
                          )}
                        </div>

                        {file.activeVersionId && status === "ready" && (
                          <UploadNewVersionButton
                            onFile={(chosen) => handleNewVersion(file.id, chosen)}
                            busy={versionUploadId === file.id}
                            disabled={isDeleting || isUploading || versionUploadId !== null}
                          />
                        )}

                        {canProcessNow && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="h-9 shrink-0 rounded-md px-3 text-xs"
                            onClick={() => handleProcessNow(file.id)}
                            disabled={processingNowId === file.id || isDeleting}
                          >
                            {processingNowId === file.id ? (
                              <Loader2 className="mr-1.5 h-3 w-3 animate-spin" />
                            ) : (
                              <RefreshCw className="mr-1.5 h-3 w-3" />
                            )}
                            Process now
                          </Button>
                        )}

                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-9 rounded-md text-muted-foreground opacity-60 transition-[opacity,background-color] hover:bg-bad/10 hover:text-bad group-hover:opacity-100 focus-visible:opacity-100"
                          onClick={() => handleDeleteFile(file.id)}
                          disabled={isDeleting}
                          title="Remove from knowledge base"
                        >
                          {isDeleting ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Trash2 className="size-4" />
                          )}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {files.length === 0 && !isUploading && (
              <section className="border-t border-border pt-8">
                <p className="text-sm font-semibold">No sources yet</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Add a document above to make the first cited answer possible.
                </p>
              </section>
            )}
          </div>
        </div>
      </div>
    </ThreePaneLayout>
  );
}
