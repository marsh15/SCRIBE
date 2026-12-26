// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getFileWithChunks: vi.fn(), retrySource: vi.fn(), empty: vi.fn(), back: vi.fn() }));
vi.mock("@/app/files/[id]/actions", () => ({
  getFileWithChunks: m.getFileWithChunks,
  getSourceOverview: async () => ({ ok: false, status: 404, error: "" }),
  getSourceStructure: m.empty,
  getSourceChunks: m.empty,
  getSourceVersionsPage: m.empty,
  getSourceHistory: m.empty,
}));
vi.mock("@/app/files/actions", () => ({ retrySource: m.retrySource, getFiles: vi.fn() }));
vi.mock("@/components/three-pane-layout", () => ({ ThreePaneLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ back: m.back }) }));

import FileViewer from "@/app/files/[id]/file-viewer";
import { SourcesContext, type SourceRow } from "@/components/sources-context";
import { OriginalPanel } from "@/app/files/[id]/original-panel";
import { decodeText } from "@/lib/files/stored-text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const text = () => host.textContent ?? "";
const flush = async () => {
  for (let i = 0; i < 4; i += 1) await act(async () => { await Promise.resolve(); });
};
const show = async (node: React.ReactNode) => {
  await act(async () => root.render(node));
  await flush();
};
const byText = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.trim() === label) as HTMLButtonElement;
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await flush();
};

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.empty.mockResolvedValue({ ok: true, data: { items: [], total: 0, nextOffset: null } });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const detail = (over: Record<string, unknown> = {}, file: Record<string, unknown> = {}) => ({
  file: {
    id: 7, name: "contract.pdf", type: "application/pdf", size: 2048, status: "ready", processingError: null,
    createdAt: new Date("2026-01-01T10:00:00Z"), activeVersionId: "v-3", ...file,
  },
  chunks: [], chunkCount: 12, extractedText: null, hasFileData: false, hasStorageUrl: true, activeVersionNumber: 3, ...over,
});

