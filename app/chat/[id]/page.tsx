"use client";

import { useChat, type UIMessage } from "@ai-sdk/react";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { useChatState } from "@/components/chat-context";
import { AskEmptyState, Composer, Thread, ThreadHeader, messageText } from "@/components/workspace/thread";
import { getChatMessages, getChatVerifications } from "@/app/chat/actions";
import type { VerificationData } from "@/lib/evidence/verification";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { DefaultChatTransport } from "ai";

type StoredPart = {
  type?: string;
  text?: string;
};

function getChatErrorText(error: unknown) {
  if (!error) return null;
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "The AI response failed. Please try again.";
}

/** Stored history for the chat. The chat is only interactive once it is known, so an error never looks like an empty chat. */
type HistoryState =
  | { status: "loading" }
  | { status: "ready"; messages: UIMessage[]; stored: Record<string, VerificationData> }
  | { status: "error"; error: string };

function LoadingConversation() {
  return (
    <div className="flex h-full flex-col bg-background" aria-busy="true">
      <div className="h-14 border-b border-border" />
      <div className="mx-auto w-full max-w-[44rem] px-8 pt-10">
        <div className="h-5 w-2/3 rounded-sm bg-muted" />
        <div className="mt-6 space-y-3">
          <div className="h-3 rounded-sm bg-muted" />
          <div className="h-3 w-11/12 rounded-sm bg-muted" />
          <div className="h-3 w-4/5 rounded-sm bg-muted" />
        </div>
        <span className="sr-only">Loading the conversation…</span>
      </div>
    </div>
  );
}

export default function DynamicRagChatbot() {
  const params = useParams();
  const chatId = params.id as string;
  const [history, setHistory] = useState<HistoryState>({ status: "loading" });
  // Request generation: a response for a previous chat (or an earlier retry) is dropped.
  const historyRequest = useRef(0);

  const loadHistory = useCallback(async () => {
    if (!chatId) return;
    const generation = ++historyRequest.current;
    setHistory({ status: "loading" });
    try {
      const result = await getChatMessages(chatId);
      if (generation !== historyRequest.current) return;
      if (!result.ok) {
        setHistory({ status: "error", error: result.error });
        return;
      }
      const verifications = await getChatVerifications(chatId);
      if (generation !== historyRequest.current) return;

      const transformedMessages: UIMessage[] = result.data.map((msg) => {
        const storedParts = ((msg.parts as StoredPart[] | null) ?? []);
        const hasTextPart = storedParts.some((p) => p.type === "text");
        const parts = hasTextPart
          ? storedParts
          : [{ type: "text", text: msg.content }, ...storedParts];

        return {
          id: msg.id,
          role: (msg.role === "data" ? "system" : msg.role) as
            | "user"
            | "assistant"
            | "system",
          content: msg.content,
          parts,
        } as any;
      });

      setHistory({ status: "ready", messages: transformedMessages, stored: verifications });
    } catch (e) {
      console.error("Failed to load history:", e);
      if (generation === historyRequest.current) {
        setHistory({ status: "error", error: "Could not load this conversation." });
      }
    }
  }, [chatId]);

  useEffect(() => {
    void loadHistory();
    return () => {
      historyRequest.current += 1;
    };
  }, [loadHistory]);

  if (history.status === "loading") return <LoadingConversation />;

  if (history.status === "error") {
    return (
      <div className="flex h-full flex-col bg-background">
        <div className="h-14 shrink-0 border-b border-border" />
        <div role="alert" className="mx-auto w-full max-w-[44rem] px-8 pt-10">
          <h2 className="text-lg font-semibold">This conversation could not be loaded</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {history.error} Nothing has been sent or changed. Try again in a moment.
          </p>
          <button
            type="button"
            onClick={() => void loadHistory()}
            className="mt-4 inline-flex min-h-11 items-center rounded-md border border-rule px-4 text-sm font-medium hover:bg-muted"
          >
            Try again
          </button>
        </div>
      </div>
    );
  }

  return (
    <Suspense fallback={<LoadingConversation />}>
      <ChatInterface
        key={chatId}
        initialMessages={history.messages}
        stored={history.stored}
        chatId={chatId}
      />
    </Suspense>
  );
}

function ChatInterface({
  initialMessages,
  stored,
  chatId,
}: {
  initialMessages: UIMessage[];
  stored: Record<string, VerificationData>;
  chatId: string;
}) {
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: `/api/chat?chatId=${chatId}`,
      }),
    [chatId],
  );

  const { messages, status, sendMessage, error, clearError } = useChat({
    messages: initialMessages,
    transport,
  });

  const { setMessages, setStatus } = useChatState();

  useEffect(() => {
    setMessages(messages);
  }, [messages, setMessages]);

  useEffect(() => {
    setStatus(status);
  }, [status, setStatus]);

  const [input, setInput] = useState("");
  const [submitError, setSubmitError] = useState<string | null>(null);
  const onboardingPrompts = [
    "Summarize what these sources cover, one line per source.",
    "What deadlines and obligations appear across the files?",
    "Draft a customer reply on the refund policy, with citations.",
  ];
  const isLoading = status === "submitted" || status === "streaming";
  const searchParams = useSearchParams();
  const initialSendDone = useRef(false);
  const initialQuery = searchParams.get("q");

  useEffect(() => {
    if (!initialQuery || initialMessages.length > 0 || initialSendDone.current) {
      return;
    }

    let cancelled = false;
    initialSendDone.current = true;
    // Consume the URL prompt before streaming so a remount cannot send it again.
    const url = new URL(window.location.href);
    url.searchParams.delete("q");
    window.history.replaceState(window.history.state, "", url);
    setSubmitError(null);
    clearError();

    const sendInitialQuery = async () => {
      try {
        await sendMessage({ text: initialQuery });
      } catch (error) {
        console.error("Failed to send initial chat message:", error);
        if (!cancelled) {
          setSubmitError(getChatErrorText(error));
        }
      }
    };

    void sendInitialQuery();

    return () => {
      cancelled = true;
    };
  }, [initialQuery, initialMessages.length, sendMessage, clearError]);

  const submitMessage = async (text: string) => {
    const trimmedText = text.trim();
    if (!trimmedText || isLoading) return;

    setSubmitError(null);
    clearError();

    try {
      await sendMessage({ text: trimmedText });
    } catch (error) {
      console.error("Failed to send chat message:", error);
      setSubmitError(getChatErrorText(error));
    }
  };

  const firstQuestion = messages.find((m) => m.role === "user");
  const [questionInView, setQuestionInView] = useState(false);

  return (
    <div className="flex h-full flex-col bg-background">
      <ThreadHeader
        title={firstQuestion ? messageText(firstQuestion) : "Question"}
        revealTitle={!questionInView}
      />
      <Thread
        messages={messages}
        status={status}
        stored={stored}
        onFirstQuestionVisible={setQuestionInView}
        emptyState={<AskEmptyState prompts={onboardingPrompts} onPick={(prompt) => void submitMessage(prompt)} disabled={isLoading} />}
      />
      <Composer
        value={input}
        onChange={setInput}
        onSubmit={() => {
          const text = input;
          setInput("");
          void submitMessage(text);
        }}
        busy={isLoading}
        placeholder={messages.length ? "Ask a follow-up…" : undefined}
        error={submitError || (error ? getChatErrorText(error) : null)}
        hint={isLoading ? "Answering…" : "Answers cite only your sources."}
      />
    </div>
  );
}
