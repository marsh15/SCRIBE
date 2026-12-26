"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { ReuploadNote } from "@/components/source-ingest-status";
import { SourceVersionHistory } from "@/components/source-version-history";
import { Button } from "@/components/ui/button";
import { dayAndTime } from "@/lib/format";
import type { ChunkKind, ChunkView, JobHistoryEntry } from "@/lib/files/source-detail";
import {
  buildBlockTree,
  describePages,
  describeSpan,
  type BlockTreeNode,
  type Page,
  type StructureBlock,
} from "@/lib/files/source-detail-paging";
import type { SourceVersionView } from "@/lib/ingestion/source-version-state";
import { beginning } from "@/lib/text";
import { cn } from "@/lib/utils";

/** Result shape of the T24 server actions (kept structural so tests can inject plain loaders). */
export type Loaded<T> = { ok: true; data: Page<T> } | { ok: false; status: number; error: string };
export type PageLoader<T> = (offset: number) => Promise<Loaded<T>>;

interface PagedState<T> {
  items: T[];
  nextOffset: number | null;
  loading: boolean;
  error: string | null;
  notFound: boolean;
  loadMore: () => void;
}

/** One state for the whole list, so items, paging and status can never disagree. */
type ListState<T> =
  | { status: "loading" | "ready"; items: T[]; nextOffset: number | null }
  | { status: "error"; items: T[]; nextOffset: number | null; error: string; notFound: boolean };

/** First page on mount (and whenever `load` changes); "Load more" appends. Stale responses are dropped. */
export function usePagedList<T>(load: PageLoader<T>): PagedState<T> {
  const [list, setList] = useState<ListState<T>>({ status: "loading", items: [], nextOffset: 0 });
  const generation = useRef(0);

  const fetchAt = useCallback(
    async (offset: number, reset: boolean) => {
      const mine = reset ? ++generation.current : generation.current;
      setList((prev) => ({ status: "loading", items: prev.items, nextOffset: prev.nextOffset }));
      try {
        const result = await load(offset);
        if (mine !== generation.current) return;
        if (!result.ok) {
          setList((prev) => ({
            status: "error",
            items: reset ? [] : prev.items,
            nextOffset: null,
            error: result.error,
            notFound: result.status === 404,
          }));
          return;
        }
        setList((prev) => ({
          status: "ready",
          items: reset ? result.data.items : [...prev.items, ...result.data.items],
          nextOffset: result.data.nextOffset,
        }));
      } catch {
        if (mine !== generation.current) return;
        setList((prev) => ({
          status: "error",
          items: prev.items,
          nextOffset: prev.nextOffset,
          error: "Could not load this tab.",
          notFound: false,
        }));
      }
    },
    [load]
  );

  useEffect(() => {
    setList({ status: "loading", items: [], nextOffset: 0 });
    void fetchAt(0, true);
  }, [fetchAt]);

  const nextOffset = list.nextOffset;
  const loadMore = useCallback(() => {
    if (nextOffset !== null) void fetchAt(nextOffset, false);
  }, [fetchAt, nextOffset]);

  return {
    items: list.items,
    nextOffset,
    loading: list.status === "loading",
    error: list.status === "error" ? list.error : null,
    notFound: list.status === "error" && list.notFound,
    loadMore,
  };
}

function Frame({ children, label }: { children: ReactNode; label: string }) {
  return (
    <section aria-label={label} className="px-5 py-6 sm:px-10 sm:py-8">
      {children}
    </section>
  );
}

function ListFooter<T>({ state, empty, noun }: { state: PagedState<T>; empty: string; noun: string }) {
  if (state.error) {
    return (
      <p role="alert" className="text-red" data-testid="panel-error">
        {state.notFound ? "Source not found." : state.error}
      </p>
    );
  }
  if (state.loading && state.items.length === 0) {
    return (
      <p role="status" className="caret text-quiet" data-testid="panel-loading">
        Loading {noun}
      </p>
    );
  }
  if (state.items.length === 0) {
    return (
      <p className="text-quiet" data-testid="panel-empty">
        {empty}
      </p>
    );
  }
  if (state.nextOffset === null) return null;
  return (
    <Button variant="secondary" className="mt-6" onClick={state.loadMore} disabled={state.loading} data-testid="load-more">
      {state.loading ? "Loading more…" : "Load more"}
    </Button>
  );
}

/** A piece of a document with what is known about it in the margin. */
const ENTRY = "grid gap-x-6 gap-y-1 sm:grid-cols-[7.5rem_minmax(0,1fr)]";
const MARGIN = "flex flex-wrap gap-x-2 text-xs leading-5 text-quiet sm:flex-col";
const PRINT = "whitespace-pre-wrap font-serif text-[0.9375rem] leading-[1.6] [overflow-wrap:anywhere]";

