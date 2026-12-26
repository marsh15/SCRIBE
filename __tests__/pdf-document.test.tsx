// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const pdf = vi.hoisted(() => ({ getDocument: vi.fn(), render: vi.fn(), destroy: vi.fn() }));
vi.mock("pdfjs-dist", () => ({ GlobalWorkerOptions: {}, getDocument: pdf.getDocument }));

import { OriginalPanel } from "@/app/files/[id]/original-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let near: Array<() => void>;

const page = { getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }), render: pdf.render };
const show = async () => {
  await act(async () => root.render(<OriginalPanel name="lease.pdf" type="application/pdf" url="/api/files/7/view?version=1" extractedText={null} />));
  for (let i = 0; i < 6; i += 1) await act(async () => { await Promise.resolve(); });
};
const pages = () => [...host.querySelectorAll('[role="img"]')].map((el) => el.getAttribute("aria-label"));

beforeEach(() => {
  near = [];
  pdf.render.mockReset().mockReturnValue({ promise: Promise.resolve() });
  pdf.destroy.mockReset();
  pdf.getDocument.mockReset().mockReturnValue({ promise: Promise.resolve({ numPages: 3, getPage: async () => page, destroy: pdf.destroy }) });
  vi.stubGlobal("IntersectionObserver", class {
    constructor(seen: (entries: { isIntersecting: boolean }[]) => void) {
      near.push(() => seen([{ isIntersecting: true }]));
    }
    observe() {}
    disconnect() {}
  });
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({})) as never;
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(navigator, "pdfViewerEnabled");
});

const browser = ({ viewer, touch }: { viewer: boolean; touch: boolean }) => {
  Object.defineProperty(navigator, "pdfViewerEnabled", { value: viewer, configurable: true });
  vi.stubGlobal("matchMedia", () => ({ matches: touch }));
};

describe("the original of a PDF", () => {
  it("is left to the viewer of a desktop browser", async () => {
    browser({ viewer: true, touch: false });
    await show();
    expect(host.querySelector("iframe")?.getAttribute("src")).toBe("/api/files/7/view?version=1");
    expect(pdf.getDocument).not.toHaveBeenCalled();
  });

  it.each([
    ["the browser has no viewer", { viewer: false, touch: false }],
    ["it is a phone, which shows an empty frame or one page", { viewer: true, touch: true }],
  ])("is drawn page by page when %s", async (_, kind) => {
    browser(kind);
    await show();
    expect(host.querySelector("iframe")).toBeNull();
    expect(pdf.getDocument).toHaveBeenCalledWith({ url: "/api/files/7/view?version=1" });
    expect(pages()).toEqual(["lease.pdf, page 1", "lease.pdf, page 2", "lease.pdf, page 3"]);
    expect(pdf.render).not.toHaveBeenCalled(); // a page is drawn when it comes near the screen
    await act(async () => near[0]());
    expect(pdf.render).toHaveBeenCalledTimes(1);
    act(() => root.render(null));
    expect(pdf.destroy).toHaveBeenCalled();
  });

  it("says so when the file cannot be read, and names the way that is left", async () => {
    browser({ viewer: false, touch: true });
    pdf.getDocument.mockReturnValue({ promise: Promise.reject(new Error("damaged")) });
    await show();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Open original");
  });
});
