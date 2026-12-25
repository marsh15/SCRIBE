"use client";

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { UIMessage } from "@ai-sdk/react";
import { ArrowDown, ArrowUp, CornerDownLeft, FileUp } from "lucide-react";
import Link from "next/link";
import { CitedMarkdown } from "@/components/cited-markdown";
import { collectEvidenceByLabel } from "@/lib/evidence/citations";
import { verificationFromParts, type VerificationData } from "@/lib/evidence/verification";
import { getMessageRagResults } from "@/lib/chat-tools";
import { searchOutage } from "@/lib/rag-types";
import { isIndexing, useSources } from "@/components/sources-context";
import { cn } from "@/lib/utils";

export function messageText(message: UIMessage) {
  return (
    message.parts
      ?.filter((part) => part.type === "text")
      .map((part) => ("text" in part ? part.text : ""))
      .join("") ||
    (message as unknown as { content?: string }).content ||
    ""
  );
}

/** Top bar of the conversation column: the question's title and what was searched. */
export function ThreadHeader({
  title,
  detail,
  revealTitle = true,
}: {
  title: string;
  detail?: ReactNode;
  /** When false the title waits until the question heading has scrolled away, so it is never shown twice. */
  revealTitle?: boolean;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5 sm:px-8">
      <h1 className="relative min-w-0 flex-1 text-sm">
        <span
          className={cn(
            "absolute inset-y-0 left-0 flex items-center text-muted-foreground transition-[opacity,transform] duration-300 ease-[var(--ease-out-quint)]",
            revealTitle ? "pointer-events-none -translate-y-1 opacity-0" : "opacity-100",
          )}
          aria-hidden={revealTitle}
        >
          Questions
        </span>
        <span
          className={cn(
            "block truncate font-semibold transition-[opacity,transform] duration-300 ease-[var(--ease-out-quint)]",
            revealTitle ? "opacity-100" : "translate-y-1 opacity-0",
          )}
        >
          {title}
        </span>
      </h1>
      {detail && <div className="shrink-0 text-xs text-muted-foreground">{detail}</div>}
    </header>
  );
}

/** A question is filed as a heading, not a chat bubble. */
export const QuestionEntry = forwardRef<HTMLDivElement, { text: string; first?: boolean }>(function QuestionEntry(
  { text, first },
  ref,
) {
  return (
    <div ref={ref} className={cn("animate-file-in", !first && "mt-12 border-t border-border pt-10")}>
      <h2 className="text-[19px] font-semibold leading-snug tracking-[-0.012em] text-balance break-words">{text}</h2>
    </div>
  );
});

/** Memoised: typing in the composer or streaming a new answer must not parse every earlier answer again. */
export const AnswerEntry = memo(function AnswerEntry({
  message,
  streaming,
  storedVerification,
}: {
  message: UIMessage;
  streaming: boolean;
  storedVerification?: VerificationData;
}) {
  const retrievalResults = useMemo(() => getMessageRagResults(message), [message]);
  const evidence = useMemo(() => collectEvidenceByLabel(message.parts), [message]);
  // The same rule the server applies before it stores the answer, so a live answer and its reloaded copy never differ.
  const text = searchOutage(retrievalResults)?.message ?? messageText(message);
  // The model failed before its first word. The error is at the composer; an empty answer to inspect would only confuse.
  if (!text && !streaming && evidence.size === 0) return null;
  return (
    <article aria-label="Answer" className="mt-5 animate-file-in">
      <CitedMarkdown
        inspectable
        retrievalResults={retrievalResults}
        evidence={evidence}
        verification={verificationFromParts(message.parts) ?? storedVerification}
        streaming={streaming}
        text={text}
      />
    </article>
  );
});

/** Shown between sending and the first streamed token. */
export function RetrievingEntry() {
  return (
    <div role="status" className="mt-6 max-w-sm animate-file-in">
      <p className="text-sm text-muted-foreground">Searching your sources…</p>
      <div className="scan-bar mt-3 w-48" aria-hidden="true" />
    </div>
  );
}

/** How close to the bottom (px) the reader must be for the thread to keep following the stream. */
const FOLLOW_THRESHOLD_PX = 80;