// ---------------------------------------------------------------------------------------------- Structure

export const OCR_WARNING = "OCR text — verify against original";

/** `level`: this block is the heading of the section it stands in, so it is set as one. */
function BlockLine({ block, paged, level }: { block: StructureBlock; paged: boolean; level?: number }) {
  const where = [
    block.page !== null ? `p. ${block.page}` : paged ? "page unavailable" : null,
    block.rowNumber !== null ? `row ${block.rowNumber}` : null,
  ].filter(Boolean);
  return (
    <li className={ENTRY} data-testid="block" data-ocr={block.ocr ? "true" : "false"}>
      <div className={MARGIN}>
        {where.length > 0 && <span className="text-print">{where.join(", ")}</span>}
        <span>{block.type}</span>
      </div>
      <div>
        {block.preview && (
          <p
            className={level ? sectionTitle(level) : PRINT}
            {...(level && { role: "heading", "aria-level": Math.min(6, level + 1) })}
          >
            {block.preview}
            {block.textLength > block.preview.length ? "…" : ""}
          </p>
        )}
        {block.ocr && (
          <p className="mt-1 font-medium" data-testid="ocr-flag">
            {OCR_WARNING}
          </p>
        )}
      </div>
    </li>
  );
}

const sectionTitle = (depth: number) => cn("font-serif font-semibold leading-snug [overflow-wrap:anywhere]", depth === 1 ? "text-lg" : "text-base");

function Section({ node, paged }: { node: BlockTreeNode; paged: boolean }) {
  // Most sections begin with the block that gave them their title. It is shown once, as the title.
  const titled = node.blocks[0]?.type === "heading" && node.blocks[0].preview?.trim() === node.title.trim();
  return (
    <li data-testid="section" data-depth={node.depth} className="mt-7 space-y-3 first:mt-0">
      {!titled && (
        <p className={cn(sectionTitle(node.depth), "sm:pl-36")} role="heading" aria-level={Math.min(6, node.depth + 1)}>
          {node.title}
        </p>
      )}
      {node.blocks.length > 0 && (
        <ul className="space-y-4">
          {node.blocks.map((b, i) => (
            <BlockLine key={b.id} block={b} paged={paged} level={titled && i === 0 ? node.depth : undefined} />
          ))}
        </ul>
      )}
      {node.children.length > 0 && (
        <ul>
          {node.children.map((child, i) => (
            <Section key={`${child.title}-${i}`} node={child} paged={paged} />
          ))}
        </ul>
      )}
    </li>
  );
}

/** `paged`: the file format has pages, so a block without one is worth pointing out. */
export function StructurePanel({ load, paged = true }: { load: PageLoader<StructureBlock>; paged?: boolean }) {
  const state = usePagedList(load);
  const tree = buildBlockTree(state.items);
  return (
    <Frame label="Document structure">
      {tree.blocks.length > 0 && (
        <ul className="mb-7 space-y-4" data-testid="structure-tree">
          {tree.blocks.map((b) => (
            <BlockLine key={b.id} block={b} paged={paged} />
          ))}
        </ul>
      )}
      {tree.children.length > 0 && (
        <ul data-testid={tree.blocks.length === 0 ? "structure-tree" : undefined}>
          {tree.children.map((child, i) => (
            <Section key={`${child.title}-${i}`} node={child} paged={paged} />
          ))}
        </ul>
      )}
      <ListFooter state={state} noun="structure" empty="No structure yet. It appears once this Source has been indexed." />
    </Frame>
  );
}

// ---------------------------------------------------------------------------------------------- Chunks

const KINDS: Array<{ id: ChunkKind; label: string }> = [
  { id: "all", label: "All" },
  { id: "parent", label: "Parents" },
  { id: "child", label: "Children" },
];

/** The parent of a long section is put together from dozens of blocks. Their places are of use to whoever looks for them, not to the reader. */
const FEW_SPANS = 4;

const Spans = ({ spans }: { spans: ReactNode[] }) => (
  <ul className="mt-1 flex flex-wrap gap-x-4 text-xs text-quiet" aria-label="Source spans" data-testid="chunk-spans">
    {spans.map((span, i) => (
      <li key={i}>{span}</li>
    ))}
  </ul>
);

