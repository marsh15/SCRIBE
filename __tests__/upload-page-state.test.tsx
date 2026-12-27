// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { toVersionView, type SourceVersionRow } from "@/lib/ingestion/source-version-state";

const m = vi.hoisted(() => ({
  getFiles: vi.fn(),
  fetch: vi.fn(),
  retrySource: vi.fn(),
  getSourceVersions: vi.fn(),
  uploadSource: vi.fn(),
  uploadNewVersion: vi.fn(),
  processSourceNow: vi.fn(),
}));

vi.mock("@/app/files/actions", () => ({
  getFiles: m.getFiles,
  retrySource: m.retrySource,
  getSourceVersions: m.getSourceVersions,
}));
// The real layout around the page only matters here for the source list it shares.
vi.mock("@/components/three-pane-layout", async () => {
  const { SourcesProvider } = await import("@/components/sources-provider");
  return { ThreePaneLayout: ({ children }: { children: React.ReactNode }) => <SourcesProvider>{children}</SourcesProvider> };
});
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/hooks/useSourceUpload", () => ({
  useSourceUpload: () => ({ state: { status: "idle", progress: 0 }, uploadSource: m.uploadSource, uploadNewVersion: m.uploadNewVersion }),
}));
vi.mock("@/lib/ingestion/intake-client", async (original) => ({
  ...(await original<typeof import("@/lib/ingestion/intake-client")>()),
  processSourceNow: m.processSourceNow,
}));

import { UploadPage } from "@/app/upload/upload-page";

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
  hasOriginal: true,
  busy: !["ready", "failed"].includes(String(over.status ?? "ready")),
  overdue: false,
  jobStage: null,
  jobAttempts: 0,
  jobErrorCode: null,
  jobLastError: null,
  jobEmbeddedChunks: null,
  jobExpectedChunks: null,
  warnings: [],
  ...over,
});
const loaded = (...files: ReturnType<typeof source>[]) => ({ ok: true as const, data: files });

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

const flush = async () => {
  for (let i = 0; i < 3; i += 1) await act(async () => { await Promise.resolve(); });
};
const text = () => host.textContent ?? "";
const row = (name: string) => [...host.querySelectorAll("li")].find((li) => li.textContent?.includes(name))!;
const answer = (status: number) => new Response("{}", { status });
const deletions = () => m.fetch.mock.calls.map(([url, init]) => `${init.method} ${url}`);
const button = (label: string) => host.querySelector(`button[aria-label="${label}"]`) as HTMLButtonElement;
const byText = (label: string) => [...host.querySelectorAll("button")].find((b) => b.textContent?.includes(label)) as HTMLButtonElement;
const press = async (el: HTMLElement) => {
  await act(async () => el.click());
  await flush();
};
const notice = () => [...host.querySelectorAll('[data-slot="alert"]')].map((el) => el.textContent ?? "").join(" | ");

const pdf = (name: string) => new File(["x"], name, { type: "application/pdf" });

/** Choose files in the picker, the way the browser reports them. */
async function choose(...files: File[]) {
  const input = host.querySelector('input[aria-label="Files to add"]') as HTMLInputElement;
  Object.defineProperty(input, "files", { configurable: true, value: files });
  await act(async () => void input.dispatchEvent(new Event("change", { bubbles: true })));
  await flush();
}