describe("source page", () => {
  it("opens the file of the version that search uses, and counts every indexed chunk", async () => {
    m.getFileWithChunks.mockResolvedValue(detail());
    await show(<FileViewer sourceId={7} />);
    expect(host.querySelector("iframe")?.getAttribute("src")).toBe("/api/files/7/view?version=3");
    expect([...host.querySelectorAll("a")].find((a) => a.textContent?.includes("Open original"))?.getAttribute("href")).toBe("/api/files/7/view?version=3");
    expect(text()).toContain("12 chunks");
  });

  it("shows what the server loaded at once, and loads again only when the shared list knows better", async () => {
    m.getFileWithChunks.mockResolvedValue(detail({ activeVersionNumber: 4 }, { activeVersionId: "v-4" }));
    const page = (activeVersionId: string) => (
      <SourcesContext value={{ files: [{ id: 7, status: "ready", warnings: [], activeVersionId } as unknown as SourceRow], loaded: true, error: null, removing: new Set(), refresh: async () => {}, remove: async () => [] }}>
        <FileViewer sourceId={7} initial={detail() as never} />
      </SourcesContext>
    );
    await act(async () => root.render(page("v-3")));
    expect(host.querySelector("iframe")?.getAttribute("src")).toBe("/api/files/7/view?version=3");
    await flush();
    expect(m.getFileWithChunks).not.toHaveBeenCalled();
    await show(page("v-4"));
    expect(m.getFileWithChunks).toHaveBeenCalledTimes(1);
    expect(host.querySelector("iframe")?.getAttribute("src")).toBe("/api/files/7/view?version=4");
  });

  it("offers no original while the upload is still running, or when none was ever stored", async () => {
    m.getFileWithChunks.mockResolvedValue(detail({ activeVersionNumber: null }, { status: "uploading" }));
    await show(<FileViewer sourceId={7} />);
    expect(text()).not.toContain("Open original");
    expect(host.querySelector("iframe")).toBeNull();
  });

  it("lets a failed source be retried here, and says so when the retry is refused", async () => {
    m.getFileWithChunks.mockResolvedValue(detail({}, { status: "failed", processingError: "No text found" }));
    m.retrySource.mockResolvedValueOnce({ success: false, error: "Only failed Sources can be retried" }).mockResolvedValueOnce({ success: true });
    await show(<FileViewer sourceId={7} />);
    expect(text()).toContain("No text found");
    await press(byText("Retry"));
    expect(m.retrySource).toHaveBeenCalledWith(7);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("Only failed Sources can be retried");
    await press(byText("Retry"));
    expect(host.querySelector('[role="status"]')?.textContent).toContain("try again now");
  });

  it("offers no retry for a source whose file never arrived, only what to do instead", async () => {
    const processingError = "The upload did not finish. Remove this source and add the file again.";
    m.getFileWithChunks.mockResolvedValue(detail({ hasStorageUrl: false, activeVersionNumber: null }, { status: "failed", processingError }));
    await show(<FileViewer sourceId={7} />);
    expect(text()).toContain(processingError);
    expect(text()).not.toContain("Retry it");
    expect(byText("Retry")).toBeUndefined();
  });

  it("loads the source and the open tab again when the shared list says a new version became searchable", async () => {
    const inList = (row: Partial<SourceRow>) => (
      <SourcesContext value={{ files: [{ id: 7, status: "ready", warnings: [], ...row } as unknown as SourceRow], loaded: true, error: null, removing: new Set(), refresh: async () => {}, remove: async () => [] }}>
        <FileViewer sourceId={7} />
      </SourcesContext>
    );
    m.getFileWithChunks.mockResolvedValue(detail());
    await show(inList({ activeVersionId: "v-3", busy: true, warnings: ["PICTURE_PAGES_NOT_READ:3"] }));
    expect(text()).toContain("3 pages are pictures with little text on top.");
    await act(async () => {
      const versions = [...host.querySelectorAll('[role="tab"]')].find((tab) => tab.textContent === "Versions") as HTMLElement;
      versions.click();
    });
    await flush();
    expect(m.getFileWithChunks).toHaveBeenCalledTimes(1);
    const tabLoads = m.empty.mock.calls.length;

    m.getFileWithChunks.mockResolvedValue(detail({ activeVersionNumber: 4 }, { activeVersionId: "v-4" }));
    await show(inList({ activeVersionId: "v-4", busy: false }));
    expect(m.getFileWithChunks).toHaveBeenCalledTimes(2);
    expect(m.empty.mock.calls.length).toBeGreaterThan(tabLoads);
    expect([...host.querySelectorAll("a")].find((a) => a.textContent?.includes("Open original"))?.getAttribute("href")).toBe("/api/files/7/view?version=4");
  });

  it("opens a Word file on its text, because the browser cannot show the file", async () => {
    m.getFileWithChunks.mockResolvedValue(detail({}, { name: "contract.docx", type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" }));
    await show(<FileViewer sourceId={7} />);
    expect(host.querySelector('[role="tab"][aria-selected="true"]')?.textContent).toBe("Structure");
    expect(m.empty).toHaveBeenCalled();
  });

  it("tells a deleted source from one that could not be loaded", async () => {
    m.getFileWithChunks.mockResolvedValue({ error: "Could not load this document." });
    await show(<FileViewer sourceId={7} />);
    expect(text()).toContain("This source could not be loaded");
    m.getFileWithChunks.mockResolvedValue(null);
    await press(byText("Try again"));
    expect(text()).toContain("This source no longer exists");
    expect(byText("Try again")).toBeUndefined();
  });
});

describe("the original of a source", () => {
  const stored = (body: BodyInit, status = 200) => vi.stubGlobal("fetch", vi.fn(async () => new Response(body, { status })));

  it("shows the stored text file itself, not what indexing made of it", async () => {
    stored("# Leave policy\n\nTwenty days.");
    await show(<OriginalPanel name="notes.md" type="text/markdown" url="/api/files/7/view?version=1" extractedText="Leave policy Twenty days." />);
    expect(host.querySelector("pre")?.textContent).toBe("# Leave policy\n\nTwenty days.");
  });

  it("says when a text file could not be loaded instead of showing an empty page", async () => {
    stored("nope", 500);
    await show(<OriginalPanel name="notes.md" type="text/markdown" url="/x" extractedText={null} />);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("could not be loaded");
  });

  it("shows the beginning of a very long file and links to all of it", async () => {
    stored("x".repeat(300_001));
    await show(<OriginalPanel name="log.txt" type="text/plain" url="/x" extractedText={null} />);
    expect(host.querySelector("pre")?.textContent).toHaveLength(300_000);
    expect(text()).toContain("beginning of a long file");
    expect(host.querySelector('a[href="/x"]')).not.toBeNull();
  });

  it("offers no link to an original that is not stored, and shows the text that was read from it", async () => {
    await show(<OriginalPanel name="notes.pdf" type="application/pdf" url={null} extractedText="The notice period is 30 days." />);
    expect(text()).toContain("The original file is not stored. This is the text that was read from it.");
    expect(text()).toContain("The notice period is 30 days.");
    expect(host.querySelector("a")).toBeNull();
    expect(host.querySelector("iframe")).toBeNull();
  });

  it("hands over a file the browser cannot show", async () => {
    await show(<OriginalPanel name="contract.docx" type="" url="/x" extractedText={null} />);
    expect(host.querySelector("a")?.textContent).toBe("Open the original file");
  });
});

describe("decodeText", () => {
  const bytes = (...values: number[]) => new Uint8Array(values).buffer;
  it.each([
    ["UTF-8", bytes(0x63, 0x61, 0x66, 0xc3, 0xa9), "café"],
    ["UTF-8 with a byte order mark", bytes(0xef, 0xbb, 0xbf, 0x61), "a"],
    ["Windows-1252", bytes(0x93, 0x63, 0x61, 0x66, 0xe9, 0x94), "“café”"],
    ["UTF-16 little endian", bytes(0xff, 0xfe, 0x61, 0x00, 0xe9, 0x00), "aé"],
    ["UTF-16 big endian", bytes(0xfe, 0xff, 0x00, 0x61, 0x00, 0xe9), "aé"],
    ["an empty file", bytes(), ""],
  ])("reads %s", (_name, input, expected) => {
    expect(decodeText(input)).toBe(expected);
  });
});