function ChunkCard({ chunk, paged }: { chunk: ChunkView; paged: boolean }) {
  const pages = describePages(chunk.spans) ?? (paged ? "page unavailable" : null);
  const spans = chunk.spans.map((span) => describeSpan(span, paged)).filter(Boolean);
  return (
    <li className={ENTRY} data-testid="chunk" data-kind={chunk.kind}>
      <div className={MARGIN}>
        <span className="text-print">
          {chunk.kind === "parent" ? "Parent" : "Child"} {chunk.chunkIndex}
        </span>
        {pages && <span data-testid="chunk-pages">{pages}</span>}
        {chunk.tokenCount !== null && <span>{chunk.tokenCount} tokens</span>}
        {chunk.kind === "parent" && chunk.childCount !== null && <span>{chunk.childCount} children</span>}
      </div>
      <div>
        {chunk.headingText && <p className="mb-0.5 text-xs leading-5 text-quiet [overflow-wrap:anywhere]">{chunk.headingText}</p>}
        <p className={PRINT}>
          {chunk.excerpt}
          {chunk.contentLength > chunk.excerpt.length ? "…" : ""}
        </p>
        {spans.length > FEW_SPANS ? (
          <details className="mt-1 text-xs text-quiet">
            <summary className="inline-flex min-h-6 cursor-pointer list-none items-center font-semibold text-pen hover:underline [&::-webkit-details-marker]:hidden">
              From {spans.length} places in the file
            </summary>
            <Spans spans={spans} />
          </details>
        ) : (
          spans.length > 0 && <Spans spans={spans} />
        )}
      </div>
    </li>
  );
}