beforeEach(() => {
  Object.values(m).forEach((fn) => fn.mockReset());
  m.fetch.mockImplementation(async () => answer(200));
  vi.stubGlobal("fetch", m.fetch);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const render = async () => {
  await act(async () => root.render(<UploadPage />));
  await flush();
};

it("asks for a second press before it removes a source", async () => {
  m.getFiles.mockResolvedValue(loaded(source()));
  await render();
  await press(button("Remove contract.pdf"));
  expect(deletions()).toEqual([]);
  await press(button("Confirm: Remove contract.pdf"));
  expect(deletions()).toEqual(["DELETE /api/sources/1"]);
});

it("keeps a source listed and says so when its delete fails", async () => {
  m.getFiles.mockResolvedValue(loaded(source()));
  m.fetch.mockResolvedValue(answer(500));
  await render();

  await press(button("Remove contract.pdf"));
  await press(button("Confirm: Remove contract.pdf"));

  expect(notice()).toContain("contract.pdf was not removed");
  expect(host.querySelector('a[href="/files/1"]')?.textContent).toBe("contract.pdf");
  expect(row("contract.pdf").hasAttribute("inert")).toBe(false);
});

it("shows a source as being removed until the server has confirmed it", async () => {
  m.getFiles.mockResolvedValueOnce(loaded(source({ id: 1, name: "a.pdf" }), source({ id: 2, name: "b.pdf" }))).mockResolvedValue(loaded(source({ id: 2, name: "b.pdf" })));
  const slow = deferred<Response>();
  m.fetch.mockReturnValueOnce(slow.promise);
  await render();
  await press(button("Remove a.pdf"));
  await press(button("Confirm: Remove a.pdf"));

  expect(row("a.pdf").textContent).toContain("Removing");
  expect(row("a.pdf").hasAttribute("inert")).toBe(true);
  expect(row("b.pdf").textContent).toContain("Ready");
  expect(byText("Remove all")).toBeUndefined(); // only one is left to remove

  await act(async () => slow.resolve(answer(200)));
  await flush();
  expect(host.querySelector('a[href="/files/1"]')).toBeNull();
  expect(notice()).toBe("");
});

it("says what is missing from a source that is ready", async () => {
  m.getFiles.mockResolvedValue(loaded(source({ name: "orders.csv", warnings: ["CSV_ROWS_TRUNCATED:2310"] }), source({ id: 2, name: "all.csv" })));
  await render();
  const notes = [...host.querySelectorAll('[data-testid="reading-note"]')];
  expect(notes.map((note) => note.textContent?.trim())).toEqual(["Only the first 5,000 rows can be searched. 2,310 rows were left out."]);
  expect(notes[0].closest("li")?.textContent).toContain("orders.csv");
});

it("offers a retry only when the file of a failed source is stored", async () => {
  m.getFiles.mockResolvedValue(loaded(
    source({ id: 1, name: "stored.pdf", status: "failed", processingError: "No text found" }),
    source({ id: 2, name: "lost.pdf", status: "failed", processingError: "The upload did not finish.", hasOriginal: false }),
  ));
  await render();
  expect(row("stored.pdf").textContent).toContain("Retry");
  expect(row("lost.pdf").textContent).toContain("The upload did not finish.");
  expect(row("lost.pdf").textContent).not.toContain("Retry");
});

it("reports a partial failure when removing all sources, after a second press", async () => {
  m.getFiles
    .mockResolvedValueOnce(loaded(source({ id: 1, name: "a.pdf" }), source({ id: 2, name: "b.pdf" })))
    .mockResolvedValue(loaded(source({ id: 2, name: "b.pdf" })));
  m.fetch.mockResolvedValueOnce(answer(200)).mockResolvedValueOnce(answer(500));
  await render();

  await press(byText("Remove all"));
  expect(deletions()).toEqual([]);
  expect(document.activeElement?.getAttribute("aria-label")).toBe("Cancel");
  await press(byText("Delete all 2"));

  expect(deletions()).toEqual(["DELETE /api/sources/1", "DELETE /api/sources/2"]);
  expect(notice()).toContain("b.pdf was not removed");
  expect(notice()).toContain("Removed 1 of 2");
  expect(host.querySelector('a[href="/files/1"]')).toBeNull();
  expect(host.querySelector('a[href="/files/2"]')).not.toBeNull();
});

it("removes nothing when 'Remove all' is cancelled", async () => {
  m.getFiles.mockResolvedValue(loaded(source({ id: 1, name: "a.pdf" }), source({ id: 2, name: "b.pdf" })));
  await render();
  await press(byText("Remove all"));
  await press(button("Cancel"));
  expect(byText("Remove all")).toBeDefined();
  expect(deletions()).toEqual([]);
});

it("shows a retryable error, not 'No sources yet', when the list fails to load", async () => {
  m.getFiles.mockResolvedValueOnce({ ok: false, error: "Could not load your sources." });
  await render();
  expect(text()).toContain("Could not refresh your sources");
  expect(text()).not.toContain("No sources yet");

  m.getFiles.mockResolvedValueOnce(loaded(source()));
  await press(byText("Try again"));
  expect(text()).toContain("contract.pdf");
  expect(text()).not.toContain("Could not refresh your sources");
});

it("keeps the last good list when a poll fails", async () => {
  vi.useFakeTimers();
  m.getFiles
    .mockResolvedValueOnce(loaded(source({ status: "processing" })))
    .mockResolvedValue({ ok: false, error: "Could not load your sources." });
  await render();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(text()).toContain("contract.pdf");
  expect(text()).toContain("Could not refresh your sources");
  expect(text()).toContain("may be out of date");
});

it("drops a slow answer that arrives after a newer one", async () => {
  vi.useFakeTimers();
  const slow = deferred<ReturnType<typeof loaded>>();
  m.getFiles
    .mockResolvedValueOnce(loaded(source({ status: "processing" })))
    .mockReturnValueOnce(slow.promise)
    .mockResolvedValueOnce(loaded(source({ status: "ready" })));
  await render();
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); }); // the poll is still in flight
  await act(async () => void window.dispatchEvent(new Event("focus"))); // a newer refresh answers first: ready
  await flush();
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
  await press(host.querySelector("button[aria-expanded]") as HTMLButtonElement);
  expect(host.querySelector('[data-testid="versions-error"]')).not.toBeNull();
  expect(host.querySelector('[data-testid="versions-empty"]')).toBeNull();
});

