import {
  streamText,
  type UIMessage,
  convertToModelMessages,
  tool,
  stepCountIs,
  createUIMessageStreamResponse,
} from "ai";
import { after, NextResponse } from "next/server";
import { google } from "@ai-sdk/google";
import { withSupermemory } from "@supermemory/tools/ai-sdk";
import { z } from "zod";
import { nanoid } from "nanoid";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db-config";
import { chatMessages, chats, claimVerifications } from "@/lib/db-schema";
import { searchDocuments } from "@/lib/search";
import { env } from "@/lib/env";
import { scoped } from "@/lib/scoped";
import { resolveWorkspace } from "@/lib/workspace";
import { isNotAuthenticatedError } from "@/lib/auth";
import { boundHistory, MAX_USER_MESSAGE_CHARS, messageText } from "@/lib/chat/bound-history";
import { getUsageSummary, recordUsageEvent } from "@/lib/billing/usage";
import {
  buildRagToolResult,
  completeRagTrace,
  recordRagEvaluation,
  recordRagTrace,
} from "@/lib/rag-observability";
import { rateLimitMessage, takeRateLimit } from "@/lib/rate-limit";
import { evaluateRagAnswer } from "@/lib/rag-eval";
import {
  createTurnRetriever,
  getRetrievalEngine,
  modelOutputForSearch,
  shouldUseSupermemory,
  SEARCH_UNAVAILABLE_MESSAGE,
} from "@/lib/python-retrieval";
import { ensureStructuredAnswer } from "@/lib/chat-answer";
import { saveUserTurn } from "@/lib/chat/save-turn";
import { buildSystemPrompt } from "@/lib/chat-prompt";
import { extractRagToolResult, type RagToolResult } from "@/lib/rag-types";
import { streamWithVerification, type TurnFinish } from "@/lib/chat-verify-stream";
import { requestVerification } from "@/lib/evidence/verification";

export type ChatMessage = UIMessage;

const CHAT_MODEL_ID = env.GOOGLE_CHAT_MODEL ?? "gemini-2.5-flash";
const SUPERMEMORY_ENABLED = env.ENABLE_SUPERMEMORY === "true";

type UsageLike = {
  inputTokens?: number;
  outputTokens?: number;
};

type FinishEventLike = {
  response?: ResponseLike;
  text?: string;
  steps?: { usage?: UsageLike }[];
  finishReason?: string;
};

/** Model calls per turn: at most two searches, then the answer. */
const MAX_STEPS = 3;

type ToolCallLike = {
  type?: string;
  toolName?: string;
  args?: unknown;
  toolCallId?: string;
};

type ToolResultLike = {
  type?: string;
  toolCallId?: string;
  output?: unknown;
  result?: unknown;
};

type ResponseLike = {
  messages?: Array<{
    content?: unknown;
  }>;
};

function getErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;

  try {
    return JSON.stringify(error);
  } catch {
    return "Unknown error";
  }
}

function formatChatError(error: unknown) {
  const message = getErrorMessage(error);

  if (/api[_\s-]?key|API_KEY_INVALID|unauthorized|authentication/i.test(message)) {
    return "Gemini is not responding because the configured Google Generative AI API key is missing or invalid. Add a valid GOOGLE_GENERATIVE_AI_API_KEY and retry.";
  }

  if (/quota|rate.?limit|429/i.test(message)) {
    return "Gemini is temporarily unavailable because the API quota or rate limit was reached. Please retry after the provider limit resets.";
  }

  if (/model.*not.*found|not found.*model|404/i.test(message)) {
    return `Gemini model ${CHAT_MODEL_ID} is not available for this API key. Set GOOGLE_CHAT_MODEL to an enabled Gemini model and retry.`;
  }

  return "The AI provider failed before a response could be completed. Please retry after checking the server logs.";
}

