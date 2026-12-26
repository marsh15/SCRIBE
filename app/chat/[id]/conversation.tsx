"use client";

import { useChat, type UIMessage } from "@ai-sdk/react";
import { useCallback, useEffect, useRef, useState, useMemo } from "react";
import { useChatState } from "@/components/chat-context";
import { AskEmptyState, Composer, Thread, ThreadHeader, questionText } from "@/components/workspace/thread";
import { getChatMessages, getChatVerifications } from "@/app/chat/actions";
import type { VerificationData } from "@/lib/evidence/verification";
import { answerText } from "@/lib/chat-tools";
import { chatErrorText } from "@/lib/chat/error-text";
import { takeFirstQuestion } from "@/lib/chat/first-question";
import { DefaultChatTransport } from "ai";

type StoredPart = {
  type?: string;
  text?: string;
};

/** Stored history for the chat. The chat is only interactive once it is known, so an error never looks like an empty chat. */
type HistoryState =
  | { status: "loading" }
  | { status: "ready"; messages: UIMessage[]; stored: Record<string, VerificationData> }
  | { status: "error"; error: string };

export function LoadingConversation() {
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

export function Conversation({ chatId }: { chatId: string }) {
  const [history, setHistory] = useState<HistoryState>({ status: "loading" });
  // Request generation: a response for a previous chat (or an earlier retry) is dropped.
  const historyRequest = useRef(0);

  const loadHistory = useCallback(async () => {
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
    <ChatInterface
      key={chatId}
      initialMessages={history.messages}
      stored={history.stored}
      chatId={chatId}
    />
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
        // The server keeps the conversation and reads only the new question. Sending the whole thread, search results
        // included, would make a long chat hit the request size limit and stop working.
        prepareSendMessagesRequest: ({ messages }) => ({ body: { messages: messages.slice(-1) } }),
      }),
    [chatId],
  );

  const { messages, status, sendMessage, regenerate, error, clearError } = useChat({
    messages: initialMessages,
    transport,
    // Not on every token: when many arrive at once, as after a stalled connection, React gives up on so many updates in a row
    // and the answer breaks off.
    experimental_throttle: 50,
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

  useEffect(() => {
    // Taken before streaming, so a remount cannot send it again.
    const firstQuestion = takeFirstQuestion(chatId);
    if (!firstQuestion || initialMessages.length > 0) return;

    let cancelled = false;
    setSubmitError(null);
    clearError();

    const sendInitialQuery = async () => {
      try {
        await sendMessage({ text: firstQuestion });
      } catch (error) {
        console.error("Failed to send initial chat message:", error);
        if (!cancelled) {
          setSubmitError(chatErrorText(error));
        }
      }
    };

    void sendInitialQuery();

    return () => {
      cancelled = true;
    };
  }, [chatId, initialMessages.length, sendMessage, clearError]);

  const submitMessage = async (text: string) => {
    const trimmedText = text.trim();
    if (!trimmedText || isLoading) return;

    setSubmitError(null);
    clearError();

    try {
      await sendMessage({ text: trimmedText });
    } catch (error) {
      console.error("Failed to send chat message:", error);
      setSubmitError(chatErrorText(error));
    }
  };

  // An answer is stored when it is finished. So a question that stands alone after a reload has failed, or its answer is still being
  // written. A model can also end without a word.
  const last = messages.at(-1);
  const unanswered =
    status !== "ready" || !last
      ? null
      : last.role === "user"
        ? "There is no answer to this question yet. Reload the page in a moment, or try again."
        : answerText(last)
          ? null
          : "This question has not been answered.";

  const firstQuestion = messages.find((m) => m.role === "user");
  const [questionInView, setQuestionInView] = useState(false);

  return (
    <div className="flex h-full flex-col bg-background">
      <ThreadHeader
        title={firstQuestion ? questionText(firstQuestion) : "Question"}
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
        error={submitError || (error ? chatErrorText(error) : unanswered)}
        // Resends the last question with its own message id, which the server treats as a retry.
        onRetry={(error || unanswered) && !isLoading ? () => void regenerate() : undefined}
        hint={isLoading ? "Answering…" : "Answers cite only your sources."}
      />
    </div>
  );
}
