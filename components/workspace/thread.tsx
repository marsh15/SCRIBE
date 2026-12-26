"use client";

import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import type { UIMessage } from "@ai-sdk/react";
import Link from "next/link";
import { PhoneBar } from "@/components/workspace/pane";
import { Button } from "@/components/ui/button";
import { CitedMarkdown } from "@/components/cited-markdown";
import { collectEvidenceByLabel } from "@/lib/evidence/citations";
import { verificationFromParts, type VerificationData } from "@/lib/evidence/verification";
import { answerText, getMessageRagResults } from "@/lib/chat-tools";
import { isIndexing, useSources } from "@/components/sources-context";
import { cn } from "@/lib/utils";

/** The text of a question. For an answer see `answerText`. */
export const questionText = (message: UIMessage) => message.parts.map((part) => (part.type === "text" ? part.text : "")).join("");

/** The column that the sheets and the composer share. Its width decides whether a sheet has a margin (globals.css, `@container thread`). */
export const COLUMN = "@container/thread mx-auto w-full max-w-[53rem] sm:pl-3";

/**
 * The title of the page. While the question can be read on its sheet the title is there for screen readers only; it comes down over the
 * sheet once the question has scrolled away. A phone has no source list beside it, so there the name and "New question" stand above.
 */
export function ThreadHeader({ title, revealTitle = true }: { title: string; revealTitle?: boolean }) {
  return (
    <header className="relative z-10 shrink-0">
      <PhoneBar
        action={
          <Button asChild variant="link">
            <Link href="/chat">New question</Link>
          </Button>
        }
      />
      <div
        className={cn(
          "absolute inset-x-0 top-full bg-desk transition-[opacity,translate] duration-150 ease-out",
          !revealTitle && "pointer-events-none -translate-y-2 opacity-0",
        )}
      >
        <div className={COLUMN}>
          <h1 className="truncate px-[18px] py-2.5 font-serif text-base text-pen sm:pl-0 sm:pr-10">{title}</h1>
        </div>
      </div>
    </header>
  );
}

