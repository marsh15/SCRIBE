"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowLeft,
  Clock,
  ExternalLink,
  Eye,
  FileText,
  GitBranch,
  HardDrive,
  History,
  Layers,
  ListTree,
  Loader2,
  RefreshCw,
} from "lucide-react";
import {
  getFileWithChunks,
  getSourceChunks,
  getSourceHistory,
  getSourceOverview,
  getSourceStructure,
  getSourceVersionsPage,
  type SourceOverview,
} from "./actions";
import { OriginalPanel } from "./original-panel";
import { retrySource } from "@/app/files/actions";
import { ChunksPanel, HistoryPanel, StructurePanel, VersionsPanel } from "@/components/source-detail-panels";
import { ReadingNotes } from "@/components/source-ingest-status";
import { SourceTabs } from "@/components/source-tabs";
import { useSources } from "@/components/sources-context";
import { ThreePaneLayout } from "@/components/three-pane-layout";
import { Button } from "@/components/ui/button";
import { describeIntake, processSourceNow } from "@/lib/ingestion/intake-client";
import { detectFormat, hasPages } from "@/lib/evidence/open-plan";
import type { ChunkKind } from "@/lib/files/source-detail";

const SOURCE_TAB = { label: "Source", icon: FileText };

function formatFileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(value: string | Date) {
  return new Date(value).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

type StatusCopy = { stamp: string; body?: string; action?: "Process now" | "Retry" };

const STATUS: Record<string, StatusCopy> = {
  uploading: { stamp: "text-muted-foreground", body: "Waiting for the private upload to finish." },
  queued: { stamp: "text-muted-foreground", body: "Waiting to be indexed. This starts by itself.", action: "Process now" },
  processing: { stamp: "text-foreground", body: "Being read and indexed. This page keeps itself up to date." },
  retrying: { stamp: "text-warn", body: "An attempt failed. Scribe will try again by itself.", action: "Process now" },
  failed: { stamp: "text-bad", body: "Indexing stopped. Retry it, or add a corrected file.", action: "Retry" },
  ready: { stamp: "text-ok" },
};

type Detail = Extract<Awaited<ReturnType<typeof getFileWithChunks>>, { file: { id: number } }>;

/** `error: null` means the file does not exist; a string is a load failure that can be retried. */
type LoadState = { status: "loading" } | { status: "ready"; data: Detail } | { status: "error"; error: string | null };

type TabId = "original" | "structure" | "chunks" | "versions" | "history";

const hasOriginal = ({ hasStorageUrl, hasFileData }: Detail) => hasStorageUrl || hasFileData;

/** The unversioned address follows the active version, so name the version: a cached copy is then never the wrong file. */
function originalUrl(detail: Detail) {
  const { file, hasStorageUrl, activeVersionNumber } = detail;
  if (file.status === "uploading" || !hasOriginal(detail)) return null;
  return `/api/files/${file.id}/view${hasStorageUrl && activeVersionNumber ? `?version=${activeVersionNumber}` : ""}`;
}

type Props = {
  sourceId: number;
  /** What the server already loaded. Without it the page loads the source itself. */
  initial?: Detail | null;
};

export default function FileViewer(props: Props) {
  return (
    <ThreePaneLayout mainTab={SOURCE_TAB}>
      <SourcePane {...props} />
    </ThreePaneLayout>
  );
}

function SourcePane({ sourceId, initial = null }: Props) {
  const router = useRouter();
  const { files, refresh } = useSources();
  const row = files.find((entry) => entry.id === sourceId);
  const [load, setLoad] = useState<LoadState>(initial ? { status: "ready", data: initial } : { status: "loading" });
  // Request generation: a slow response from an earlier poll (or an earlier file) must not overwrite a newer one.
  const loadRequest = useRef(0);
  const [notice, setNotice] = useState<{ text: string; failed: boolean } | null>(null);
  const [acting, setActing] = useState(false);
  const [chosenTab, setChosenTab] = useState<TabId | null>(null);
  const [overview, setOverview] = useState<SourceOverview | null>(null);

  const loadFile = useCallback(async () => {
    const generation = ++loadRequest.current;
    const result = await getFileWithChunks(sourceId).catch(() => ({ file: undefined, error: "Could not load this document." }));
    if (generation !== loadRequest.current) return;
    setLoad((current) => {
      if (!result) return { status: "error", error: null };
      if (result.file) return { status: "ready", data: result };
      // A failed background refresh keeps the document that is already on screen; the next poll tries again.
      return current.status === "ready" ? current : { status: "error", error: result.error };
    });
  }, [sourceId]);

  const loadedByServer = initial !== null;
  useEffect(() => {
    if (!loadedByServer) void loadFile();
    return () => {
      loadRequest.current += 1;
    };
  }, [loadFile, loadedByServer]);

  // The shared list is kept up to date while anything is being indexed. When it knows better than this page, load again.
  const current = load.status === "ready" ? load.data.file : null;
  const status = current?.status;
  const outdated = !!row && !!current && (row.status !== current.status || row.activeVersionId !== current.activeVersionId);
  useEffect(() => {
    if (outdated) void loadFile();
  }, [outdated, row, loadFile]);

  useEffect(() => {
    let cancelled = false;
    void getSourceOverview(sourceId).then((result) => {
      if (!cancelled && result.ok) setOverview(result.data);
    });
    return () => {
      cancelled = true;
    };
  }, [sourceId, status, current?.activeVersionId]);

  const loadStructure = useCallback((offset: number) => getSourceStructure(sourceId, { offset }), [sourceId]);
  const makeChunkLoader = useCallback((kind: ChunkKind) => (offset: number) => getSourceChunks(sourceId, { offset, kind }), [sourceId]);
  const loadVersions = useCallback((offset: number) => getSourceVersionsPage(sourceId, { offset }), [sourceId]);
  const loadHistory = useCallback((offset: number) => getSourceHistory(sourceId, { offset }), [sourceId]);

  async function runAction(action: "Process now" | "Retry") {
    setActing(true);
    setNotice(null);
    try {
      if (action === "Retry") {
        const result = await retrySource(sourceId);
        setNotice(result.success ? { text: "Indexing will try again now.", failed: false } : { text: result.error ?? "Could not retry this source.", failed: true });
      } else {
        const outcome = describeIntake(await processSourceNow(sourceId));
        setNotice({ text: outcome.message, failed: outcome.status === "failed" });
      }
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : "Could not start indexing.", failed: true });
    }
    await Promise.all([loadFile(), refresh()]);
    setActing(false);
  }

  if (load.status === "loading") {
    return (
      <div role="status" className="flex h-full flex-col items-center justify-center gap-3 text-sm text-muted-foreground">
        <Loader2 className="size-6 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Loading the source
      </div>
    );
  }

  if (load.status === "error") {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <div role="alert" className="space-y-3 text-center">
          <AlertCircle className="mx-auto size-8 text-bad" aria-hidden="true" />
          <p className="font-semibold">{load.error ? "This source could not be loaded" : "This source no longer exists"}</p>
          {load.error && <p className="max-w-md text-sm text-muted-foreground">{load.error}</p>}
          <div className="flex justify-center gap-2">
            {load.error && (
              <Button
                variant="secondary"
                className="min-h-11"
                onClick={() => {
                  setLoad({ status: "loading" });
                  void loadFile();
                }}
              >
                Try again
              </Button>
            )}
            <Button variant="link" className="min-h-11" onClick={() => router.back()}>
              Go back
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const { file, chunks, chunkCount, extractedText } = load.data;
  // Without a stored file there is nothing to retry; the error under it says what to do instead.
  const copy: StatusCopy =
    file.status === "failed" && !hasOriginal(load.data) ? { stamp: STATUS.failed.stamp } : (STATUS[file.status] ?? STATUS.ready);
  const url = originalUrl(load.data);
  const paged = hasPages(file.name, file.type);
  // The tabs load their own content; a new key makes them load it again once another version is searchable or a build ended.
  const revision = `${file.activeVersionId} ${file.status} ${row?.busy ?? false}`;
  // Word files cannot be shown in the browser, so their text opens first.
  const activeTab = chosenTab ?? (detectFormat(file.type, file.name) === "docx" ? "structure" : "original");

  return (
    <div className="flex h-full flex-col bg-background">
      <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border px-3 sm:px-6">
        <button
          type="button"
          onClick={() => router.back()}
          className="inline-flex min-h-11 items-center gap-2 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> Back
        </button>
        {url && (
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ExternalLink className="size-3.5" aria-hidden="true" /> Open original
          </a>
        )}
      </header>

      <div className="px-6 pb-3 pt-5 sm:px-12">
        <div className="mx-auto max-w-5xl">
          <h1 className="text-lg font-semibold tracking-[-0.02em] break-words">{file.name}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs text-muted-foreground">
            <span className={`stamp ${copy.stamp}`}>{file.status}</span>
            <span className="flex items-center gap-1.5">
              <HardDrive className="size-3" aria-hidden="true" /> {formatFileSize(file.size)}
            </span>
            <span className="flex items-center gap-1.5">
              <Clock className="size-3" aria-hidden="true" /> {formatDate(file.createdAt)}
            </span>
            {chunkCount > 0 && (
              <span className="flex items-center gap-1.5">
                <Layers className="size-3" aria-hidden="true" /> {chunkCount} chunk{chunkCount === 1 ? "" : "s"}
              </span>
            )}
          </div>
          {copy.body && <p className="mt-2 text-sm text-muted-foreground">{copy.body}</p>}
          {row && <ReadingNotes warnings={row.warnings} />}
          {file.status !== "ready" && file.processingError && <p className="mt-2 break-words text-sm text-bad">{file.processingError}</p>}
          {notice && (
            <p role={notice.failed ? "alert" : "status"} className={`mt-2 text-sm ${notice.failed ? "text-bad" : "text-muted-foreground"}`}>
              {notice.text}
            </p>
          )}
          {copy.action && (
            <Button variant="secondary" className="mt-3 min-h-11 px-4 text-sm" onClick={() => void runAction(copy.action!)} disabled={acting}>
              {acting ? (
                <Loader2 className="mr-1.5 size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
              ) : (
                <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
              )}
              {copy.action}
            </Button>
          )}
        </div>
      </div>

      <SourceTabs
        label="Source detail"
        activeId={activeTab}
        onChange={(id) => setChosenTab(id as TabId)}
        tabs={[
          {
            id: "original",
            label: "Original",
            icon: <Eye className="h-4 w-4" aria-hidden />,
            render: () => <OriginalPanel name={file.name} type={file.type} url={url} extractedText={extractedText} />,
          },
          {
            id: "structure",
            label: "Structure",
            icon: <ListTree className="h-4 w-4" aria-hidden />,
            render: () => <StructurePanel key={revision} load={loadStructure} paged={paged} />,
          },
          {
            id: "chunks",
            label: "Chunks",
            icon: <Layers className="h-4 w-4" aria-hidden />,
            render: () => <ChunksPanel key={revision} makeLoader={makeChunkLoader} legacyChunks={chunks} paged={paged} />,
          },
          {
            id: "versions",
            label: "Versions",
            icon: <GitBranch className="h-4 w-4" aria-hidden />,
            render: () => <VersionsPanel key={revision} load={loadVersions} sourceId={sourceId} />,
          },
          {
            id: "history",
            label: "History",
            icon: <History className="h-4 w-4" aria-hidden />,
            render: () => (
              <HistoryPanel
                key={revision}
                load={loadHistory}
                ocrPages={overview?.ocr.pages ?? 0}
                unreadablePages={overview?.ocr.unreadablePages}
                reuploadRequiredAt={overview?.header.reuploadRequiredAt ?? null}
                reuploadReason={overview?.header.reuploadReason ?? null}
              />
            ),
          },
        ]}
      />
    </div>
  );
}
