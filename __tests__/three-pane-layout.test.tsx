// @vitest-environment jsdom

import { act, useEffect, useState } from "react";
import { createRoot, hydrateRoot, type Root } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/app/files/actions", () => ({ getFiles: async () => ({ ok: true, data: [] }) }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/sidebar", () => ({ Sidebar: () => <div data-testid="sidebar">Sources pane</div> }));
vi.mock("@/components/rag-inspector", () => ({ RAGInspector: () => <div data-testid="inspector">Exhibits pane</div> }));
vi.mock("react-resizable-panels", () => ({
  Group: ({ children }: { children: React.ReactNode }) => <div data-testid="desktop-group">{children}</div>,
  Panel: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  Separator: ({ children }: { children: React.ReactNode }) => <div>{children}</div>,
  useGroupRef: () => ({ current: null }),
}));

import { ThreePaneLayout } from "@/components/three-pane-layout";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const lifecycle = { mounts: 0, unmounts: 0 };

/** Stands in for the chat page: a local draft plus a counter of how often it was (re)mounted. */
function ChatStub() {
  const [draft, setDraft] = useState("");
  useMountCounter();
  return <textarea aria-label="draft" value={draft} onChange={(e) => setDraft(e.target.value)} />;
}
function useMountCounter() {
  useEffect(() => {
    lifecycle.mounts += 1;
    return () => {
      lifecycle.unmounts += 1;
    };
  }, []);
}

let host: HTMLDivElement;
let root: Root;
let desktop = false;
let notifyBreakpoint: (() => void) | null = null;

beforeEach(() => {
  lifecycle.mounts = 0;
  lifecycle.unmounts = 0;
  desktop = false;
  notifyBreakpoint = null;
  const store = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
  });
  window.matchMedia = vi.fn(() => ({
    get matches() {
      return desktop;
    },
    addEventListener: (_: string, cb: () => void) => {
      notifyBreakpoint = cb;
    },
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const tab = (name: string) => [...host.querySelectorAll("nav button")].find((b) => b.textContent === name) as HTMLButtonElement;
const draft = () => host.querySelector("textarea") as HTMLTextAreaElement;
const setValue = (el: HTMLTextAreaElement, value: string) => {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, value);
  el.dispatchEvent(new Event("input", { bubbles: true }));
};

it("keeps the chat mounted, with its unsent draft, while the Sources and Exhibits panes are shown", async () => {
  await act(async () => root.render(<ThreePaneLayout><ChatStub /></ThreePaneLayout>));
  expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });

  await act(async () => setValue(draft(), "half-typed question"));

  await act(async () => tab("Sources").click());
  expect(host.querySelector('[data-testid="sidebar"]')).not.toBeNull();
  const chatPane = host.querySelector('[data-pane="chat"]') as HTMLElement;
  expect(chatPane.contains(draft())).toBe(true);
  // Hidden from sight, focus and assistive technology, but not unmounted.
  expect(chatPane.hasAttribute("inert")).toBe(true);
  expect(chatPane.getAttribute("aria-hidden")).toBe("true");
  expect(chatPane.className).toContain("invisible");

  await act(async () => tab("Exhibits").click());
  expect(host.querySelector('[data-testid="inspector"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="sidebar"]')).toBeNull();

  await act(async () => tab("Ask").click());
  expect(chatPane.hasAttribute("inert")).toBe(false);
  expect(chatPane.hasAttribute("aria-hidden")).toBe(false);
  expect(draft().value).toBe("half-typed question");
  expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
});

it("does not remount the chat when the viewport crosses the desktop breakpoint", async () => {
  await act(async () => root.render(<ThreePaneLayout><ChatStub /></ThreePaneLayout>));
  await act(async () => setValue(draft(), "draft across breakpoints"));
  expect(host.querySelector('[data-testid="desktop-group"]')).toBeNull();

  desktop = true;
  await act(async () => notifyBreakpoint?.());
  expect(host.querySelector('[data-testid="desktop-group"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="desktop-group"]')!.contains(draft())).toBe(true);
  expect(draft().value).toBe("draft across breakpoints");

  desktop = false;
  await act(async () => notifyBreakpoint?.());
  expect(host.querySelector('[data-testid="desktop-group"]')).toBeNull();
  expect(draft().value).toBe("draft across breakpoints");
  expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
});

it("hydrates server HTML without errors and then shows the page", async () => {
  const doc = globalThis.document;
  vi.stubGlobal("document", undefined); // the server has no DOM
  const html = renderToString(<ThreePaneLayout><ChatStub /></ThreePaneLayout>);
  vi.stubGlobal("document", doc);
  const container = doc.createElement("div");
  container.innerHTML = html;
  doc.body.appendChild(container);
  const errors: unknown[] = [];
  let hydrated!: Root;
  await act(async () => {
    hydrated = hydrateRoot(container, <ThreePaneLayout><ChatStub /></ThreePaneLayout>, { onRecoverableError: (e) => errors.push(e) });
  });
  expect(errors).toEqual([]);
  expect(container.querySelector("textarea")).not.toBeNull();
  expect(lifecycle).toEqual({ mounts: 1, unmounts: 0 });
  await act(async () => hydrated.unmount());
  container.remove();
});

it("names the middle tab after what the page shows, and keeps the rail and exhibits in landmarks on desktop", async () => {
  const icon = (() => null) as never;
  await act(async () => root.render(<ThreePaneLayout mainTab={{ label: "Upload", icon }}><ChatStub /></ThreePaneLayout>));
  expect([...host.querySelectorAll("nav button")].map((b) => b.textContent)).toEqual(["Sources", "Upload", "Exhibits"]);

  desktop = true;
  await act(async () => notifyBreakpoint?.());
  const landmark = (name: string) => host.querySelector(`aside[aria-label="${name}"]`);
  expect(landmark("Sources and questions")?.querySelector('[data-testid="sidebar"]')).not.toBeNull();
  expect(landmark("Exhibits")?.querySelector('[data-testid="inspector"]')).not.toBeNull();
});