it("does not claim indexing started when the process-now response reports a failure", async () => {
  m.getFiles.mockResolvedValue(loaded(source({ status: "queued" })));
  m.processSourceNow.mockResolvedValue({ ok: true, claimed: 1, ready: 0, retrying: 0, failed: 1 });
  await render();
  await press(byText("Process now"));
  expect(text()).toContain("Indexing failed");
  expect(text()).not.toContain("Indexing started");
});

it("says why a file was refused, and lets the same file be chosen again", async () => {
  m.getFiles.mockResolvedValue(loaded());
  m.uploadSource.mockResolvedValue({ success: false, error: "Upload blocked" });
  await render();
  const cleared = vi.fn();
  const input = host.querySelector('input[type="file"]') as HTMLInputElement;
  Object.defineProperty(input, "value", { configurable: true, get: () => "C:\\fakepath\\a.pdf", set: cleared });

  await choose(pdf("a.pdf"));
  expect(notice()).toContain("a.pdf was not added");
  expect(notice()).toContain("Upload blocked");
  expect(cleared).toHaveBeenCalledWith("");
});

it("keeps the message about an added file true while indexing moves on", async () => {
  vi.useFakeTimers();
  m.getFiles
    .mockResolvedValueOnce(loaded())
    .mockResolvedValueOnce(loaded(source({ id: 9, name: "a.pdf", status: "processing" })))
    .mockResolvedValue(loaded(source({ id: 9, name: "a.pdf", status: "ready" })));
  m.uploadSource.mockResolvedValue({ success: true, sourceId: 9 });
  await render();
  expect(text()).toContain("No sources yet");

  await choose(pdf("a.pdf"));
  expect(notice()).toContain("Indexing a.pdf");
  await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
  expect(notice()).toContain("a.pdf is ready");
  expect(notice()).not.toContain("Indexing");
  expect(host.querySelector('[data-slot="alert"] a[href="/chat"]')?.textContent).toBe("Ask a question");
});

it("does not call a file ready when it was stored but could not be indexed", async () => {
  m.getFiles
    .mockResolvedValueOnce(loaded())
    .mockResolvedValue(loaded(source({ id: 9, name: "a.pdf", status: "failed", processingError: "No text found" })));
  m.uploadSource.mockResolvedValue({ success: true, sourceId: 9 });
  await render();
  await choose(pdf("a.pdf"));
  expect(notice()).toContain("a.pdf could not be indexed");
  expect(notice()).not.toContain("ready");
  expect(text()).toContain("No text found");
});

it("uploads several files one after the other, and takes more while it is busy", async () => {
  m.getFiles.mockResolvedValue(loaded());
  const first = deferred<{ success: true; sourceId: number }>();
  m.uploadSource.mockReturnValueOnce(first.promise).mockResolvedValue({ success: true, sourceId: 2 });
  await render();

  await choose(pdf("a.pdf"), pdf("b.pdf"));
  expect(text()).toContain("Uploading a.pdf");
  expect(text()).toContain("1 more file waiting");
  await choose(pdf("c.pdf"));
  expect(text()).toContain("2 more files waiting");
  expect(m.uploadSource).toHaveBeenCalledTimes(1);

  await act(async () => first.resolve({ success: true, sourceId: 1 }));
  await flush();
  expect(m.uploadSource.mock.calls.map(([file]) => file.name)).toEqual(["a.pdf", "b.pdf", "c.pdf"]);
  expect(text()).not.toContain("Uploading");
});

it("goes on after a refused file, but stops at the upload limit instead of spending a request on each file", async () => {
  m.getFiles.mockResolvedValue(loaded());
  m.uploadSource
    .mockResolvedValueOnce({ success: false, error: "This file is empty." })
    .mockResolvedValueOnce({ success: false, error: "Too many uploads. Try again in 5 minutes.", rateLimited: true });
  await render();
  await choose(pdf("a.pdf"), pdf("b.pdf"), pdf("c.pdf"), pdf("d.pdf"));

  expect(m.uploadSource).toHaveBeenCalledTimes(2);
  expect(notice()).toContain("4 files were not added");
  expect(notice()).toContain("a.pdf: This file is empty.");
  expect(notice()).toContain("d.pdf: Too many uploads. Try again in 5 minutes.");
});

it("takes files dropped anywhere on the page, and leaves other drags alone", async () => {
  m.getFiles.mockResolvedValue(loaded());
  m.uploadSource.mockResolvedValue({ success: true, sourceId: 1 });
  await render();
  const drop = async (types: string[], files: File[]) => {
    const event = Object.assign(new Event("drop", { bubbles: true, cancelable: true }), { dataTransfer: { types, files } });
    await act(async () => void document.body.dispatchEvent(event));
    await flush();
    return event.defaultPrevented;
  };
  expect(await drop(["text/plain"], [])).toBe(false);
  expect(m.uploadSource).not.toHaveBeenCalled();
  // Not prevented, the browser would leave Scribe to open the file.
  expect(await drop(["Files"], [pdf("dropped.pdf")])).toBe(true);
  expect(m.uploadSource.mock.calls[0][0].name).toBe("dropped.pdf");
});