export async function POST(req: Request) {
  const requestStart = Date.now();
  try {
    const { userId, workspaceId } = await resolveWorkspace();
    const usageSummary = await getUsageSummary(userId);
    if (!usageSummary.allowOverage && usageSummary.projectedOverageInr > 0) {
      return NextResponse.json(
        {
          error: "Free plan usage limit reached.",
          message: "You've used all your free quota for this billing period.",
          upgradeUrl: "/pricing",
        },
        { status: 402 }
      );
    }
    if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) {
      return new Response(
        "Gemini is not configured. Set GOOGLE_GENERATIVE_AI_API_KEY and retry.",
        { status: 503 }
      );
    }

    const { messages }: { messages: ChatMessage[] } = await req.json();
    if (!Array.isArray(messages) || messages.length === 0) {
      return new Response("No chat messages were provided.", { status: 400 });
    }

    const url = new URL(req.url);
    // Required: persistence and usage metering are both keyed by the chat, so a turn without one would be unmetered.
    const chatId = url.searchParams.get("chatId");
    if (!chatId) return new Response("A chatId is required.", { status: 400 });
    const [ownedChat] = await scoped(workspaceId).batch([db.query.chats.findFirst({
      where: and(eq(chats.id, chatId), eq(chats.userId, userId), eq(chats.workspaceId, workspaceId)),
      columns: { id: true },
    })]);
    if (!ownedChat) return new Response("Chat not found.", { status: 404 });
    const lastUserMessage = messages[messages.length - 1];
    if (lastUserMessage?.role !== "user") {
      return new Response("The last chat message must come from the user.", { status: 400 });
    }
    if (messageText(lastUserMessage).length > MAX_USER_MESSAGE_CHARS) {
      return new Response(`Messages are limited to ${MAX_USER_MESSAGE_CHARS} characters.`, { status: 413 });
    }
    const wait = await takeRateLimit(userId, "chat");
    if (wait !== null) {
      return new Response(rateLimitMessage(wait), { status: 429, headers: { "retry-after": String(wait) } });
    }
    const userMessageId = lastUserMessage.id || nanoid();
    const requestId = nanoid(); // one paid request; a database retry of its usage rows must not count it twice

    const baseModel = google(CHAT_MODEL_ID);
    const retrievalEngine = getRetrievalEngine();
    const model = shouldUseSupermemory(retrievalEngine, SUPERMEMORY_ENABLED)
      ? withSupermemory(baseModel, { namespace: userId, id: chatId })
      : baseModel;

    // Only the new message is taken from the request; the rest of the conversation is what the server stored.
    const history = await saveUserTurn({ workspaceId, chatId, messageId: userMessageId, text: messageText(lastUserMessage) });
    if (!history) return new Response("This message could not be added to the chat.", { status: 409 });

    const ragToolResults: RagToolResult[] = [];
    // One retriever per turn: E-labels are unique across every search of this turn (D14).
    const retrieveForTurn = createTurnRetriever();

    const userTools = {
      searchKnowledgeBase: tool({
        description: "Search the knowledge base for relevant information",
        inputSchema: z.object({
          query: z.string().describe("The search query to find relevant documents"),
        }),
        // INV-13: the model receives only the labelled, delimited context of a Python search, never raw chunks.
        toModelOutput: ({ output }) =>
          modelOutputForSearch(output) ?? { type: "json", value: output as never },
        execute: async ({ query }) => {
          if (retrievalEngine === "python") {
            // workspace comes from resolveWorkspace(), never from the request body (INV-15)
            const pyResult = await retrieveForTurn({ query, userId, workspaceId });
            ragToolResults.push(pyResult);
            return pyResult;
          }
          try {
            const search = await searchDocuments(query, userId, workspaceId, 10, 0.3);
            let toolResult = buildRagToolResult(search);

            try {
              toolResult = await recordRagTrace({ chatId, userId, workspaceId, userMessageId, search });
            } catch (traceError) {
              console.error("[RAG] Failed to record retrieval trace:", traceError);
            }

            ragToolResults.push(toolResult);
            return toolResult;
          } catch (error) {
            console.error("Search error:", error);
            return {
              type: "rag_search_result",
              query,
              status: "failed",
              message: "Error searching the knowledge base.",
              context: "Error searching the knowledge base.",
              timings: { embeddingMs: 0, retrievalMs: 0, totalMs: 0 },
              topK: 10,
              threshold: 0.3,
              chunks: [],
            };
          }
        },
      }),
    };

    // T26: the turn's outcome for post-stream verification (Python engine only; legacy path is unchanged).
    const turn: { text: string; messageId?: string; skip?: boolean } = { text: "" };
    let turnDone!: (t: TurnFinish) => void;
    const turnFinished = new Promise<TurnFinish>((resolve) => (turnDone = resolve));

    const result = streamText({
      model,
      messages: await convertToModelMessages(boundHistory(history)),
      tools: userTools,
      system: buildSystemPrompt(retrievalEngine),
      stopWhen: stepCountIs(MAX_STEPS),
      // The last step may not search again: a turn that ended on a tool call would show no answer at all.
      prepareStep: ({ stepNumber }) => (stepNumber === MAX_STEPS - 1 ? { toolChoice: "none" } : undefined),
      onFinish: async ({ response, text, steps, finishReason }: FinishEventLike) => {
        // Every step is a paid model call; the event's own `usage` covers only the last one.
        const tokens = (key: keyof UsageLike) => (steps ?? []).reduce((sum, step) => sum + (step.usage?.[key] ?? 0), 0);
        const inputTokens = tokens("inputTokens");
        const outputTokens = tokens("outputTokens");
        turn.text = text ?? "";
        try {
        try {
          // User message was already saved before the stream started — only save assistant response here
          const assistantParts: Array<{
            type: string;
            text?: string;
            toolName?: string;
            args?: unknown;
            toolCallId?: string;
            result?: unknown;
          }> = [];

          const responseContent = (response?.messages ?? []).flatMap((message) => {
            const content = message.content;
            if (!Array.isArray(content)) return [] as Array<ToolCallLike | ToolResultLike>;
            return content.filter(
              (item): item is ToolCallLike | ToolResultLike =>
                typeof item === "object" &&
                item !== null &&
                "type" in item &&
                ((item as ToolCallLike).type === "tool-call" ||
                  (item as ToolResultLike).type === "tool-result"),
            );
          });

          const toolCalls = responseContent.filter(
            (item): item is ToolCallLike => item.type === "tool-call",
          );

          const toolResults = new Map(
            responseContent
              .filter((item): item is ToolResultLike => item.type === "tool-result")
              .map((item) => [
                item.toolCallId ?? "",
                item.output ?? item.result,
              ]),
          );

          const ragResultsFromResponse = Array.from(toolResults.values())
            .map(extractRagToolResult)
            .filter((result): result is RagToolResult => result !== null);
          const completedRagResults =
            ragResultsFromResponse.length > 0 ? ragResultsFromResponse : ragToolResults;
          const searchUnavailable = completedRagResults.some(
            (result) => result.status === "unavailable",
          );
          // INV-16 / B4: never persist an answer that has no evidence behind it.
          // A turn that ends on an error or right after a search has no answer, only a fragment ("Let me look that up.").
          const failed = finishReason === "error" || finishReason === "tool-calls";
          turn.skip = searchUnavailable || failed;
          const finalText = searchUnavailable
            ? SEARCH_UNAVAILABLE_MESSAGE
            : failed ? "" : ensureStructuredAnswer(text ?? "");

          if (finalText) {
            assistantParts.push({ type: "text", text: finalText });
          }

          for (const call of toolCalls) {
            assistantParts.push({
              type: "tool-invocation",
              toolName: call.toolName,
              args: call.args,
              toolCallId: call.toolCallId,
              result: call.toolCallId ? toolResults.get(call.toolCallId) : undefined,
            });
          }

          // An empty answer must not be stored: it would be replayed to the model on every later turn. The id comes from the
          // question, so a retry after a lost connection replaces the first answer instead of adding a second one.
          const assistantMessageId = finalText ? `${userMessageId}:answer` : undefined;
          if (assistantMessageId) {
            const content = { content: finalText, parts: assistantParts as never };
            await scoped(workspaceId).batch([
              // Verdicts on a replaced answer must not be shown for the new one.
              db.delete(claimVerifications).where(and(
                eq(claimVerifications.workspaceId, workspaceId),
                eq(claimVerifications.messageId, assistantMessageId),
              )),
              db.insert(chatMessages)
                .values({ id: assistantMessageId, chatId, role: "assistant", ...content })
                .onConflictDoUpdate({
                  target: chatMessages.id,
                  set: content,
                  // Message ids come from the client: never write to a row of another chat.
                  setWhere: and(eq(chatMessages.chatId, chatId), eq(chatMessages.role, "assistant")),
                }),
            ]);
            turn.messageId = assistantMessageId;
          }

          const totalRequestMs = Math.max(0, Date.now() - requestStart);
          for (const ragResult of completedRagResults) {
            // Python traces live in retrieval_traces, written by the Python service.
            if (!assistantMessageId || !ragResult.traceId || ragResult.engine === "python") continue;

            try {
              const generationMs = Math.max(
                0,
                totalRequestMs - ragResult.timings.totalMs
              );
              await completeRagTrace({
                traceId: ragResult.traceId,
                workspaceId,
                assistantMessageId,
                generationMs,
                totalMs: totalRequestMs,
              });

              const evaluation = await evaluateRagAnswer({
                traceId: ragResult.traceId,
                question: ragResult.query,
                answer: finalText,
                chunks: ragResult.chunks,
              });
              await recordRagEvaluation(evaluation, workspaceId);
            } catch (traceError) {
              console.error("[RAG] Failed to complete trace or evaluation:", traceError);
            }
          }

          if (inputTokens > 0) {
            await recordUsageEvent({
              userId,
              idempotencyKey: `chat:${requestId}:input`,
              metric: "model_input_tokens",
              quantity: inputTokens,
              unit: "tokens",
              sourceType: "chat",
              sourceId: chatId,
              isEstimated: false,
            });
          }

          if (outputTokens > 0) {
            await recordUsageEvent({
              userId,
              idempotencyKey: `chat:${requestId}:output`,
              metric: "model_output_tokens",
              quantity: outputTokens,
              unit: "tokens",
              sourceType: "chat",
              sourceId: chatId,
              isEstimated: false,
            });
          }
        } catch (error) {
          console.error("Failed to save assistant message or usage in onFinish", error);
        }
        } finally {
          turnDone({ ...turn });
        }
      },
    });

    // Read the model stream to its end even if the reader closes the tab, so the answer is saved and metered.
    after(Promise.resolve(result.consumeStream({ onError: () => {} })));

    if (retrievalEngine === "python") {
      const stream = streamWithVerification({
        modelStream: result.toUIMessageStream({ sendFinish: false }),
        finished: turnFinished,
        verify: (t) =>
          requestVerification({ userId, workspaceId, messageId: t.messageId, text: t.text, results: ragToolResults }),
        onError: (error) => {
          console.error("[Chat] Stream failed:", error);
          return formatChatError(error);
        },
      });
      return createUIMessageStreamResponse({ stream });
    }

    return result.toUIMessageStreamResponse({
      onError: (error) => {
        const formatted = formatChatError(error);
        console.error("[Chat] Stream failed:", error);
        return formatted;
      },
    });
  } catch (error) {
    if (isNotAuthenticatedError(error)) return new Response("Not authenticated", { status: 401 });
    console.error("Error streaming chat completion:", error);
    return new Response(formatChatError(error), { status: 500 });
  }
}
