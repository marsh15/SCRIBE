"use client";

import Link from "next/link";
import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, UploadCloud, X } from "lucide-react";
import { getSourceVersions, retrySource } from "@/app/files/actions";
import { SourceItem } from "./source-item";
import { ConfirmDeleteAll } from "@/components/confirm-delete";
import { SourceVersionHistory } from "@/components/source-version-history";
import { isIndexing, useSources, type SourceRow } from "@/components/sources-context";
import { ThreePaneLayout } from "@/components/three-pane-layout";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useSourceUpload } from "@/hooks/useSourceUpload";
import { describeIntake, processSourceNow } from "@/lib/ingestion/intake-client";
import type { SourceVersionView } from "@/lib/ingestion/source-version-state";
import { cn } from "@/lib/utils";

/** Version history of the one open Source. Responses are keyed by `sourceId`, so a late answer for another Source is dropped. */
type VersionsPanel = {
  sourceId: number;
  versions: SourceVersionView[];
  status: "loading" | "ready" | "error";
  error: string | null;
};

const NO_VERSIONS: SourceVersionView[] = [];
const UPLOAD_TAB = { label: "Upload", icon: UploadCloud };

type Notice = { type: "error" | "success" | "warning"; title: string; text: string; canAsk?: boolean };

/** The files added since the last notice was dismissed: the sources they became, and the ones that were refused. */
type Batch = { sourceIds: number[]; refused: { name: string; error: string }[] };
const EMPTY_BATCH: Batch = { sourceIds: [], refused: [] };

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** Read from the source list itself, so it stays true while indexing goes on. */
function describeBatch({ sourceIds, refused }: Batch, files: SourceRow[]): Notice | null {
  if (refused.length > 0) {
    return {
      type: "error",
      title: refused.length === 1 ? `${refused[0].name} was not added` : `${count(refused.length, "file")} were not added`,
      text: refused.map(({ name, error }) => (refused.length === 1 ? error : `${name}: ${error}`)).join("\n"),
    };
  }
  const added = files.filter((file) => sourceIds.includes(file.id));
  if (added.length === 0) return null;
  const failed = added.filter((file) => file.status === "failed");
  if (failed.length > 0) {
    return {
      type: "error",
      title: failed.length === 1 ? `${failed[0].name} could not be indexed` : `${count(failed.length, "source")} could not be indexed`,
      text: "The reason is shown on the source below. Retry it, or add a corrected file.",
    };
  }
  const waiting = added.filter((file) => isIndexing(file.status));
  if (waiting.length > 0) {
    return {
      type: "success",
      title: waiting.length === 1 ? `Indexing ${waiting[0].name}` : `Indexing ${count(waiting.length, "source")}`,
      text: "You can leave this page. Answers can cite a source as soon as it shows Ready.",
    };
  }
  return {
    type: "success",
    title: added.length === 1 ? `${added[0].name} is ready` : `${count(added.length, "source")} are ready`,
    text: added.length === 1 ? "Answers can cite it now." : "Answers can cite them now.",
    canAsk: true,
  };
}

export function UploadPage() {
  return (
    <ThreePaneLayout mainTab={UPLOAD_TAB}>
      <SourcesPane />
    </ThreePaneLayout>
  );
}

