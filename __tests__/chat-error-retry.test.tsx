// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const chat = vi.hoisted(() => ({
  error: null as Error | null,
  answer: "" as string | null, // null: the conversation ends with the question
  regenerate: vi.fn(async () => {}),
  clearError: vi.fn(),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [
      { id: "u1", role: "user", parts: [{ type: "text", text: "What is the notice period?" }] },
      ...(chat.answer === null ? [] : [{ id: "a1", role: "assistant", parts: [{ type: "text", text: chat.answer }] }]),
    ],
    status: chat.error ? "error" : "ready",
    sendMessage: vi.fn(),
    regenerate: chat.regenerate,
    error: chat.error,
    clearError: chat.clearError,
  }),
}));
vi.mock("@/components/chat-context", () => ({ useChatState: () => ({ setMessages: vi.fn(), setStatus: vi.fn() }) }));
vi.mock("@/app/chat/actions", () => ({
  getChatMessages: async () => ({ ok: true, data: [] }),
  getChatVerifications: async () => ({}),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "chat-1" }), useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("ai", () => ({ DefaultChatTransport: class { constructor(_options: unknown) {} } }));
vi.mock("react-markdown", () => ({ default: ({ children }: { children: string }) => <div>{children}</div> }));

import { Conversation } from "@/app/chat/[id]/conversation";

async function open(error: Error | null, answer: string | null = error ? null : "Thirty days.") {
  Object.assign(chat, { error, answer });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<Conversation chatId="chat-1" />));
  const retry = [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again");
  return { alert: container.querySelector('[role="alert"]')?.textContent ?? "", retry, root };
}

beforeEach(() => {
  chat.regenerate.mockClear();
  window.sessionStorage.clear();
  window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  window.IntersectionObserver = class { observe() {} disconnect() {} } as unknown as typeof IntersectionObserver;
  Element.prototype.scrollIntoView = vi.fn();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => {
  document.body.innerHTML = "";
});

it("shows the message of a JSON error body, never the JSON", async () => {
  // The AI SDK throws the raw response body; the 402 from /api/chat is JSON.
  const { alert, root } = await open(
    new Error(JSON.stringify({ error: "Free plan usage limit reached.", message: "You've used all your free quota.", upgradeUrl: "/pricing" })),
  );
  expect(alert).toContain("You've used all your free quota.");
  expect(alert).not.toContain("{");
  await act(async () => root.unmount());
});

it("keeps a plain-text error as it is and retries the same question on request", async () => {
  const { alert, retry, root } = await open(new Error("Too many requests. Try again in 20 seconds."));
  expect(alert).toContain("Too many requests. Try again in 20 seconds.");
  await act(async () => retry!.click());
  // regenerate() resends the stored message with the same id, which the server treats as a retry, not a second question.
  expect(chat.regenerate).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});

it.each([
  ["the page of a proxy or of the host", new Error("<!DOCTYPE html><html><body><h1>502 Bad Gateway</h1></body></html>"), "The AI response failed. Please try again."],
  ["the host's own text", new Error("An error occurred with your deployment\n\nFUNCTION_INVOCATION_TIMEOUT\n\nbom1::x7k2p"), "The AI response failed. Please try again."],
  ["an error of a library", new Error("Minified React error #185; visit https://react.dev/errors/185 for the full message."), "The AI response failed. Please try again."],
  ["a lost connection, which each browser words differently", new TypeError("Failed to fetch"), "The connection to Scribe was lost. Check your network and try again."],
])("puts %s in plain words", async (_case, error, expected) => {
  const { alert, retry, root } = await open(error);
  expect(alert).toBe(expected);
  expect(retry).toBeDefined();
  await act(async () => root.unmount());
});

it.each([
  // It failed, or the server is still writing it. The page cannot know, so it must not say that it failed.
  ["after a reload, the answer is not there", null, "There is no answer to this question yet. Reload the page in a moment, or try again."],
  ["the model ended without a word", "", "This question has not been answered."],
])("a question without an answer can be asked again: %s", async (_case, answer, expected) => {
  const { alert, retry, root } = await open(null, answer);
  expect(alert).toBe(expected);
  await act(async () => retry!.click());
  expect(chat.regenerate).toHaveBeenCalledTimes(1);
  await act(async () => root.unmount());
});

it("offers no retry for a question that has its answer", async () => {
  const { alert, retry, root } = await open(null);
  expect(alert).toBe("");
  expect(retry).toBeUndefined();
  await act(async () => root.unmount());
});
