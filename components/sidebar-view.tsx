"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ConfirmDelete, ConfirmDeleteAll } from "@/components/confirm-delete";
import { ScribeName } from "@/components/scribe-mark";
import { useFlag } from "@/components/source-flag";
import { Button } from "@/components/ui/button";
import { shortQuestion } from "@/lib/format";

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

const STATUS_COPY: Record<string, { label: string; description: string }> = {
  ready: { label: "Ready", description: "Indexed and searchable" },
  processing: { label: "Indexing", description: "Being read and indexed" },
  queued: { label: "Queued", description: "Waiting to be indexed" },
  uploading: { label: "Uploading", description: "Upload in progress" },
  retrying: { label: "Retrying", description: "Indexing failed once and is being retried" },
  failed: { label: "Failed", description: "Indexing failed; open the source for details" },
  removing: { label: "Removing", description: "Being deleted" },
};

function sourceStatus(status: string | undefined) {
  return STATUS_COPY[status ?? "ready"] ?? { label: status ?? "Unknown", description: status ?? "" };
}

function SectionHeading({ id, children, action }: { id: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex min-h-11 items-center justify-between pl-[26px] pr-2">
      <h2 id={id} className="font-semibold">{children}</h2>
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
  /** The sources that the latest answer cites. */
  citedSources?: ReadonlySet<number>;
  onDeleteFiles: (ids: number[]) => void;
  onDeleteChat: (id: string) => void;
  canViewEval?: boolean;
  /** Beside the name (theme toggle). */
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
  citedSources,
  onDeleteFiles,
  onDeleteChat,
  canViewEval,
  headerActions,
  account,
  onResetLayout,
}: SidebarViewProps) {
  const flagOf = useFlag();
  const readyCount = files.filter((file) => (file.status ?? "ready") === "ready").length;
  const removable = files.filter((file) => !removingFiles?.has(file.id));

  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 shrink-0 items-center justify-between pl-[26px] pr-1.5 lg:mt-1.5">
        <Link href="/" aria-label="Scribe home" className="flex min-h-11 items-center rounded-sm">
          <ScribeName />
        </Link>
        {headerActions}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden overscroll-contain pb-4 pt-1">
        <section aria-labelledby="rail-sources">
          <SectionHeading
            id="rail-sources"
            action={
              <Button asChild variant="link" size="sm">
                <Link href="/upload">Add</Link>
              </Button>
            }
          >
            Sources
          </SectionHeading>

          {notice && (
            <div role="alert" className="mb-2 flex items-start justify-between gap-1 pl-[26px] pr-2 font-medium text-red">
              <span className="min-w-0 py-1 [overflow-wrap:anywhere]">{notice}</span>
              {onDismissNotice && (
                <button
                  type="button"
                  aria-label="Dismiss message"
                  className="relative grid size-7 shrink-0 place-items-center rounded-md before:absolute before:-inset-2 before:content-[''] hover:bg-press"
                  onClick={onDismissNotice}
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              )}
            </div>
          )}
          {loaded && loadError && (
            <div role="alert" className="mb-2 pl-[26px] pr-3">
              <p className="font-medium text-red">{loadError}{files.length > 0 ? " The list may be out of date." : ""}</p>
              {onRetryLoad && (
                <Button type="button" variant="link" size="sm" className="-ml-2.5" onClick={onRetryLoad}>
                  Try again
                </Button>
              )}
            </div>
          )}
          {!loaded || (files.length === 0 && loadError) ? null : files.length === 0 ? (
            <div className="pl-[26px] pr-4">
              <p>No sources yet</p>
              <p className="mt-0.5 text-desk-quiet">Add a PDF, a Word file, Markdown, text or CSV. Answers can only cite what is here.</p>
            </div>
          ) : (
            <ul>
              {files.map((file) => {
                const removing = removingFiles?.has(file.id) ?? false;
                const status = removing ? "removing" : (file.status ?? "ready");
                const meta = sourceStatus(status);
                const changed = changedFileIds?.has(file.id) ?? false;
                const progress =
                  (status === "processing" || status === "retrying") && file.jobExpectedChunks
                    ? Math.min(99, Math.round(((file.jobEmbeddedChunks ?? 0) / file.jobExpectedChunks) * 100))
                    : null;
                return (
                  <li
                    key={file.id}
                    inert={removing}
                    data-flag={status === "ready" ? flagOf(file.id) : 0}
                    data-source={file.id}
                    className="group relative flex items-center gap-1 pr-2 transition-[background-color,opacity] duration-100 focus-within:bg-press hover:bg-press inert:opacity-55 data-lit:bg-press"
                    onMouseEnter={changed ? () => onSeenFile?.(file.id) : undefined}
                  >
                    {/* The flag sits on the edge of the desk. It stands out further when the latest answer cites this source. */}
                    <span className="source-flag" data-cited={citedSources?.has(file.id) || undefined} aria-hidden="true" />
                    <Link
                      href={`/files/${file.id}`}
                      onClick={() => onSeenFile?.(file.id)}
                      onFocus={changed ? () => onSeenFile?.(file.id) : undefined}
                      className="flex min-h-10 min-w-0 flex-1 flex-col justify-center py-1.5 pl-[26px] outline-offset-[-2px]"
                    >
                      <span className="block truncate" title={file.name}>
                        {file.name}
                      </span>
                      {/* A source that is ready says nothing. What is under way or has failed is written out. */}
                      <span
                        className={cn("text-xs", status === "failed" ? "font-medium text-red" : "text-desk-quiet", status === "ready" && !changed && "sr-only")}
                        title={meta.description}
                      >
                        {meta.label}
                        {progress !== null ? ` ${progress}%` : ""}
                        {changed && (
                          <span className="sr-only">
                            {" "}
                            Updated: the status changed since you last looked
                          </span>
                        )}
                      </span>
                    </Link>
                    <ConfirmDelete label={`Delete source ${file.name}`} onConfirm={() => onDeleteFiles([file.id])} />
                  </li>
                );
              })}
            </ul>
          )}

          {loaded && removable.length > 1 && (
            <div className="flex min-h-10 items-center justify-between pl-[26px] pr-2 text-xs text-desk-quiet">
              <span>
                {readyCount} of {files.length} searchable
              </span>
              <ConfirmDeleteAll count={removable.length} onConfirm={() => onDeleteFiles(removable.map((file) => file.id))} />
            </div>
          )}
        </section>

        <section aria-labelledby="rail-questions" className="mt-6">
          <SectionHeading
            id="rail-questions"
            action={
              <Button asChild variant="link" size="sm">
                <Link href="/chat" aria-label="New question">New</Link>
              </Button>
            }
          >
            Questions
          </SectionHeading>
          {!loaded ? null : chats.length === 0 ? (
            <p className="pl-[26px] pr-4 text-desk-quiet">Questions you ask are kept here.</p>
          ) : (
            <ul>
              {chats.map((chat) => {
                const active = activeChatId === chat.id;
                return (
                  <li
                    key={chat.id}
                    inert={removingChats?.has(chat.id)}
                    className="group relative flex items-center gap-1 pr-2 transition-[background-color,opacity] duration-100 focus-within:bg-press hover:bg-press inert:opacity-40"
                  >
                    <Link
                      href={`/chat/${chat.id}`}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "flex min-h-10 min-w-0 flex-1 items-center py-1.5 pl-[26px] font-serif text-[0.9375rem] outline-offset-[-2px]",
                        active ? "font-medium text-desk-ink" : "text-pen",
                      )}
                    >
                      <span className="line-clamp-2 [overflow-wrap:anywhere]" title={chat.title || "Untitled question"}>
                        {shortQuestion(chat.title)}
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

      <nav aria-label="Workspace tools" className="shrink-0 pb-1 pl-[26px] pr-3 pt-2 text-xs">
        <ul className="flex flex-wrap gap-x-4">
          {[
            { href: "/compare", label: "Compare lab" },
            ...(canViewEval ? [{ href: "/eval", label: "Evaluation" }] : []),
            { href: "/settings/billing", label: "Usage" },
            { href: "/changelog", label: "Changelog" },
          ].map((item) => (
            <li key={item.href}>
              <Link href={item.href} className="flex min-h-8 items-center text-desk-quiet hover:text-desk-ink hover:underline max-lg:min-h-11">
                {item.label}
              </Link>
            </li>
          ))}
          {onResetLayout && (
            <li>
              <button type="button" onClick={onResetLayout} className="min-h-8 text-desk-quiet hover:text-desk-ink hover:underline">
                Reset panes
              </button>
            </li>
          )}
        </ul>
      </nav>

      {account && <div className="shrink-0 pb-3 pl-[26px] pr-2 pt-1">{account}</div>}
    </div>
  );
}