export function ChunksPanel({
  makeLoader,
  legacyChunks,
  paged = true,
}: {
  makeLoader: (kind: ChunkKind) => PageLoader<ChunkView>;
  paged?: boolean;
  legacyChunks?: Array<{ id: number; chunkIndex: number; content: string }>;
}) {
  const [kind, setKind] = useState<ChunkKind>("all");
  const load = useCallback((offset: number) => makeLoader(kind)(offset), [makeLoader, kind]);
  const state = usePagedList(load);
  const showLegacy = !state.loading && !state.error && state.items.length === 0 && kind === "all" && (legacyChunks?.length ?? 0) > 0;
  return (
    <Frame label="Indexed chunks">
      <div role="group" aria-label="Chunk type" className="-ml-4 mb-5 flex">
        {KINDS.map((k) => (
          <Button key={k.id} variant={kind === k.id ? "secondary" : "link"} aria-pressed={kind === k.id} onClick={() => setKind(k.id)}>
            {k.label}
          </Button>
        ))}
      </div>
      {state.items.length > 0 && (
        <ol className="space-y-7" data-testid="chunk-list">
          {state.items.map((chunk) => (
            <ChunkCard key={chunk.id} chunk={chunk} paged={paged} />
          ))}
        </ol>
      )}
      {showLegacy ? (
        <div data-testid="legacy-chunks">
          <p className="mb-6 max-w-[60ch] text-quiet">
            This Source uses the older index, so these are its legacy chunks without spans. Upload it again to upgrade.
          </p>
          <ol className="space-y-7">
            {legacyChunks!.map((c) => (
              <li key={c.id} className={ENTRY}>
                <span className={MARGIN}>Chunk {c.chunkIndex}</span>
                <span className={PRINT}>{c.content.length > 400 ? `${beginning(c.content, 400)}…` : c.content}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : (
        <ListFooter state={state} noun="chunks" empty="No chunks yet. They appear once this Source has been indexed." />
      )}
    </Frame>
  );
}

// ---------------------------------------------------------------------------------------------- Versions

export function VersionsPanel({ load, sourceId }: { load: PageLoader<SourceVersionView>; sourceId: number }) {
  const state = usePagedList(load);
  return (
    <Frame label="Version history">
      {state.items.length > 0 && (
        <SourceVersionHistory
          versions={state.items}
          renderAction={(v) =>
            v.uploadState === "stored" ? (
              <a
                href={`/api/files/${sourceId}/view?version=${v.versionNumber}`}
                target="_blank"
                rel="noopener noreferrer"
                className="relative inline-flex min-h-7 items-center font-medium text-pen before:absolute before:-inset-x-2 before:-inset-y-1.5 before:content-[''] hover:underline"
                data-testid={`open-original-${v.versionNumber}`}
              >
                Open original{v.state === "duplicate" ? " (shared with the earlier version)" : ""}
              </a>
            ) : null
          }
        />
      )}
      <ListFooter state={state} noun="versions" empty="No version history yet." />
    </Frame>
  );
}

// ---------------------------------------------------------------------------------------------- History

const STEPS = ["PARSE", "CHUNK", "EMBED", "DONE"] as const;
const STEP_LABEL: Record<string, string> = {
  PARSE: "Read",
  CHUNK: "Split",
  EMBED: "Embed",
  DONE: "Done",
  FAILED: "Stopped",
  CANCELLED: "Cancelled",
  SUPERSEDED: "Replaced",
};

const at = (value: string | null, what: string) => (value ? [`${what} ${dayAndTime(value)}`] : []);

function JobEntry({ job }: { job: JobHistoryEntry }) {
  const stage = job.stage ?? "";
  const reached = STEPS.indexOf(stage as (typeof STEPS)[number]);
  const terminal = reached === -1 && stage !== "" ? stage : null;
  const failed = job.status === "failed";
  const times = [...at(job.createdAt, "queued"), ...at(job.startedAt, "started"), ...at(job.finishedAt, "finished"), ...at(job.nextRetryAt, "next retry")].join(", ");
  return (
    <li className={ENTRY} data-testid="job" data-status={job.status}>
      <div className={MARGIN}>
        <span className="text-print">{job.versionNumber !== null ? `Version ${job.versionNumber}` : "Job"}</span>
        <span data-testid="job-attempts">Attempts: {job.attempts}</span>
      </div>
      <div>
        <p>
          <span className={cn("inline-block font-semibold first-letter:uppercase", failed && "text-red")} data-testid="job-status">
            {job.status}
          </span>
          {job.errorCode && (
            <span className="text-red">
              {", error code "}
              <span className="[overflow-wrap:anywhere]" data-testid="job-error-code">
                {job.errorCode}
              </span>
            </span>
          )}
        </p>
        <ol className="mt-2.5 grid max-w-96 grid-cols-4 gap-x-1 text-xs" aria-label="Pipeline steps">
          {STEPS.map((step, i) => {
            const done = reached >= 0 ? i < reached || (step === "DONE" && reached === STEPS.length - 1) : false;
            const current = reached === i && step !== "DONE";
            return (
              <li
                key={step}
                aria-current={current ? "step" : undefined}
                data-step={step}
                data-state={done ? "done" : current ? (failed ? "failed" : "current") : "pending"}
                className={cn(!done && !current && "text-quiet", current && failed && "text-red")}
              >
                <span aria-hidden="true" className={cn("mb-1 block h-1 rounded-[1px]", done ? "bg-print" : current ? (failed ? "bg-red" : "bg-pen") : "bg-press-more")} />
                {STEP_LABEL[step]}
                {done ? <span className="sr-only"> (done)</span> : current ? (failed ? " (failed)" : " (in progress)") : ""}
              </li>
            );
          })}
          {terminal && (
            <li className="col-span-full mt-1 text-quiet" data-step={terminal}>
              {STEP_LABEL[terminal] ?? terminal}
            </li>
          )}
        </ol>
        {job.lastError && (
          <p className="mt-2 text-quiet [overflow-wrap:anywhere]" data-testid="job-last-error">
            {job.lastError}
          </p>
        )}
        <p className="mt-1.5 text-xs text-quiet first-letter:uppercase">{times}</p>
      </div>
    </li>
  );
}

export function HistoryPanel({
  load,
  ocrPages,
  unreadablePages = [],
  reuploadRequiredAt,
  reuploadReason,
}: {
  load: PageLoader<JobHistoryEntry>;
  ocrPages: number;
  unreadablePages?: number[];
  reuploadRequiredAt?: string | null;
  reuploadReason?: string | null;
}) {
  const state = usePagedList(load);
  return (
    <Frame label="Indexing history">
      <p className="text-quiet" data-testid="ocr-summary">
        {ocrPages > 0
          ? `${ocrPages} ${ocrPages === 1 ? "page was" : "pages were"} read with OCR. ${OCR_WARNING}.`
          : "No pages needed OCR."}
      </p>
      {unreadablePages.length > 0 && (
        <p className="max-w-[60ch] font-medium" data-testid="ocr-unreadable">
          No text could be read on {unreadablePages.length === 1 ? "page" : "pages"} {unreadablePages.join(", ")}. Answers
          cannot use {unreadablePages.length === 1 ? "it" : "them"}.
        </p>
      )}
      {reuploadRequiredAt && (
        <div>
          <ReuploadNote reuploadRequiredAt={reuploadRequiredAt} />
          {reuploadReason && <p className="text-quiet">{reuploadReason}</p>}
        </div>
      )}
      {state.items.length > 0 && (
        <ol className="mt-6 space-y-7" data-testid="job-timeline">
          {state.items.map((job) => (
            <JobEntry key={job.id} job={job} />
          ))}
        </ol>
      )}
      <ListFooter state={state} noun="history" empty="No indexing jobs yet." />
    </Frame>
  );
}
