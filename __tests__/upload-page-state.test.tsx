// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toVersionView, type SourceVersionRow } from "@/lib/ingestion/source-version-state";

const m = vi.hoisted(() => ({
  getFiles: vi.fn(),
  deleteFile: vi.fn(),
  retrySource: vi.fn(),
  getSourceVersions: vi.fn(),
  uploadSource: vi.fn(),
  uploadNewVersion: vi.fn(),
  processSourceNow: vi.fn(),
}));

vi.mock("@/app/files/actions", () => ({
  getFiles: m.getFiles,
  deleteFile: m.deleteFile,
  retrySource: m.retrySource,
  getSourceVersions: m.getSourceVersions,
}));
vi.mock("@/components/three-pane-layout", () => ({ ThreePaneLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock("@/hooks/useSourceUpload", async () => {
  const actual = await vi.importActual<typeof import("@/hooks/useSourceUpload")>("@/hooks/useSourceUpload");
  return {
    ...actual,
    useSourceUpload: () => ({
      state: { status: "idle", progress: 0, sourceId: null, error: null, intakeSummary: null },
      uploadSource: m.uploadSource,
      uploadNewVersion: m.uploadNewVersion,
      processSourceNow: m.processSourceNow,
      reset: vi.fn(),
    }),
  };
});

import DocumentUpload from "@/app/upload/page";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

const source = (over: Record<string, unknown> = {}) => ({
  id: 1,
  name: "contract.pdf",
  type: "application/pdf",
  size: 2048,
  createdAt: new Date("2026-01-01T10:00:00Z"),
  status: "ready",
  processingError: null,
  reuploadRequiredAt: null,
  activeVersionId: "v-1",
  jobStage: null,
  jobAttempts: 0,
  jobErrorCode: null,
  jobLastError: null,
  jobEmbeddedChunks: null,
  jobExpectedChunks: null,
  ...over,
});
const loaded = (...files: ReturnType<typeof source>[]) => ({ ok: true as const, data: files });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = () => act(async () => { await Promise.resolve(); });
const text = () => host.textContent ?? "";
const button = (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.deleteFile.mockResolvedValue({ success: true });
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
});

const render = async () => {
  await act(async () => root.render(<DocumentUpload />));
  await flush();
};

it("keeps a source listed and says so when its delete fails", async () => {
  m.getFiles.mockResolvedValue(loaded(source()));
  m.deleteFile.mockResolvedValue({ success: false, error: "Source not found" });
  await render();

  await act(async () => button("Remove contract.pdf from knowledge base").click());
  await flush();

  expect(m.deleteFile).toHaveBeenCalledWith(1);
  expect(text()).toContain("Source not found");
  expect(text()).toContain("contract.pdf");
  expect(button("Remove contract.pdf from knowledge base").disabled).toBe(false);
});

it("reports a partial failure when removing all sources", async () => {
  m.getFiles.mockResolvedValue(loaded(source({ id: 1, name: "a.pdf" }), source({ id: 2, name: "b.pdf" })));
  m.deleteFile.mockResolvedValueOnce({ success: true }).mockResolvedValueOnce({ success: false, error: "nope" });
  vi.stubGlobal("confirm", () => true);
  await render();

  const removeAll = [...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Remove all"))!;
  await act(async () => removeAll.click());
  await flush();

  expect(text()).toContain("Removed 1 of 2 sources. 1 could not be removed");
  vi.unstubAllGlobals();
});

it("shows a retryable error, not 'No sources yet', when the list fails to load", async () => {
  m.getFiles.mockResolvedValueOnce({ ok: false, error: "Could not load your sources." });
  await render();
  expect(text()).toContain("Could not refresh your sources");
  expect(text()).not.toContain("No sources yet");

  m.getFiles.mockResolvedValueOnce(loaded(source()));
  await act(async () => ([...host.querySelectorAll("button")].find((b) => b.textContent === "Try again") as HTMLButtonElement).click());
  await flush();
  expect(text()).toContain("contract.pdf");
  expect(text()).not.toContain("Could not refresh your sources");
});

it("keeps the last good list when a poll fails", async () => {
  vi.useFakeTimers();
  m.getFiles
    .mockResolvedValueOnce(loaded(source({ status: "processing" })))
    .mockResolvedValueOnce({ ok: false, error: "Could not load your sources." });
  await render();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(text()).toContain("contract.pdf");
  expect(text()).toContain("Could not refresh your sources");
  expect(text()).toContain("may be out of date");
});

it("drops a slow poll response that arrives after a newer one", async () => {
  vi.useFakeTimers();
  const slow = deferred<ReturnType<typeof loaded>>();
  m.getFiles
    .mockResolvedValueOnce(loaded(source({ status: "processing" })))
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce(loaded(source({ status: "ready" })));
  await render();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); // poll #2, still in flight
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); // poll #3 answers first: Ready
  expect(text()).toContain("Ready");

  await act(async () => slow.resolve(loaded(source({ status: "processing" })))); // stale answer lands late
  await flush();
  expect(text()).toContain("Ready");
  expect(text()).not.toContain("Indexing");
});

const versionRow = (n: number): SourceVersionRow => ({
  id: `id-${n}`, versionNumber: n, sizeBytes: 100, createdAt: "2026-01-01T10:00:00Z", uploadState: "stored",
  duplicateOf: null, duplicateOfNumber: null, isActive: true, isDesired: false, generationStatus: "ACTIVE",
  jobStatus: null, jobStage: null, jobAttempts: 0, errorCode: null, lastError: null,
});

it("keys version history by source: a late answer for another source never fills the open panel", async () => {
  m.getFiles.mockResolvedValue(loaded(source({ id: 1, name: "one.pdf" }), source({ id: 2, name: "two.pdf" })));
  const forOne = deferred<{ ok: true; data: ReturnType<typeof toVersionView>[] }>();
  const forTwo = deferred<{ ok: true; data: ReturnType<typeof toVersionView>[] }>();
  m.getSourceVersions.mockImplementation((id: number) => (id === 1 ? forOne.promise : forTwo.promise));
  await render();

  const toggles = () => [...host.querySelectorAll("button[aria-expanded]")] as HTMLButtonElement[];
  await act(async () => toggles()[0].click()); // open source 1
  await act(async () => toggles()[1].click()); // switch to source 2 before 1 answers

  await act(async () => forTwo.resolve({ ok: true, data: [toVersionView(versionRow(7))] }));
  await act(async () => forOne.resolve({ ok: true, data: [toVersionView(versionRow(3))] }));
  await flush();

  expect(host.querySelector('[data-testid="version-7"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="version-3"]')).toBeNull();
});

it("shows an error, not 'No version history yet', when versions fail to load", async () => {
  m.getFiles.mockResolvedValue(loaded(source()));
  m.getSourceVersions.mockResolvedValue({ ok: false, error: "Could not load the version history." });
  await render();
  await act(async () => (host.querySelector("button[aria-expanded]") as HTMLButtonElement).click());
  await flush();
  expect(host.querySelector('[data-testid="versions-error"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="versions-empty"]')).toBeNull();
});

it("does not claim indexing started when the process-now response reports a failure", async () => {
  m.getFiles.mockResolvedValue(loaded(source({ status: "queued" })));
  m.processSourceNow.mockResolvedValue({ ok: true, claimed: 1, ready: 0, retrying: 0, failed: 1 });
  await render();
  await act(async () => ([...host.querySelectorAll("button")].find((b) => b.textContent?.includes("Process now")) as HTMLButtonElement).click());
  await flush();
  expect(text()).toContain("Indexing failed");
  expect(text()).not.toContain("Indexing started");
});

it("reports a failed intake after an upload, and clears the file input even when the upload fails", async () => {
  m.getFiles.mockResolvedValue(loaded());
  await render();
  const input = host.querySelector('input[type="file"]') as HTMLInputElement;
  const cleared = vi.fn();
  Object.defineProperty(input, "value", { configurable: true, get: () => "C:\\fakepath\\a.pdf", set: cleared });
  const pick = async () => {
    Object.defineProperty(input, "files", { configurable: true, value: [new File(["x"], "a.pdf", { type: "application/pdf" })] });
    await act(async () => { input.dispatchEvent(new Event("change", { bubbles: true })); });
    await flush();
  };

  m.uploadSource.mockResolvedValueOnce({ success: false, error: "Upload blocked" });
  await pick();
  expect(text()).toContain("Upload blocked");
  expect(cleared).toHaveBeenCalledWith("");

  cleared.mockClear();
  m.uploadSource.mockResolvedValueOnce({ success: true, sourceId: 1, status: "failed", message: "x" });
  await pick();
  expect(text()).toContain("indexing failed");
  expect(text()).not.toContain("Indexing has started");
  expect(cleared).toHaveBeenCalledWith("");
});
