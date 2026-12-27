import { evaluateRagAnswer } from "@/lib/rag-eval";
import { completeRagTrace, recordRagEvaluation } from "@/lib/rag-observability";
import type { RagToolResult } from "@/lib/rag-types";

/** Finish the traces of a legacy-engine answer. Python traces live in retrieval_traces, written by the Python service. */
export async function completeLegacyTraces(input: {
  searches: readonly RagToolResult[];
  workspaceId: string;
  assistantMessageId: string;
  answer: string;
  totalMs: number;
}) {
  const { workspaceId, assistantMessageId, totalMs } = input;
  for (const search of input.searches) {
    if (!search.traceId || search.engine === "python") continue;
    try {
      const generationMs = Math.max(0, totalMs - search.timings.totalMs);
      await completeRagTrace({ traceId: search.traceId, workspaceId, assistantMessageId, generationMs, totalMs });
      const evaluation = await evaluateRagAnswer({
        traceId: search.traceId,
        question: search.query,
        answer: input.answer,
        chunks: search.chunks,
      });
      await recordRagEvaluation(evaluation, workspaceId);
    } catch (error) {
      console.error("[RAG] Failed to complete trace or evaluation:", error);
    }
  }
}
