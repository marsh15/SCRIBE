import { extractRagToolResult, searchOutage, type RagToolResult } from "@/lib/rag-types";

type SearchCall = { toolCallId: string; toolName: string; input?: unknown; output?: unknown };
type FinishedStep = { toolResults?: readonly SearchCall[] };

export type StoredPart =
  | { type: "text"; text: string }
  | { type: "tool-invocation"; toolName: string; toolCallId: string; args: unknown; result: unknown };

export type FinishedAnswer = {
  /** What to store. Null when the turn produced no answer. */
  content: string | null;
  parts: StoredPart[];
  searches: RagToolResult[];
  /** True when `content` is the model's own answer, i.e. there is something to verify. */
  isAnswer: boolean;
};

/**
 * What a chat keeps of a search: the evidence references, scores and short previews that the page shows. Not the passages
 * themselves, which would be a second copy of the document text in every answer that used it.
 */
function forStorage(output: unknown): unknown {
  const result = extractRagToolResult(output);
  if (!result) return output;
  return { ...result, context: "", chunks: result.chunks.map((chunk) => ({ ...chunk, content: "" })) };
}

/**
 * Decide what a finished turn stores. The searches are read from the SDK's own steps: `response.messages` holds what the
 * model was shown, which is plain text without the evidence ids that a citation needs after a reload.
 */
export function finishAnswer(turn: { text: string; finishReason?: string; steps: readonly FinishedStep[] }): FinishedAnswer {
  const calls = turn.steps.flatMap((step) => step.toolResults ?? []);
  const searches = calls.map((call) => extractRagToolResult(call.output)).filter((result) => result !== null);

  const outage = searchOutage(searches);
  // A turn that ends on an error or right after a search has no answer, only a fragment ("Let me look that up.").
  const unfinished = turn.finishReason === "error" || turn.finishReason === "tool-calls";
  const answer = unfinished ? "" : turn.text.trim();
  const content = (outage ? outage.message : answer) || null;

  return {
    content,
    parts: [
      ...(content ? [{ type: "text" as const, text: content }] : []),
      ...calls.map((call) => ({
        type: "tool-invocation" as const,
        toolName: call.toolName,
        toolCallId: call.toolCallId,
        args: call.input,
        result: forStorage(call.output),
      })),
    ],
    searches,
    isAnswer: !outage && content !== null,
  };
}
