"use client";

import { useChat } from "@ai-sdk/react";
import { useEffect, useState } from "react";
import { useChatState } from "@/components/chat-context";
import { AskEmptyState, Composer, Thread, ThreadHeader } from "@/components/workspace/thread";
import { createChat } from "@/app/chat/actions";
import { useRouter } from "next/navigation";
import { notifyChatCreated } from "@/lib/chat-events";
import { saveFirstQuestion } from "@/lib/chat/first-question";
import { beginning } from "@/lib/text";

export default function Ragchatbot() {
  const router = useRouter();
  const { messages, status } = useChat();
  const { setMessages, setStatus } = useChatState();
  const [isCreatingChat, setIsCreatingChat] = useState(false);
  const [creationError, setCreationError] = useState<string | null>(null);

  useEffect(() => {
    setMessages(messages);
  }, [messages, setMessages]);

  useEffect(() => {
    setStatus(status);
  }, [status, setStatus]);

  const [input, setInput] = useState("");
  const onboardingPrompts = [
    "What obligations and deadlines does my contract set, and for whom?",
    "Which risks do the policy documents name, and where?",
    "When is a customer eligible for a refund, and what are the exceptions?",
  ];

  const isLoading = status === "submitted" || status === "streaming";
  const isBusy = isLoading || isCreatingChat;

  const startChat = async (prompt: string) => {
    const trimmedPrompt = prompt.trim();
    if (!trimmedPrompt || isBusy) return;

    setCreationError(null);
    setIsCreatingChat(true);

    try {
      const chat = await createChat(beginning(trimmedPrompt, 50));
      notifyChatCreated({
        id: chat.id,
        title: chat.title,
      });
      saveFirstQuestion(chat.id, trimmedPrompt);
      router.push(`/chat/${chat.id}`);
    } catch (error) {
      console.error("Failed to create chat:", error);
      setCreationError("Could not start the chat. Please try again.");
    } finally {
      setIsCreatingChat(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <ThreadHeader title="New question" revealTitle={false} />
      <Thread
        messages={messages}
        status={status}
        emptyState={<AskEmptyState prompts={onboardingPrompts} onPick={(prompt) => void startChat(prompt)} disabled={isBusy} />}
      />
      <Composer
        value={input}
        onChange={setInput}
        onSubmit={() => void startChat(input)}
        busy={isBusy}
        disabled={isCreatingChat}
        placeholder={isCreatingChat ? "Starting…" : undefined}
        error={creationError}
        hint="Answers cite only your sources."
      />
    </div>
  );
}
