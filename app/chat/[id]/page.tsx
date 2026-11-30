"use client";

import { useChat, type UIMessage } from "@ai-sdk/react";
import { useEffect, useRef, useState, useMemo } from "react";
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

export default function DynamicRagChatbot() {
  const params = useParams();
  const chatId = params.id as string;
  const [initialMessages, setInitialMessages] = useState<UIMessage[]>([]);
  const [stored, setStored] = useState<Record<string, VerificationData>>({});
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let isMounted = true;
    async function fetchHistory() {
      if (!chatId) return;
      setLoaded(false);
      try {
        const history = await getChatMessages(chatId);
        const verifications = await getChatVerifications(chatId);

        const transformedMessages: UIMessage[] = history.map((msg) => {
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

        if (isMounted) {
          setInitialMessages(transformedMessages);
          setStored(verifications);
          setLoaded(true);
        }
      } catch (e) {
        console.error("Failed to load history:", e);
        if (isMounted) setLoaded(true);
      }
    }
    fetchHistory();
    return () => {
      isMounted = false;
    };
  }, [chatId]);

  return loaded ? (
    <Suspense
      fallback={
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
      }
    >
      <ChatInterface
        key={chatId}
        initialMessages={initialMessages}
        stored={stored}
        chatId={chatId}
      />
    </Suspense>
  ) : (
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
