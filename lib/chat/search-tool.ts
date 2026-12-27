import { tool } from "ai";
import { z } from "zod";
import { createTurnRetriever, modelOutputForSearch, type RetrievalEngine } from "@/lib/python-retrieval";
import { buildRagToolResult, recordRagTrace } from "@/lib/rag-observability";
import { RAG_TOOL_RESULT_TYPE, type RagToolResult } from "@/lib/rag-types";
import { searchDocuments } from "@/lib/search";

type Turn = { chatId: string; userId: string; workspaceId: string; userMessageId: string };

async function searchLegacy(query: string, turn: Turn): Promise<RagToolResult> {
  try {
    const search = await searchDocuments(query, turn.userId, turn.workspaceId, 10, 0.3);
    try {
      return await recordRagTrace({ ...turn, search });
    } catch (error) {
      console.error("[RAG] Failed to record retrieval trace:", error);
      return buildRagToolResult(search);
    }
  } catch (error) {
    console.error("Search error:", error);
    return {
      type: RAG_TOOL_RESULT_TYPE,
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
}

/**
 * The model's only tool, for one chat turn. The user and workspace come from the session, never from the model or the
 * request body (INV-15). Create one per turn: E-labels are unique across every search of a turn (D14).
 */
export function createSearchTool(engine: RetrievalEngine, turn: Turn) {
  const retrieve = createTurnRetriever();
  return tool({
    description: "Search the knowledge base for relevant information",
    inputSchema: z.object({
      query: z.string().describe("The search query to find relevant documents"),
    }),
    execute: ({ query }) =>
      engine === "python"
        ? retrieve({ query, userId: turn.userId, workspaceId: turn.workspaceId, chatId: turn.chatId })
        : searchLegacy(query, turn),
    // INV-13: the model receives only the labelled, delimited context of a Python search, never raw chunks.
    toModelOutput: ({ output }) => modelOutputForSearch(output) ?? { type: "json", value: output as never },
  });
}
