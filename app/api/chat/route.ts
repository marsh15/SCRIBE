import { google } from "@ai-sdk/google";
import { withSupermemory } from "@supermemory/tools/ai-sdk";
import { convertToModelMessages, createUIMessageStreamResponse, stepCountIs, streamText } from "ai";
import { and, eq } from "drizzle-orm";
import { nanoid } from "nanoid";
import { after } from "next/server";
import { z } from "zod";
import { isNotAuthenticatedError } from "@/lib/auth";
import { getUsageSummary } from "@/lib/billing/usage";
import { buildSystemPrompt } from "@/lib/chat-prompt";
import { streamWithVerification, type TurnFinish } from "@/lib/chat-verify-stream";
import { boundHistory, MAX_USER_MESSAGE_CHARS, messageText } from "@/lib/chat/bound-history";
import { providerErrorText } from "@/lib/chat/error-text";
import { finishAnswer } from "@/lib/chat/finished-answer";
import { completeLegacyTraces } from "@/lib/chat/legacy-traces";
import { recordChatTokens } from "@/lib/chat/record-tokens";
import { saveAnswer, saveUserTurn } from "@/lib/chat/save-turn";
import { createSearchTool } from "@/lib/chat/search-tool";
import { db } from "@/lib/db-config";
import { chats } from "@/lib/db-schema";
import { env } from "@/lib/env";
import { requestVerification } from "@/lib/evidence/verification";
import { getRetrievalEngine, shouldUseSupermemory } from "@/lib/python-retrieval";
import { rateLimitMessage, takeRateLimit } from "@/lib/rate-limit";
import { scoped } from "@/lib/scoped";
import { SIGNED_OUT } from "@/lib/signed-out";
import { resolveWorkspace } from "@/lib/workspace";

const CHAT_MODEL_ID = env.GOOGLE_CHAT_MODEL ?? "gemini-2.5-flash";
const SUPERMEMORY_ENABLED = env.ENABLE_SUPERMEMORY === "true";

/** Model calls per turn: at most two searches, then the answer. */
const MAX_STEPS = 3;

/** Only the last message is read: the rest of the conversation is what the server stored. */
const bodySchema = z.object({
  messages: z.array(z.object({ id: z.string().optional(), role: z.string(), parts: z.array(z.unknown()).optional() })).min(1),
});

const text = (message: string, status: number, headers?: HeadersInit) => new Response(message, { status, headers });

const onError = (error: unknown) => {
  console.error("[Chat] The model provider failed:", error);
  return providerErrorText(error);
};

/** One chat turn: check the request, store the question, stream the model's answer, then store, meter and verify it. */
export async function POST(req: Request) {
  const startedAt = Date.now();
  try {
    const { userId, workspaceId } = await resolveWorkspace();
    const usageSummary = await getUsageSummary(userId);
    if (!usageSummary.allowOverage && usageSummary.projectedOverageInr > 0) {
      return Response.json(
        {
          error: "Free plan usage limit reached.",
          message: "You've used all your free quota for this billing period.",
          upgradeUrl: "/pricing",
        },
        { status: 402 },
      );
    }
    if (!env.GOOGLE_GENERATIVE_AI_API_KEY) {
      console.error("[Chat] GOOGLE_GENERATIVE_AI_API_KEY is not set.");
      return text("No AI model is set up for this site yet, so questions cannot be answered.", 503);
    }

    const body = bodySchema.safeParse(await req.json().catch(() => null));
    if (!body.success) return text("No chat messages were provided.", 400);
    const question = body.data.messages[body.data.messages.length - 1];

    // Required: persistence and usage metering are both keyed by the chat, so a turn without one would be unmetered.
    const chatId = new URL(req.url).searchParams.get("chatId");
    if (!chatId) return text("A chatId is required.", 400);
    const [ownedChat] = await scoped(workspaceId).batch([db.query.chats.findFirst({
      where: and(eq(chats.id, chatId), eq(chats.userId, userId), eq(chats.workspaceId, workspaceId)),
      columns: { id: true },
    })]);
    if (!ownedChat) return text("Chat not found.", 404);
    if (question.role !== "user") return text("The last chat message must come from the user.", 400);
    const questionText = messageText(question);
    if (questionText.length > MAX_USER_MESSAGE_CHARS) {
      return text(`Messages are limited to ${MAX_USER_MESSAGE_CHARS} characters.`, 413);
    }
    const wait = await takeRateLimit(userId, "chat");
    if (wait !== null) return text(rateLimitMessage(wait), 429, { "retry-after": String(wait) });

    const userMessageId = question.id || nanoid();
    const history = await saveUserTurn({ workspaceId, chatId, messageId: userMessageId, text: questionText });
    if (!history) return text("This message could not be added to the chat.", 409);

    const engine = getRetrievalEngine();
    const baseModel = google(CHAT_MODEL_ID);
    const requestId = nanoid(); // one paid request
    // Resolves once the answer is stored, so that its verdicts have a message to belong to.
    let turnDone!: (turn: TurnFinish) => void;
    const turnFinished = new Promise<TurnFinish>((resolve) => (turnDone = resolve));

    const result = streamText({
      model: shouldUseSupermemory(engine, SUPERMEMORY_ENABLED)
        ? withSupermemory(baseModel, { namespace: userId, id: chatId })
        : baseModel,
      messages: await convertToModelMessages(boundHistory(history)),
      tools: { searchKnowledgeBase: createSearchTool(engine, { chatId, userId, workspaceId, userMessageId }) },
      system: buildSystemPrompt(engine),
      stopWhen: stepCountIs(MAX_STEPS),
      // The last step may not search again: a turn that ended on a tool call would show no answer at all.
      prepareStep: ({ stepNumber }) => (stepNumber === MAX_STEPS - 1 ? { toolChoice: "none" } : undefined),
      onFinish: async ({ text: answerText, steps, finishReason }) => {
        const answer = finishAnswer({ text: answerText, steps, finishReason });
        let messageId: string | undefined;
        try {
          if (answer.content) {
            const { content, parts } = answer;
            messageId = await saveAnswer({ workspaceId, chatId, userMessageId, content, parts });
          }
        } catch (error) {
          console.error("[Chat] Failed to save the answer:", error);
        } finally {
          turnDone(answer.isAnswer ? { text: answerText, messageId, searches: answer.searches } : null);
        }
        await recordChatTokens({ userId, chatId, requestId, steps });
        if (messageId && answer.content) {
          await completeLegacyTraces({
            searches: answer.searches,
            workspaceId,
            assistantMessageId: messageId,
            answer: answer.content,
            totalMs: Date.now() - startedAt,
          });
        }
      },
    });

    // Read the model stream to its end even if the reader closes the tab, so the answer is saved and metered.
    after(Promise.resolve(result.consumeStream({ onError: () => {} })));

    if (engine !== "python") return result.toUIMessageStreamResponse({ onError });
    return createUIMessageStreamResponse({
      stream: streamWithVerification({
        modelStream: result.toUIMessageStream({ sendFinish: false, onError }),
        finished: turnFinished,
        verify: (turn) => requestVerification({
          userId, workspaceId, messageId: turn.messageId, text: turn.text, results: turn.searches,
        }),
        onError,
      }),
    });
  } catch (error) {
    if (isNotAuthenticatedError(error)) return text(SIGNED_OUT, 401);
    console.error("[Chat] The request failed:", error);
    return text("Scribe could not process this message. Please try again.", 500);
  }
}