function SourcesPane() {
  const { files, loaded, error: loadError, removing, refresh, remove } = useSources();
  const [batch, setBatch] = useState(EMPTY_BATCH);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [processingId, setProcessingId] = useState<number | null>(null);
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [versionUploadId, setVersionUploadId] = useState<number | null>(null);
  const [versionsPanel, setVersionsPanel] = useState<VersionsPanel | null>(null);
  const versionsRequest = useRef(0);
  const { state: transfer, uploadSource, uploadNewVersion } = useSourceUpload();

  // Files wait here while one is uploading, so more can be added at any time.
  const queue = useRef<File[]>([]);
  const [uploading, setUploading] = useState<{ name: string; waiting: number } | null>(null);
  const running = useRef(false);

  const versionsOpenId = versionsPanel?.sourceId ?? null;
  const versions = versionsPanel?.versions ?? NO_VERSIONS;
  const shown = notice ?? describeBatch(batch, files);
  const anyReady = files.some((file) => file.status === "ready");
  const removable = files.filter((file) => !removing.has(file.id));

  function clearNotices() {
    setNotice(null);
    setBatch(EMPTY_BATCH);
  }

  async function addFiles(added: File[]) {
    if (added.length === 0) return;
    if (!running.current) clearNotices();
    queue.current.push(...added);
    setUploading((current) => current && { ...current, waiting: queue.current.length });
    if (running.current) return;
    running.current = true;
    for (let file = queue.current.shift(); file; file = queue.current.shift()) {
      const { name } = file;
      setUploading({ name, waiting: queue.current.length });
      const result = await uploadSource(file);
      if (result.success) {
        setBatch((current) => ({ ...current, sourceIds: [...current.sourceIds, result.sourceId] }));
      } else {
        // The limit applies to every file behind this one too, so do not spend a request on each.
        const skipped = result.rateLimited ? queue.current.splice(0) : [];
        const refused = [name, ...skipped.map((next) => next.name)].map((refusedName) => ({ name: refusedName, error: result.error }));
        setBatch((current) => ({ ...current, refused: [...current.refused, ...refused] }));
      }
      await refresh();
    }
    running.current = false;
    setUploading(null);
  }

  const fetchVersions = useCallback(async (sourceId: number) => {
    const mine = ++versionsRequest.current;
    const result = await getSourceVersions(sourceId).catch(() => ({ ok: false as const, error: "Could not load the version history." }));
    if (mine !== versionsRequest.current) return;
    setVersionsPanel((panel) => {
      if (!panel || panel.sourceId !== sourceId) return panel;
      return result.ok
        ? { sourceId, versions: result.data, status: "ready", error: null }
        : { ...panel, status: "error", error: result.error };
    });
  }, []);

  // Keep the open version history fresh while any version is still on its way to becoming searchable.
  useEffect(() => {
    if (versionsOpenId === null) return;
    const inFlight = versions.some((v) => ["uploading", "queued", "building", "retrying"].includes(v.state));
    if (!inFlight) return;
    const interval = setInterval(() => void fetchVersions(versionsOpenId), 5000);
    return () => clearInterval(interval);
  }, [versionsOpenId, versions, fetchVersions]);

  function openVersions(sourceId: number) {
    setVersionsPanel((panel) => (panel?.sourceId === sourceId ? { ...panel, status: "loading", error: null } : { sourceId, versions: [], status: "loading", error: null }));
    void fetchVersions(sourceId);
  }

  function toggleVersions(sourceId: number) {
    if (versionsOpenId !== sourceId) return openVersions(sourceId);
    // Invalidate any in-flight request so it cannot fill the closed panel.
    versionsRequest.current += 1;
    setVersionsPanel(null);
  }

  async function handleNewVersion(sourceId: number, file: File) {
    clearNotices();
    setVersionUploadId(sourceId);
    const result = await uploadNewVersion(sourceId, file);
    setVersionUploadId(null);
    if (result.success) {
      setNotice({
        type: "success",
        title: `Version ${result.versionNumber} uploaded`,
        text: "The current version stays searchable until the new one is indexed.",
      });
      openVersions(sourceId);
    } else {
      setNotice({ type: "error", title: "The new version was not added", text: result.error });
    }
    await refresh();
  }

  async function handleDelete(ids: number[]) {
    clearNotices();
    const names = new Map(files.map((file) => [file.id, file.name]));
    const refused = await remove(ids);
    if (refused.length === 0) return;
    setNotice({
      type: "error",
      title: refused.length === 1 ? `${names.get(refused[0])} was not removed` : `${count(refused.length, "source")} were not removed`,
      text: `Removed ${ids.length - refused.length} of ${ids.length}. What could not be removed is still listed; try again.`,
    });
  }

  async function handleProcessNow(id: number) {
    clearNotices();
    setProcessingId(id);
    try {
      const { status, message } = describeIntake(await processSourceNow(id));
      setNotice(
        status === "failed"
          ? { type: "error", title: "Indexing failed", text: message }
          : status === "retrying"
            ? { type: "warning", title: "Indexing needs attention", text: message }
            : status === "queued"
              ? { type: "success", title: "Still waiting", text: "No queued work was ready yet. Scribe will keep checking." }
              : { type: "success", title: status === "ready" ? "Source ready" : "Indexing started", text: message },
      );
    } catch (error) {
      setNotice({ type: "error", title: "Indexing did not start", text: error instanceof Error ? error.message : "Try again in a moment." });
    }
    await refresh();
    setProcessingId(null);
  }

  async function handleRetry(id: number) {
    clearNotices();
    setRetryingId(id);
    const result = await retrySource(id).catch(() => ({ success: false, error: undefined }));
    if (!result.success) setNotice({ type: "error", title: "The retry did not start", text: result.error ?? "Could not retry this Source" });
    await refresh();
    setRetryingId(null);
  }

  // The whole window takes the drop: a file let go beside the box would otherwise make the browser leave Scribe to open it.
  const [isDragging, setIsDragging] = useState(false);
  const takeFiles = useEffectEvent((dropped: File[]) => void addFiles(dropped));
  useEffect(() => {
    const hasFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
    const onDragOver = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(true);
    };
    const onDragLeave = (event: DragEvent) => {
      if (event.relatedTarget === null) setIsDragging(false);
    };
    const onDrop = (event: DragEvent) => {
      if (!hasFiles(event)) return;
      event.preventDefault();
      setIsDragging(false);
      takeFiles([...(event.dataTransfer?.files ?? [])]);
    };
    window.addEventListener("dragover", onDragOver);
    window.addEventListener("dragleave", onDragLeave);
    window.addEventListener("drop", onDrop);
    return () => {
      window.removeEventListener("dragover", onDragOver);
      window.removeEventListener("dragleave", onDragLeave);
      window.removeEventListener("drop", onDrop);
    };
  }, []);

  return (
    <div className="flex h-full flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-5 sm:px-8">
        <h1 className="text-sm font-semibold">Sources</h1>
        {files.length > 0 && (
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <span>{count(files.length, "source")}</span>
            {anyReady && (
              <Link href="/chat" className="inline-flex min-h-11 items-center font-medium text-foreground underline decoration-rule underline-offset-4 hover:decoration-foreground">
                Ask a question
              </Link>
            )}
          </div>
        )}
      </header>

      <div className="flex-1 overflow-y-auto px-5 sm:px-8">
        <div className="mx-auto max-w-[44rem] space-y-12 py-10">
          <section>
            <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.022em]">Add sources</h2>
            <p className="mt-2 max-w-[56ch] text-[15px] leading-7 text-muted-foreground">
              Answers can only cite what is here. Each file is read and indexed in the background; you can ask questions as soon
              as it shows Ready.
            </p>

            <Dropzone
              dragging={isDragging}
              uploading={uploading && { ...uploading, progress: transfer.status === "uploading" ? transfer.progress : null }}
              onFiles={(added) => void addFiles(added)}
            />

            {shown && (
              <Alert
                role={shown.type === "error" ? "alert" : "status"}
                variant={shown.type === "error" ? "destructive" : "default"}
                className={cn(
                  "mt-4 rounded-md pr-12",
                  shown.type === "success" && "border-ok/40 bg-ok/5",
                  shown.type === "warning" && "border-warn/40 bg-warn/5",
                )}
              >
                {shown.type === "success" ? (
                  <CheckCircle2 className="text-ok!" aria-hidden="true" />
                ) : (
                  <AlertCircle aria-hidden="true" />
                )}
                <AlertTitle className="line-clamp-none break-words font-semibold">{shown.title}</AlertTitle>
                <AlertDescription className="whitespace-pre-line break-words">
                  {shown.text}
                  {shown.canAsk && (
                    <Link href="/chat" className="inline-flex min-h-8 items-center font-medium text-foreground underline underline-offset-4">
                      Ask a question
                    </Link>
                  )}
                </AlertDescription>
                <button
                  type="button"
                  onClick={clearNotices}
                  className="absolute right-1 top-1 grid size-11 place-items-center rounded-sm text-muted-foreground transition-colors hover:text-foreground"
                  aria-label="Dismiss message"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </Alert>
            )}
          </section>

          {loadError && (
            <Alert variant="destructive" className="rounded-md">
              <AlertCircle aria-hidden="true" />
              <AlertTitle className="font-semibold">Could not refresh your sources</AlertTitle>
              <AlertDescription>
                {loadError}
                {files.length > 0 ? " The list below may be out of date." : ""}
                <Button variant="outline" size="sm" className="mt-2 min-h-11 rounded-md px-4 text-xs" onClick={() => void refresh()}>
                  Try again
                </Button>
              </AlertDescription>
            </Alert>
          )}

          {files.length > 0 && (
            <section aria-labelledby="your-sources">
              <div className="mb-4 flex items-center justify-between">
                <h2 id="your-sources" className="text-sm font-semibold">Your sources</h2>
                {removable.length > 1 && (
                  <ConfirmDeleteAll tone="page" count={removable.length} onConfirm={() => void handleDelete(removable.map((file) => file.id))} />
                )}
              </div>
              <ul className="divide-y divide-border border-y border-border">
                {files.map((file) => (
                  <SourceItem
                    key={file.id}
                    file={file}
                    versionsOpen={versionsOpenId === file.id}
                    versions={
                      <SourceVersionHistory
                        versions={versions}
                        loading={versionsPanel?.status === "loading"}
                        error={versionsPanel?.error}
                        onRetry={() => openVersions(file.id)}
                      />
                    }
                    uploadBusy={uploading !== null || versionUploadId !== null}
                    versionUploading={versionUploadId === file.id}
                    processing={processingId === file.id}
                    retrying={retryingId === file.id}
                    removing={removing.has(file.id)}
                    onToggleVersions={() => toggleVersions(file.id)}
                    onNewVersion={(chosen) => void handleNewVersion(file.id, chosen)}
                    onProcessNow={() => void handleProcessNow(file.id)}
                    onRetry={() => void handleRetry(file.id)}
                    onDelete={() => void handleDelete([file.id])}
                  />
                ))}
              </ul>
            </section>
          )}

          {files.length === 0 && loaded && !loadError && !uploading && (
            <section className="border-t border-border pt-8">
              <p className="text-sm font-semibold">No sources yet</p>
              <p className="mt-1 text-sm text-muted-foreground">Add a document above to make the first cited answer possible.</p>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function Dropzone({
  dragging,
  uploading,
  onFiles,
}: {
  dragging: boolean;
  /** The file being sent. `progress` is null until the server has reserved a place for it. */
  uploading: { name: string; waiting: number; progress: number | null } | null;
  onFiles: (files: File[]) => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div
      className={cn(
        "mt-6 rounded-lg border border-dashed p-8 text-center transition-[border-color,background-color] duration-200 sm:p-10",
        dragging ? "border-foreground bg-paper" : "border-rule bg-paper/60",
      )}
    >
      <input
        ref={input}
        type="file"
        multiple
        accept=".pdf,.txt,.md,.csv,.docx"
        aria-label="Files to add"
        tabIndex={-1}
        className="sr-only"
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          // Cleared at once: picking the same file again would otherwise not fire a change.
          event.target.value = "";
          onFiles(chosen);
        }}
      />
      {uploading ? (
        <div role="status" className="flex flex-col items-center gap-3 py-2">
          <Loader2 className="size-6 animate-spin text-foreground motion-reduce:animate-none" aria-hidden="true" />
          <p className="max-w-full break-words text-sm font-medium">Uploading {uploading.name}</p>
          <div
            className="h-1 w-56 max-w-full overflow-hidden rounded-full bg-border"
            role="progressbar"
            aria-label={`Upload of ${uploading.name}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={uploading.progress ?? undefined}
          >
            <div className="h-full rounded-full bg-foreground transition-[width] duration-200" style={{ width: `${uploading.progress ?? 0}%` }} />
          </div>
          <p className="text-xs text-muted-foreground">
            {uploading.waiting > 0 ? `${count(uploading.waiting, "more file")} waiting` : "Keep this page open until the upload finishes"}
          </p>
        </div>
      ) : (
        <div className="grid justify-items-center gap-3 py-2">
          <span className="grid size-12 place-items-center rounded-md border border-border bg-background" aria-hidden="true">
            <UploadCloud className="size-5 text-muted-foreground" />
          </span>
          <p className="text-[15px]">Drop files anywhere on this page</p>
          <p className="font-mono text-[11px] text-muted-foreground">PDF · DOCX · MD · TXT · CSV</p>
        </div>
      )}
      <Button type="button" variant="outline" className="mt-4 min-h-11 rounded-md px-4 text-sm" onClick={() => input.current?.click()}>
        {uploading ? "Add more files" : "Choose files"}
      </Button>
      <p className="mx-auto mt-4 max-w-sm text-xs leading-5 text-muted-foreground">
        Private by default. Originals go to private storage and are indexed in the background.
      </p>
    </div>
  );
}
