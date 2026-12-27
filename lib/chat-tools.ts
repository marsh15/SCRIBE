import type { UIMessage } from "@ai-sdk/react";
import { extractRagToolResult, searchOutage, type RagToolResult } from "@/lib/rag-types";

type ToolInvocationLike = {
  toolName?: string;
  toolCallId?: string;
  args?: unknown;
  result?: unknown;
  state?: string;
};

type MessagePartLike = {
  type?: string;
  toolName?: string;
  toolCallId?: string;
  args?: unknown;
  input?: unknown;
  result?: unknown;
  output?: unknown;
  state?: string;
};

export function getToolInvocations(message: UIMessage): ToolInvocationLike[] {
  const legacyToolInvocations = Array.isArray((message as { toolInvocations?: unknown }).toolInvocations)
    ? (((message as { toolInvocations?: unknown }).toolInvocations as ToolInvocationLike[]) ?? [])
    : [];

  const partToolInvocations = (message.parts ?? []).flatMap((part) => {
    const toolPart = part as MessagePartLike;

    if (toolPart.type === "tool-invocation") {
      return [
        {
          toolName: toolPart.toolName,
          toolCallId: toolPart.toolCallId,
          args: toolPart.args,
          result: toolPart.result,
          state: toolPart.state,
        },
      ];
    }

    if (typeof toolPart.type === "string" && toolPart.type.startsWith("tool-")) {
      return [
        {
          toolName: toolPart.type.slice(5),
          toolCallId: toolPart.toolCallId,
          args: toolPart.input ?? toolPart.args,
          result:
            toolPart.state === "output-available"
              ? toolPart.output
              : toolPart.result,
          state: toolPart.state,
        },
      ];
    }

    return [];
  });

  return [...legacyToolInvocations, ...partToolInvocations];
}

/** Completed searches belonging to one message, in invocation order. */
export function getMessageRagResults(message: UIMessage): RagToolResult[] {
  return getToolInvocations(message)
    .filter((invocation) => invocation.toolName === "searchKnowledgeBase")
    .flatMap((invocation) => {
      const result = extractRagToolResult(invocation.result);
      return result ? [result] : [];
    });
}

/**
 * The answer in an assistant message, by the rules of the server when it stores one (lib/chat/finished-answer.ts), so that a
 * live answer and its reloaded copy never differ: the text of the model's last step, without what it said before it searched
 * ("Let me look that up."), or the outage notice when no search worked. In a stored message the text stands before the searches.
 */
export function answerText(message: UIMessage): string {
  const outage = searchOutage(getMessageRagResults(message));
  if (outage?.message) return outage.message;
  const parts = message.parts ?? [];
  const lastStep = parts.findLastIndex(({ type }) => type === "step-start" || type === "tool-searchKnowledgeBase") + 1;
  return parts.slice(lastStep).map((part) => (part.type === "text" ? part.text : "")).join("");
}

export function countKnowledgeBaseInvocations(messages: UIMessage[]) {
  return messages
    .flatMap(getToolInvocations)
    .filter((invocation) => invocation.toolName === "searchKnowledgeBase")
    .length;
}

export function getLastKnowledgeBaseInvocation(messages: UIMessage[]) {
  return messages
    .flatMap(getToolInvocations)
    .filter((invocation) => invocation.toolName === "searchKnowledgeBase")
    .pop();
}
