import { recordUsageEvent, type UsageEventInput } from "@/lib/billing/usage";

type StepUsage = { usage: { inputTokens?: number; outputTokens?: number } };

/**
 * Meter one chat request. Every step is a paid model call; the finish event's own `usage` covers only the last one.
 * `requestId` makes the rows idempotent: a database retry must not count a paid call twice.
 */
export async function recordChatTokens(input: { userId: string; chatId: string; requestId: string; steps: readonly StepUsage[] }) {
  for (const [direction, metric] of [["input", "model_input_tokens"], ["output", "model_output_tokens"]] as const) {
    const quantity = input.steps.reduce((sum, step) => sum + (step.usage[`${direction}Tokens`] ?? 0), 0);
    if (quantity === 0) continue;
    await recordUsageEvent({
      userId: input.userId,
      idempotencyKey: `chat:${input.requestId}:${direction}`,
      metric,
      quantity,
      unit: "tokens",
      sourceType: "chat",
      sourceId: input.chatId,
      isEstimated: false,
    } satisfies UsageEventInput);
  }
}