export function Thread({
  messages,
  status,
  stored,
  emptyState,
  onFirstQuestionVisible,
}: {
  messages: UIMessage[];
  status: string;
  stored?: Record<string, VerificationData>;
  emptyState: ReactNode;
  /** Reports whether the first question heading is on screen (drives the header title). */
  onFirstQuestionVisible?: (visible: boolean) => void;
}) {
  const endRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  // Following stops when the reader scrolls up and resumes within FOLLOW_THRESHOLD_PX of the bottom. Our own smooth scroll
  // fires scroll events too, but only ever downwards, so being far from the bottom is not enough to stop.
  const followingRef = useRef(true);
  const lastTopRef = useRef(0);
  const [away, setAway] = useState(false);
  const firstRef = useRef<HTMLDivElement>(null);
  const hasQuestion = messages.some((m) => m.role === "user");

  useEffect(() => {
    const el = firstRef.current;
    if (!onFirstQuestionVisible) return;
    if (!el) {
      onFirstQuestionVisible(false);
      return;
    }
    const observer = new IntersectionObserver(([entry]) => onFirstQuestionVisible(entry.isIntersecting), {
      threshold: 0,
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasQuestion, onFirstQuestionVisible]);
  const isLoading = status === "submitted" || status === "streaming";

  const visible = messages.filter((m) => m.role === "user" || m.role === "assistant");
  const last = visible[visible.length - 1];

  const scrollToEnd = useCallback(() => {
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
    endRef.current?.scrollIntoView?.({ behavior: reduce ? "auto" : "smooth", block: "end" });
  }, []);

  const onScroll = useCallback(() => {
    const el = scrollerRef.current;
    if (!el) return;
    if (el.scrollHeight - el.scrollTop - el.clientHeight <= FOLLOW_THRESHOLD_PX) followingRef.current = true;
    else if (el.scrollTop < lastTopRef.current) followingRef.current = false;
    lastTopRef.current = el.scrollTop;
    setAway(!followingRef.current);
  }, []);

  useEffect(() => {
    // Sending a question always returns to the bottom; streamed updates follow only a reader who is already there.
    if (last?.role === "user") {
      followingRef.current = true;
      setAway(false);
    }
    if (followingRef.current) scrollToEnd();
  }, [messages, last?.role, scrollToEnd]);

  return (
    <div className="relative min-h-0 flex-1">
      <div ref={scrollerRef} onScroll={onScroll} className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[44rem] px-5 pb-10 pt-10 sm:px-8">
          {visible.length === 0
            ? emptyState
            : visible.map((m, index) =>
                m.role === "user" ? (
                  <QuestionEntry key={m.id} ref={index === 0 ? firstRef : undefined} text={messageText(m)} first={index === 0} />
                ) : (
                  <AnswerEntry
                    key={m.id}
                    message={m}
                    storedVerification={stored?.[m.id]}
                    streaming={status === "streaming" && m.id === last?.id}
                  />
                ),
              )}
          {isLoading && last?.role === "user" && <RetrievingEntry />}
          <div ref={endRef} className="h-px" />
        </div>
      </div>
      {away && visible.length > 0 && (
        <button
          type="button"
          onClick={() => {
            followingRef.current = true;
            setAway(false);
            scrollToEnd();
          }}
          className="absolute bottom-3 left-1/2 flex min-h-11 -translate-x-1/2 items-center gap-2 rounded-md border border-rule bg-paper px-4 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-foreground motion-reduce:transition-none"
        >
          <ArrowDown className="size-4" aria-hidden="true" />
          Jump to latest
        </button>
      )}
    </div>
  );
}

export type ComposerHandle = { focus: () => void };

/** The question box. Enter sends, Shift+Enter breaks the line; grows with its content. */
export const Composer = forwardRef<
  ComposerHandle,
  {
    value: string;
    onChange: (value: string) => void;
    onSubmit: () => void;
    disabled?: boolean;
    busy?: boolean;
    placeholder?: string;
    error?: string | null;
    /** Offered next to the error when the failed question can be sent again. */
    onRetry?: () => void;
    hint?: ReactNode;
  }
>(function Composer({ value, onChange, onSubmit, disabled, busy, placeholder, error, onRetry, hint }, ref) {
  const areaRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => ({ focus: () => areaRef.current?.focus() }), []);

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 192)}px`;
  }, [value]);

  const canSend = value.trim().length > 0 && !disabled && !busy;

  return (
    <div className="shrink-0 border-t border-border bg-background px-5 pb-5 pt-4 sm:px-8">
      <form
        className="mx-auto w-full max-w-[44rem]"
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (canSend) onSubmit();
        }}
      >
        <div
          className={cn(
            "flex items-end gap-2 rounded-lg border border-rule bg-paper py-2 pl-4 pr-2 transition-[border-color,box-shadow] duration-150",
            "focus-within:border-foreground focus-within:shadow-[0_0_0_1px_var(--foreground)]",
            disabled && "opacity-70",
          )}
        >
          <label htmlFor="composer" className="sr-only">
            Ask a question about your sources
          </label>
          <textarea
            id="composer"
            ref={areaRef}
            value={value}
            rows={1}
            disabled={disabled}
            placeholder={placeholder ?? "Ask a question about your sources…"}
            aria-describedby={error ? "composer-error" : undefined}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            className="max-h-48 min-h-10 flex-1 resize-none bg-transparent py-2 text-[15px] leading-6 placeholder:text-muted-foreground focus:outline-none focus-visible:outline-none"
          />
          <button
            type="submit"
            aria-label="Send message"
            disabled={!canSend}
            className="grid size-10 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground transition-[opacity,transform] duration-150 active:translate-y-px disabled:bg-muted disabled:text-muted-foreground"
          >
            <ArrowUp className="size-4" aria-hidden="true" />
          </button>
        </div>
        <div className="mt-2 flex min-h-5 items-center justify-between gap-4 px-1 text-xs text-muted-foreground">
          {error ? (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <p id="composer-error" role="alert" className="text-destructive">
                {error}
              </p>
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="relative font-medium text-foreground underline underline-offset-2 before:absolute before:-inset-x-2 before:-inset-y-3 before:content-['']"
                >
                  Try again
                </button>
              )}
            </div>
          ) : (
            <span>{hint}</span>
          )}
          <span className={cn("hidden shrink-0 items-center gap-1", !error && "sm:inline-flex")}>
            <CornerDownLeft className="size-3" aria-hidden="true" /> to send · Shift
            <CornerDownLeft className="size-3" aria-hidden="true" /> for a new line
          </span>
        </div>
      </form>
    </div>
  );
});

/** First screen of a new question: what Scribe does, and three questions to start from. */
export function AskEmptyState({
  prompts,
  onPick,
  disabled,
}: {
  prompts: string[];
  onPick: (prompt: string) => void;
  disabled?: boolean;
}) {
  const { files, loaded, error } = useSources();
  // Nothing can be answered yet, so point at the step that comes first instead of offering questions.
  if (loaded && !error && !files.some((file) => file.status === "ready")) {
    const indexing = files.some((file) => isIndexing(file.status));
    return (
      <div className="pt-[8vh]">
        <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.022em] text-balance">
          {indexing ? "Your sources are being indexed." : files.length > 0 ? "None of your sources can be searched." : "Add a source first."}
        </h2>
        <p className="mt-3 max-w-[56ch] text-[15px] leading-7 text-muted-foreground text-pretty">
          {indexing
            ? "Questions can be answered as soon as one of them shows Ready. This page updates by itself."
            : files.length > 0
              ? "Indexing failed for each of them. The reason is shown beside the source, where you can also retry it."
              : "Answers cite only your own documents, and there are none yet. Add a PDF, Word, Markdown, text or CSV file to begin."}
        </p>
        <Link
          href="/upload"
          className="mt-6 inline-flex min-h-11 items-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
        >
          <FileUp className="size-4" aria-hidden="true" />
          {files.length > 0 ? "See your sources" : "Add a source"}
        </Link>
      </div>
    );
  }
  return (
    <div className="pt-[8vh] animate-file-in">
      <h2 className="text-[28px] font-semibold leading-tight tracking-[-0.022em] text-balance">
        Ask your sources a question.
      </h2>
      <p className="mt-3 max-w-[56ch] text-[15px] leading-7 text-muted-foreground text-pretty">
        Every statement in the answer carries an exhibit tag that opens the passage it came from. When the sources
        don&rsquo;t say something, the answer says so.
      </p>

      <h3 className="mt-10 text-xs font-semibold text-muted-foreground">Start from</h3>
      <ul className="mt-2 divide-y divide-border border-y border-border">
        {prompts.map((prompt) => (
          <li key={prompt}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(prompt)}
              className="group flex min-h-12 w-full items-center gap-3 py-3 text-left text-[15px] leading-6 transition-colors hover:text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="flex-1 text-foreground/85 group-hover:text-foreground">{prompt}</span>
              <ArrowUp
                className="size-4 rotate-45 text-muted-foreground transition-transform duration-200 ease-[var(--ease-out-quint)] group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-foreground"
                aria-hidden="true"
              />
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-6 flex items-center gap-2 text-sm text-muted-foreground">
        <FileUp className="size-4" aria-hidden="true" />
        Not in your sources?
        <Link href="/upload" className="font-medium text-foreground underline decoration-rule hover:decoration-foreground">
          Add another
        </Link>
      </p>
    </div>
  );
}
