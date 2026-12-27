"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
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
import { useFlag } from "@/components/source-flag";
import { ThreePaneLayout } from "@/components/three-pane-layout";
import { Button } from "@/components/ui/button";
import { PhoneBar } from "@/components/workspace/pane";
import { count, dayAndTime, fileSize } from "@/lib/format";
import { describeIntake, processSourceNow } from "@/lib/ingestion/intake-client";
import { detectFormat, hasPages } from "@/lib/evidence/open-plan";
import type { ChunkKind } from "@/lib/files/source-detail";

const SOURCE_TAB = { label: "Source" };

type StatusCopy = { label: string; body?: string; action?: "Process now" | "Retry" };

const STATUS: Record<string, StatusCopy> = {
  uploading: { label: "Uploading", body: "Waiting for the private upload to finish." },
  queued: { label: "Queued", body: "Waiting to be indexed. This starts by itself.", action: "Process now" },
  processing: { label: "Indexing", body: "Being read and indexed. This page keeps itself up to date." },
  retrying: { label: "Retrying", body: "An attempt failed. Scribe will try again by itself.", action: "Process now" },
  failed: { label: "Failed", body: "Indexing stopped. Retry it, or add a corrected file.", action: "Retry" },
  ready: { label: "Ready" },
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
  const flag = useFlag()(sourceId);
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
      <Message>
        <p role="status" className="caret text-base text-desk-quiet">
          Loading the source
        </p>
      </Message>
    );
  }

  if (load.status === "error") {
    return (
      <Message>
        <div role="alert">
          <h1 className="font-serif text-2xl">{load.error ? "This source could not be loaded" : "This source no longer exists"}</h1>
          {load.error && <p className="mt-2 text-base text-desk-quiet">{load.error}</p>}
          <div className="mt-5 flex gap-2">
            {load.error && (
              <Button
                onClick={() => {
                  setLoad({ status: "loading" });
                  void loadFile();
                }}
              >
                Try again
              </Button>
            )}
            <Button variant={load.error ? "link" : "secondary"} onClick={() => router.back()}>
              Go back
            </Button>
          </div>
        </div>
      </Message>
    );
  }

  const { file, chunks, chunkCount, extractedText } = load.data;
  // Without a stored file there is nothing to retry; the error under it says what to do instead.
  const copy: StatusCopy =
    file.status === "failed" && !hasOriginal(load.data) ? { label: STATUS.failed.label } : (STATUS[file.status] ?? STATUS.ready);
  const url = originalUrl(load.data);
  const paged = hasPages(file.name, file.type);
  // The tabs load their own content; a new key makes them load it again once another version is searchable or a build ended.
  const revision = `${file.activeVersionId} ${file.status} ${row?.busy ?? false}`;
  // Word files cannot be shown in the browser, so their text opens first.
  const activeTab = chosenTab ?? (detectFormat(file.type, file.name) === "docx" ? "structure" : "original");

  return (
    <div className="flex h-full flex-col">
      <PhoneBar />
      <header className="mx-auto w-full max-w-[56rem] shrink-0 px-4 pb-4 sm:px-8 lg:pt-1.5">
        <div className="-mx-4 flex items-center justify-between">
          <Button variant="link" className="font-medium" onClick={() => router.back()}>
            Back
          </Button>
          {url && (
            <Button asChild variant="link" className="font-medium">
              <a href={url} target="_blank" rel="noopener noreferrer">
                Open original
              </a>
            </Button>
          )}
        </div>
        <h1 className="font-serif text-2xl [overflow-wrap:anywhere]">{file.name}</h1>
        <p className="mt-1 text-desk-quiet">
          <span className={file.status === "failed" ? "font-medium text-red" : file.status === "ready" ? undefined : "font-medium text-desk-ink"}>{copy.label}</span>,{" "}
          {fileSize(file.size)}, added {dayAndTime(file.createdAt, true)}
          {chunkCount > 0 && `, ${count(chunkCount, "chunk")}`}
        </p>
        {copy.body && <p className="mt-1">{copy.body}</p>}
        {row && <ReadingNotes warnings={row.warnings} />}
        {file.status !== "ready" && file.processingError && <p className="mt-1 text-red [overflow-wrap:anywhere]">{file.processingError}</p>}
        {notice && (
          <p role={notice.failed ? "alert" : "status"} className={notice.failed ? "mt-1 text-red" : "mt-1"}>
            {notice.text}
          </p>
        )}
        {copy.action && (
          <Button variant="secondary" className="mt-3" onClick={() => void runAction(copy.action!)} disabled={acting}>
            {copy.action}
          </Button>
        )}
      </header>

      <SourceTabs
        label="Source detail"
        flag={file.status === "ready" ? flag : 0}
        activeId={activeTab}
        onChange={(id) => setChosenTab(id as TabId)}
        tabs={[
          {
            id: "original",
            label: "Original",
            render: () => <OriginalPanel name={file.name} type={file.type} url={url} extractedText={extractedText} />,
          },
          {
            id: "structure",
            label: "Structure",
            render: () => <StructurePanel key={revision} load={loadStructure} paged={paged} />,
          },
          {
            id: "chunks",
            label: "Chunks",
            render: () => <ChunksPanel key={revision} makeLoader={makeChunkLoader} legacyChunks={chunks} paged={paged} />,
          },
          {
            id: "versions",
            label: "Versions",
            render: () => <VersionsPanel key={revision} load={loadVersions} sourceId={sourceId} />,
          },
          {
            id: "history",
            label: "History",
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

/** The whole pane is about one thing that is not there (yet). */
function Message({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-full flex-col">
      <PhoneBar />
      <div className="mx-auto w-full max-w-[50rem] px-4 pt-[12vh] sm:px-8">{children}</div>
    </div>
  );
}