/** What the person asked, in their pen, at the head of the sheet. */
export const QuestionEntry = forwardRef<HTMLDivElement, { text: string }>(function QuestionEntry({ text }, ref) {
  return (
    <div ref={ref}>
      <h2 className={cn("asked whitespace-pre-line", text.length > 240 && "asked-long")}>{text}</h2>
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
  const text = answerText(message);
  // The model failed before its first word. The error is at the composer; an empty answer to inspect would only confuse.
  if (!text && !streaming && evidence.size === 0) return null;
  return (
    <article aria-label="Answer" className="mt-4 @min-[660px]/thread:mt-5">
      {!text && streaming ? (
        <Waiting>{evidence.size === 0 ? "Searching your sources" : "Writing the answer"}</Waiting>
      ) : (
        <CitedMarkdown
          inspectable
          retrievalResults={retrievalResults}
          evidence={evidence}
          verification={verificationFromParts(message.parts) ?? storedVerification}
          streaming={streaming}
          text={text}
        />
      )}
    </article>
  );
});

/** What happens until the first word of the answer. It stands where that word will stand. */
function Waiting({ children }: { children: string }) {
  return (
    <p role="status" className="caret pb-2 font-serif text-[1.0625rem] leading-[1.62] text-quiet">
      {children}
    </p>
  );
}

/** Shown between sending and the first part of the answer. */
export function RetrievingEntry() {
  return (
    <div className="mt-4 @min-[660px]/thread:mt-5">
      <Waiting>Searching your sources</Waiting>
    </div>
  );
}

/** A question and what came back lie on one sheet. */
function sheetsOf(messages: UIMessage[]): UIMessage[][] {
  const sheets: UIMessage[][] = [];
  for (const message of messages) {
    if (message.role === "user" || sheets.length === 0) sheets.push([message]);
    else sheets.at(-1)!.push(message);
  }
  return sheets;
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
      <div ref={scrollerRef} onScroll={onScroll} className="h-full overflow-y-auto overflow-x-hidden">
        <div className={cn(COLUMN, "pb-8 lg:pt-5")}>
          {visible.length === 0
            ? emptyState
            : sheetsOf(visible).map((sheet, index, all) => (
                // The sheet that was just asked for is laid down; the ones that were there before stay where they are.
                <section key={sheet[0].id} className={cn("sheet sheet-page", index > 0 && "mt-4", isLoading && index === all.length - 1 && "lay-down")}>
                  {sheet.map((m) =>
                    m.role === "user" ? (
                      <QuestionEntry key={m.id} ref={index === 0 ? firstRef : undefined} text={questionText(m)} />
                    ) : (
                      <AnswerEntry
                        key={m.id}
                        message={m}
                        storedVerification={stored?.[m.id]}
                        streaming={status === "streaming" && m.id === last?.id}
                      />
                    ),
                  )}
                  {isLoading && index === all.length - 1 && last?.role === "user" && <RetrievingEntry />}
                </section>
              ))}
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
          className="sheet absolute bottom-3 left-1/2 min-h-11 -translate-x-1/2 px-4 font-semibold text-pen"
        >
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
    <div className="shrink-0 pt-2 lg:pb-4">
      <form
        className={cn(COLUMN, "group/ask")}
        onSubmit={(event: FormEvent) => {
          event.preventDefault();
          if (canSend) onSubmit();
        }}
      >
        {error && (
          <div className="flex flex-wrap items-center gap-x-4 px-[18px] pb-1 sm:px-0">
            <p id="composer-error" role="alert" className="py-2 font-medium text-red">
              {error}
            </p>
            {onRetry && (
              <Button type="button" variant="link" className="px-0" onClick={onRetry}>
                Try again
              </Button>
            )}
          </div>
        )}
        <div
          className={cn(
            "sheet flex items-end gap-3 py-2 pl-[18px] pr-2 max-sm:rounded-none sm:mr-10 @min-[660px]/thread:pl-[46px]",
            "focus-within:outline-2 focus-within:outline-pen",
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
            placeholder={placeholder ?? "Ask about your sources"}
            aria-describedby={error ? "composer-error" : undefined}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (canSend) onSubmit();
              }
            }}
            className="max-h-48 min-h-11 flex-1 resize-none bg-transparent py-2.5 font-serif text-[1.0625rem] leading-6 text-pen placeholder:text-quiet focus:outline-none focus-visible:outline-none"
          />
          <Button type="submit" disabled={!canSend}>Ask</Button>
        </div>
        {/* On a phone the line would only take room from the answer. */}
        <p className="flex h-7 items-end gap-4 text-xs text-desk-quiet max-sm:hidden sm:mr-10">
          <span>{hint}</span>
          <span className="ml-auto hidden group-focus-within/ask:inline">Shift and Enter for a new line</span>
        </p>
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
      <div className="px-[18px] pt-[9vh] sm:px-0">
        <h2 className="max-w-[20ch] text-balance font-serif text-2xl">
          {indexing ? "Your sources are being indexed." : files.length > 0 ? "None of your sources can be searched." : "Add a source first."}
        </h2>
        <p className="mt-3 max-w-[54ch] text-pretty text-base text-desk-quiet">
          {indexing
            ? "Questions can be answered as soon as one of them shows Ready. This page updates by itself."
            : files.length > 0
              ? "Indexing failed for each of them. The reason is shown beside the source, where you can also retry it."
              : "Answers cite only your own documents, and there are none yet. Add a PDF, Word, Markdown, text or CSV file to begin."}
        </p>
        <Button asChild className="mt-6">
          <Link href="/upload">{files.length > 0 ? "See your sources" : "Add a source"}</Link>
        </Button>
      </div>
    );
  }
  return (
    <div className="px-[18px] pt-[9vh] sm:px-0">
      <h2 className="text-balance font-serif text-2xl">Ask your sources a question.</h2>
      <p className="mt-3 max-w-[54ch] text-pretty text-base text-desk-quiet">
        Each sentence shows the number of the passage it rests on, or says that it has none. When your sources don&rsquo;t say
        something, the answer says so.
      </p>

      <h3 className="mt-10 text-desk-quiet">For example</h3>
      <ul className="mt-1">
        {prompts.map((prompt) => (
          <li key={prompt}>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onPick(prompt)}
              className="min-h-11 py-2 text-left font-serif text-lg text-pen underline-offset-4 hover:underline disabled:cursor-not-allowed disabled:opacity-50"
            >
              {prompt}
            </button>
          </li>
        ))}
      </ul>

      <p className="mt-8 text-desk-quiet">
        Not in your sources?{" "}
        <Link href="/upload" className="font-semibold text-pen hover:underline">
          Add another
        </Link>
      </p>
    </div>
  );
}
