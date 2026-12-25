// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getFiles: vi.fn(), deleteFile: vi.fn() }));
vi.mock("@/app/files/actions", () => ({ getFiles: m.getFiles, deleteFile: m.deleteFile }));

import { SourcesProvider } from "@/components/sources-provider";

/** Long enough for the list to be loaded once more, however long it has been polled. */
const POLL_MS = 5_000;

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const fetchMock = vi.fn();
const list = (...rows: Array<{ id: number; busy?: boolean; overdue?: boolean }>) =>
  m.getFiles.mockImplementation(async () => ({ ok: true, data: rows.map((row) => ({ status: "ready", busy: false, overdue: false, ...row })) }));
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));
const asked = () => fetchMock.mock.calls.map(([url, init]) => [url, JSON.parse(init.body).sourceId]);

beforeEach(async () => {
  vi.useFakeTimers();
  Object.values(m).forEach((fn) => fn.mockReset());
  fetchMock.mockReset().mockImplementation(async () => new Response(JSON.stringify({ ok: true, ticked: true })));
  vi.stubGlobal("fetch", fetchMock);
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
const open = async () => {
  await act(async () => root.render(<SourcesProvider>{null}</SourcesProvider>));
  await wait(0);
};

it("keeps loading the list while a new version of a ready source is on its way, and no longer", async () => {
  list({ id: 1, busy: true });
  await open();
  expect(m.getFiles).toHaveBeenCalledTimes(1);
  await wait(2_000); // a short document is ready by now, so the first look comes soon
  expect(m.getFiles).toHaveBeenCalledTimes(2);
  await wait(60_000); // a long one is not worth a request every second and a half
  expect(m.getFiles.mock.calls.length).toBeLessThan(22);
  list({ id: 1 });
  await wait(6_000);
  const looked = m.getFiles.mock.calls.length;
  await wait(60_000);
  expect(m.getFiles).toHaveBeenCalledTimes(looked);
  expect(fetchMock).not.toHaveBeenCalled();
});

it("asks for a source that nobody is working on, and less often each time it does not help", async () => {
  list({ id: 7, busy: true, overdue: true });
  await open();
  expect(asked()).toEqual([["/api/sources/process-now", 7]]);
  await wait(25_000);
  expect(asked()).toHaveLength(1);
  await wait(10_000); // 30 s after the first
  expect(asked()).toHaveLength(2);
  await wait(50_000);
  expect(asked()).toHaveLength(2);
  await wait(15_000); // 60 s after the second
  expect(asked()).toHaveLength(3);
});

it("asks for one source at a time, and at once again for a source that had moved on", async () => {
  list({ id: 7, busy: true, overdue: true }, { id: 8, busy: true, overdue: true });
  await open();
  expect(asked().map(([, id]) => id)).toEqual([7]);
  await wait(POLL_MS);
  expect(asked().map(([, id]) => id)).toEqual([7, 8]);
  list({ id: 7, busy: true }, { id: 8, busy: true });
  await wait(POLL_MS);
  list({ id: 7, busy: true, overdue: true }, { id: 8, busy: true });
  await wait(POLL_MS);
  expect(asked().map(([, id]) => id)).toEqual([7, 8, 7]);
});

it("keeps going when asking fails", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  list({ id: 7, busy: true, overdue: true });
  await open();
  await wait(POLL_MS);
  expect(m.getFiles.mock.calls.length).toBeGreaterThan(1);
});
