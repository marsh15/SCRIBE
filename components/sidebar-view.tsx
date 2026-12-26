"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import {
  FileSpreadsheet,
  FileText,
  File as FileIcon,
  Plus,
  RotateCcw,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmDelete, ConfirmDeleteAll } from "@/components/confirm-delete";
import { ScribeMark } from "@/components/scribe-mark";

export type SidebarFile = {
  id: number;
  name: string;
  type: string;
  status?: string;
  jobEmbeddedChunks?: number | null;
  jobExpectedChunks?: number | null;
};

export type SidebarChat = {
  id: string;
  title: string;
};

type StatusTone = "ok" | "busy" | "bad" | "idle";

const STATUS_COPY: Record<string, { label: string; tone: StatusTone; description: string }> = {
  ready: { label: "Ready", tone: "ok", description: "Indexed and searchable" },
  processing: { label: "Indexing", tone: "busy", description: "Being read and indexed" },
  queued: { label: "Queued", tone: "idle", description: "Waiting to be indexed" },
  uploading: { label: "Uploading", tone: "idle", description: "Upload in progress" },
  retrying: { label: "Retrying", tone: "busy", description: "Indexing failed once and is being retried" },
  failed: { label: "Failed", tone: "bad", description: "Indexing failed; open the source for details" },
  removing: { label: "Removing", tone: "idle", description: "Being deleted" },
};

const TONE_CLASS: Record<StatusTone, string> = {
  ok: "text-rail-ok",
  busy: "text-rail-foreground",
  bad: "text-rail-bad",
  idle: "text-rail-muted",
};

export function sourceStatus(status: string | undefined) {
  return STATUS_COPY[status ?? "ready"] ?? { label: status ?? "Unknown", tone: "idle" as const, description: status ?? "" };
}

function extensionOf(name: string) {
  const ext = name.includes(".") ? name.split(".").pop() : "";
  return (ext ?? "").toUpperCase().slice(0, 4);
}

function FileGlyph({ type, name }: { type: string; name: string }) {
  const ext = name.split(".").pop()?.toLowerCase();
  const className = "size-4 shrink-0 text-rail-muted";
  if (type === "application/pdf" || ext === "pdf" || ext === "docx" || ext === "md" || ext === "txt") {
    return <FileText className={className} aria-hidden="true" />;
  }
  if (type === "text/csv" || ext === "csv" || ext === "xlsx") {
    return <FileSpreadsheet className={className} aria-hidden="true" />;
  }
  return <FileIcon className={className} aria-hidden="true" />;
}

function SectionHeading({ id, children, count, action }: { id: string; children: ReactNode; count?: number; action?: ReactNode }) {
  return (
    <div className="flex h-9 items-center justify-between px-3">
      <h2 id={id} className="flex items-baseline gap-2 text-xs font-semibold text-rail-muted">
        {children}
        {count !== undefined && <span className="font-mono text-[11px] font-medium text-rail-muted/80">{count}</span>}
      </h2>
      {action}
    </div>
  );
}

export type SidebarViewProps = {
  files: SidebarFile[];
  chats: SidebarChat[];
  activeChatId: string | null;
  loaded: boolean;
  /** The last Source refresh failed. The rows shown are the last good ones. */
  loadError?: string | null;
  onRetryLoad?: () => void;
  /** A one-off message, e.g. a failed delete. */
  notice?: string | null;
  onDismissNotice?: () => void;
  /** Being deleted: still shown, but nothing can be done with them any more. */
  removingFiles?: ReadonlySet<number>;
  removingChats?: ReadonlySet<string>;
  /** Sources whose status changed since the user last looked. Cleared when the row is visited. */
  changedFileIds?: ReadonlySet<number>;
  onSeenFile?: (id: number) => void;
  onDeleteFiles: (ids: number[]) => void;
  onDeleteChat: (id: string) => void;
  canViewEval?: boolean;
  /** Header controls (theme toggle). */
  headerActions?: ReactNode;
  /** Account row (Clerk user button etc.). */
  account?: ReactNode;
  onResetLayout?: () => void;
};

