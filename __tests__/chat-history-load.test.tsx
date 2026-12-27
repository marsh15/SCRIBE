// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const chatMocks = vi.hoisted(() => ({
  sendMessage: vi.fn(() => new Promise<void>(() => {})),
  getChatMessages: vi.fn(),
  getChatVerifications: vi.fn(async () => ({})),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({ messages: [], status: "ready", sendMessage: chatMocks.sendMessage, error: null, clearError: vi.fn() }),
}));
vi.mock("@/components/chat-context", () => ({ useChatState: () => ({ setMessages: vi.fn(), setStatus: vi.fn() }) }));
vi.mock("@/app/chat/actions", () => ({
  getChatMessages: chatMocks.getChatMessages,
  getChatVerifications: chatMocks.getChatVerifications,
}));
vi.mock("next/navigation", () => ({
  useParams: () => ({ id: "chat-1" }),
  useRouter: () => ({ replace: vi.fn() }),
}));
vi.mock("ai", () => ({ DefaultChatTransport: class { constructor(_options: unknown) {} } }));
vi.mock("react-markdown", () => ({ default: ({ children }: { children: string }) => <div>{children}</div> }));

import DynamicRagChatbot from "@/app/chat/[id]/page";
import { saveFirstQuestion } from "@/lib/chat/first-question";

beforeEach(() => {
  chatMocks.sendMessage.mockClear();
  chatMocks.getChatMessages.mockReset();
  window.sessionStorage.clear();
  saveFirstQuestion("chat-1", "hello");
  window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  Element.prototype.scrollIntoView = vi.fn();
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
});
afterEach(() => {
  document.body.innerHTML = "";
});

it("never auto-sends the first question into a chat whose history failed to load, and recovers on retry", async () => {
  chatMocks.getChatMessages.mockResolvedValueOnce({ ok: false, error: "Could not load this conversation." });
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);

  await act(async () => root.render(<DynamicRagChatbot />));

  expect(chatMocks.sendMessage).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded");
  expect(container.querySelector("textarea")).toBeNull();

  chatMocks.getChatMessages.mockResolvedValueOnce({ ok: true, data: [] });
  const retry = [...container.querySelectorAll("button")].find((b) => b.textContent === "Try again")!;
  await act(async () => retry.click());

  expect(container.querySelector('[role="alert"]')).toBeNull();
  expect(chatMocks.sendMessage).toHaveBeenCalledTimes(1);
  expect(chatMocks.sendMessage).toHaveBeenCalledWith({ text: "hello" });
  await act(async () => root.unmount());
});

it("treats a thrown load the same way: an error, not an empty chat", async () => {
  chatMocks.getChatMessages.mockRejectedValueOnce(new Error("network"));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => root.render(<DynamicRagChatbot />));
  expect(chatMocks.sendMessage).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]')).not.toBeNull();
  await act(async () => root.unmount());
});
