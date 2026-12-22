// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { UIMessage } from "@ai-sdk/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/components/cited-markdown", () => ({ CitedMarkdown: ({ text }: { text: string }) => <p>{text}</p> }));

import { Thread } from "@/components/workspace/thread";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let scrollIntoView: ReturnType<typeof vi.fn>;
let reduceMotion = false;

const msg = (id: string, role: "user" | "assistant", text: string) =>
  ({ id, role, parts: [{ type: "text", text }] }) as unknown as UIMessage;

beforeEach(() => {
  reduceMotion = false;
  scrollIntoView = vi.fn();
  Element.prototype.scrollIntoView = scrollIntoView as unknown as typeof Element.prototype.scrollIntoView;
  window.matchMedia = vi.fn(() => ({ matches: reduceMotion })) as unknown as typeof window.matchMedia;
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} unobserve() {} } as unknown as typeof IntersectionObserver;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

const scroller = () => host.querySelector(".overflow-y-auto") as HTMLElement;
/** jsdom has no layout: describe where the reader is, then fire the scroll event. */
async function scrollTo(distanceFromBottom: number) {
  const el = scroller();
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: 2000 });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: 500 });
  el.scrollTop = 1500 - distanceFromBottom;
  await act(async () => { el.dispatchEvent(new Event("scroll", { bubbles: true })); });
}
const render = (messages: UIMessage[], status = "streaming") =>
  act(async () => root.render(<Thread messages={messages} status={status} emptyState={null} />));
const jump = () => [...host.querySelectorAll("button")].find((b) => b.textContent === "Jump to latest");

it("follows the stream while the reader is at the bottom", async () => {
  await render([msg("1", "user", "q"), msg("2", "assistant", "a")]);
  scrollIntoView.mockClear();
  await scrollTo(40); // within 80px
  await render([msg("1", "user", "q"), msg("2", "assistant", "a longer answer")]);
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(jump()).toBeUndefined();
});

it("stops following once the reader scrolls up, and offers 'Jump to latest'", async () => {
  await render([msg("1", "user", "q"), msg("2", "assistant", "a")]);
  await scrollTo(0);
  await scrollTo(600);
  scrollIntoView.mockClear();
  await render([msg("1", "user", "q"), msg("2", "assistant", "a longer answer")]);
  expect(scrollIntoView).not.toHaveBeenCalled();
  expect(jump()).toBeDefined();
  expect(jump()!.className).toContain("min-h-11");

  await act(async () => jump()!.click());
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(jump()).toBeUndefined();
});

it("does not smooth-scroll under prefers-reduced-motion", async () => {
  reduceMotion = true;
  await render([msg("1", "user", "q")]);
  expect(scrollIntoView).toHaveBeenLastCalledWith({ behavior: "auto", block: "end" });
});

it("returns to the bottom when the reader sends a new question", async () => {
  await render([msg("1", "user", "q"), msg("2", "assistant", "a")], "ready");
  await scrollTo(0);
  await scrollTo(600);
  scrollIntoView.mockClear();
  await render([msg("1", "user", "q"), msg("2", "assistant", "a"), msg("3", "user", "follow-up")], "submitted");
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(jump()).toBeUndefined();
});

it("keeps following while its own smooth scroll is still on the way down", async () => {
  await render([msg("1", "user", "q"), msg("2", "assistant", "a")]);
  await scrollTo(900); // the animation has only covered part of the distance
  await scrollTo(400);
  scrollIntoView.mockClear();
  await render([msg("1", "user", "q"), msg("2", "assistant", "a longer answer")]);
  expect(scrollIntoView).toHaveBeenCalledTimes(1);
  expect(jump()).toBeUndefined();
});
