// @vitest-environment jsdom

import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";

// Runs the page with the real AI SDK. Only the server is replaced.
vi.mock("@/app/chat/actions", () => ({
  getChatMessages: async () => ({ ok: true, data: [] }),
  getChatVerifications: async () => ({}),
}));

import { Conversation } from "@/app/chat/[id]/conversation";
import { ChatProvider } from "@/components/chat-context";
import { saveFirstQuestion } from "@/lib/chat/first-question";

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

it("shows a long answer completely when all of it arrives at once, as after a stalled connection", async () => {
  const words = Array.from({ length: 600 }, (_, i) => `word${i}`);
  const events = [
    { type: "start" },
    { type: "start-step" },
    { type: "text-start", id: "a" },
    ...words.map((word) => ({ type: "text-delta", id: "a", delta: `${word} ` })),
    { type: "text-end", id: "a" },
    { type: "finish-step" },
    { type: "finish" },
  ];
  const body = [...events.map((event) => JSON.stringify(event)), "[DONE]"].map((data) => `data: ${data}\n\n`).join("");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { headers: { "content-type": "text/event-stream" } })));
  window.matchMedia = vi.fn(() => ({ matches: false })) as unknown as typeof window.matchMedia;
  vi.stubGlobal("IntersectionObserver", class { observe() {} disconnect() {} });
  Element.prototype.scrollIntoView = vi.fn();
  saveFirstQuestion("chat-1", "Tell me everything.");

  const container = document.body.appendChild(document.createElement("div"));
  const root = createRoot(container);
  root.render(<ChatProvider><Conversation chatId="chat-1" /></ChatProvider>);
  // React's real scheduling, without act(): its limit for updates in a row only counts then.
  await vi.waitFor(() => expect(container.querySelector("article:last-of-type")?.textContent).toContain("word"), 5000);
  await vi.waitFor(() => expect(container.textContent).toContain("Answers cite only your sources."), 5000); // no longer "Answering…"
  expect(container.querySelector('[role="alert"]')?.textContent ?? "").toBe("");
  expect(container.textContent).toContain(words.join(" "));
  root.unmount();
});