export function SidebarView({
  files,
  chats,
  activeChatId,
  loaded,
  loadError,
  onRetryLoad,
  notice,
  onDismissNotice,
  removingFiles,
  removingChats,
  changedFileIds,
  onSeenFile,
  onDeleteFiles,
  onDeleteChat,
  canViewEval,
  headerActions,
  account,
  onResetLayout,
}: SidebarViewProps) {
  const readyCount = files.filter((file) => (file.status ?? "ready") === "ready").length;
  const removable = files.filter((file) => !removingFiles?.has(file.id));

  return (
    <div className="rail-surface flex h-full flex-col bg-rail text-rail-foreground">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 pl-4 pr-2">
        <Link
          href="/"
          className="flex min-h-11 items-center gap-2.5 rounded-sm text-[15px] font-semibold tracking-[-0.01em] text-rail-foreground"
          aria-label="Scribe home"
        >
          <ScribeMark className="size-6" />
          Scribe
        </Link>
        <div className="flex items-center">{headerActions}</div>
      </div>

      <div className="shrink-0 px-3 pb-3">
        <Link
          href="/chat"
          className="flex h-10 items-center gap-2 rounded-md bg-rail-foreground px-3 text-sm font-semibold text-rail transition-colors hover:bg-white active:translate-y-px"
        >
          <Plus className="size-4" aria-hidden="true" />
          New question
        </Link>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-4">
        <section aria-labelledby="rail-sources" className="px-1">
          <SectionHeading
            id="rail-sources"
            count={files.length}
            action={
              <Link
                href="/upload"
                className="relative flex h-8 items-center gap-1 rounded-sm px-2 text-xs font-medium text-rail-muted transition-colors before:absolute before:-inset-1.5 before:content-[''] hover:bg-rail-raised hover:text-rail-foreground"
              >
                <Plus className="size-3.5" aria-hidden="true" />
                Add
              </Link>
            }
          >
            Sources
          </SectionHeading>

          {notice && (
            <div role="alert" className="mx-2 mb-2 flex items-start justify-between gap-2 rounded-md border border-rail-bad/50 px-3 py-2 text-xs leading-5 text-rail-foreground">
              <span className="min-w-0">{notice}</span>
              {onDismissNotice && (
                <button
                  type="button"
                  aria-label="Dismiss message"
                  className="relative -my-0.5 grid size-6 shrink-0 place-items-center rounded-sm text-rail-muted before:absolute before:-inset-2.5 before:content-[''] hover:bg-rail-raised"
                  onClick={onDismissNotice}
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {loaded && loadError && (
            <div role="alert" className="mx-2 mb-2 rounded-md border border-rail-bad/50 px-3 py-2 text-xs leading-5 text-rail-foreground">
              <p>{loadError}{files.length > 0 ? " The list may be out of date." : ""}</p>
              {onRetryLoad && (
                <button
                  type="button"
                  className="relative mt-1 font-medium underline underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
                  onClick={onRetryLoad}
                >
                  Try again
                </button>
              )}
            </div>
          )}
          {!loaded ? (
            <div className="space-y-1 px-2" aria-hidden="true">
              {[72, 56, 64].map((width) => (
                <div key={width} className="flex h-11 items-center gap-2.5 px-2">
                  <div className="size-4 rounded-sm bg-rail-raised" />
                  <div className="h-2.5 rounded-sm bg-rail-raised" style={{ width: `${width}%` }} />
                </div>
              ))}
            </div>
          ) : files.length === 0 && loadError ? null : files.length === 0 ? (
            <div className="mx-2 rounded-md border border-dashed border-rail-rule px-3 py-4">
              <p className="text-sm text-rail-foreground">No sources yet</p>
              <p className="mt-1 text-xs leading-5 text-rail-muted">Add a PDF, Word file, Markdown, or CSV. Answers can only cite what is here.</p>
              <Link
                href="/upload"
                className="mt-3 inline-flex h-9 items-center gap-1.5 rounded-sm border border-rail-rule px-3 text-xs font-medium text-rail-foreground hover:bg-rail-raised"
              >
                <Plus className="size-3.5" aria-hidden="true" /> Add a source
              </Link>
            </div>
          ) : (
            <ul className="space-y-px px-1">
              {files.map((file) => {
                const removing = removingFiles?.has(file.id) ?? false;
                const meta = sourceStatus(removing ? "removing" : file.status);
                const changed = changedFileIds?.has(file.id) ?? false;
                const progress =
                  meta.tone === "busy" && file.jobExpectedChunks
                    ? Math.min(99, Math.round(((file.jobEmbeddedChunks ?? 0) / file.jobExpectedChunks) * 100))
                    : null;
                return (
                  <li
                    key={file.id}
                    inert={removing}
                    className="group relative flex items-center gap-1 rounded-md pr-1 transition-[background-color,opacity] duration-150 hover:bg-rail-raised focus-within:bg-rail-raised inert:opacity-60"
                    onMouseEnter={changed ? () => onSeenFile?.(file.id) : undefined}
                  >
                    <Link
                      href={`/files/${file.id}`}
                      onClick={() => onSeenFile?.(file.id)}
                      onFocus={changed ? () => onSeenFile?.(file.id) : undefined}
                      className="flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-md py-1.5 pl-2.5 outline-offset-[-2px]"
                    >
                      <FileGlyph type={file.type} name={file.name} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[13px] leading-5 text-rail-foreground" title={file.name}>
                          {file.name}
                        </span>
                        <span className="mt-0.5 flex items-center gap-2 font-mono text-[11px] leading-4 text-rail-muted">
                          <span>{extensionOf(file.name) || "FILE"}</span>
                          <span
                            className={cn("stamp border-current/50 px-1", TONE_CLASS[meta.tone])}
                            title={meta.description}
                          >
                            {meta.label}
                            {progress !== null ? ` ${progress}%` : ""}
                          </span>
                          {changed && (
                            <span className="stamp border-dashed px-1 text-rail-foreground">
                              <span className="sr-only">Status changed since you last looked</span>
                              <span aria-hidden="true">Updated</span>
                            </span>
                          )}
                        </span>
                      </span>
                    </Link>
                    <ConfirmDelete label={`Delete source ${file.name}`} onConfirm={() => onDeleteFiles([file.id])} />
                  </li>
                );
              })}
            </ul>
          )}

          {loaded && removable.length > 1 && (
            <div className="mt-1 flex items-center justify-between px-3 font-mono text-[11px] text-rail-muted">
              <span>
                {readyCount} of {files.length} searchable
              </span>
              <ConfirmDeleteAll count={removable.length} onConfirm={() => onDeleteFiles(removable.map((file) => file.id))} />
            </div>
          )}
        </section>

        <section aria-labelledby="rail-questions" className="mt-5 px-1">
          <SectionHeading id="rail-questions" count={chats.length}>
            Questions
          </SectionHeading>
          {!loaded ? null : chats.length === 0 ? (
            <p className="px-3 text-xs leading-5 text-rail-muted">Questions you ask are kept here.</p>
          ) : (
            <ul className="space-y-px px-1">
              {chats.map((chat) => {
                const active = activeChatId === chat.id;
                return (
                  <li
                    key={chat.id}
                    inert={removingChats?.has(chat.id)}
                    className={cn(
                      "group relative flex items-center gap-1 rounded-md pr-1 transition-[background-color,opacity] duration-150 inert:opacity-40",
                      active ? "bg-rail-raised" : "hover:bg-rail-raised/70 focus-within:bg-rail-raised/70",
                    )}
                  >
                    {active && <span className="absolute inset-y-2 left-0 w-0.5 rounded-full bg-rail-foreground" aria-hidden="true" />}
                    <Link
                      href={`/chat/${chat.id}`}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-11 min-w-0 flex-1 items-center rounded-md pl-3 text-[13px] leading-5 outline-offset-[-2px]",
                        active ? "font-medium text-rail-foreground" : "text-rail-foreground/80 hover:text-rail-foreground",
                      )}
                    >
                      <span className="truncate" title={chat.title || "Untitled question"}>
                        {chat.title || "Untitled question"}
                      </span>
                    </Link>
                    <ConfirmDelete label={`Delete question ${chat.title || "Untitled question"}`} onConfirm={() => onDeleteChat(chat.id)} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      <nav aria-label="Workspace tools" className="shrink-0 border-t border-rail-rule px-2 py-2">
        <ul className="grid grid-cols-2 gap-px text-[12.5px]">
          {[
            { href: "/compare", label: "Compare lab" },
            ...(canViewEval ? [{ href: "/eval", label: "Evaluation" }] : []),
            { href: "/settings/billing", label: "Usage" },
            { href: "/changelog", label: "Changelog" },
          ].map((item) => (
            <li key={item.href}>
              <Link
                href={item.href}
                className="flex min-h-9 items-center rounded-sm px-2 text-rail-muted transition-colors hover:bg-rail-raised hover:text-rail-foreground"
              >
                {item.label}
              </Link>
            </li>
          ))}
          {onResetLayout && (
            <li className="hidden lg:block">
              <button
                type="button"
                onClick={onResetLayout}
                className="flex min-h-9 w-full items-center gap-1.5 rounded-sm px-2 text-left text-rail-muted transition-colors hover:bg-rail-raised hover:text-rail-foreground"
              >
                <RotateCcw className="size-3" aria-hidden="true" /> Reset panes
              </button>
            </li>
          )}
        </ul>
      </nav>

      {account && <div className="shrink-0 border-t border-rail-rule px-3 py-2.5">{account}</div>}
    </div>
  );
}
