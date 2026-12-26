// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getFiles: vi.fn(), refresh: vi.fn() }));
vi.mock("@/app/files/actions", () => ({ getFiles: m.getFiles }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: m.refresh }) }));

import { useSources, type Sources } from "@/components/sources-context";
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

describe("removing", () => {
  let sources: Sources;
  function Probe() {
    sources = useSources();
    return null;
  }
  const openPage = async () => {
    await act(async () => root.render(<SourcesProvider key={Math.random()}><Probe /></SourcesProvider>));
    await wait(0);
  };
  const ids = () => sources.files.map((file) => file.id);

  it("does not load a list while something is being deleted, not even on the next page", async () => {
    let respond!: (response: Response) => void;
    fetchMock.mockReturnValueOnce(new Promise((resolve) => (respond = resolve)));
    list({ id: 1 }, { id: 2 });
    await openPage();
    let refused: number[] | undefined;
    await act(async () => void sources.remove([1]).then((result) => (refused = result)));
    expect([...sources.removing]).toEqual([1]);

    m.getFiles.mockClear();
    await openPage(); // the reader goes on; this page has a list of its own
    await wait(1_000);
    expect(m.getFiles).not.toHaveBeenCalled(); // the server might still say that source 1 is there

    list({ id: 2 });
    await act(async () => respond(new Response("{}")));
    await wait(0);
    expect(ids()).toEqual([2]);
    expect(refused).toEqual([]);
  });

  it("asks the server for all of them at once, so that none is lost when the page is left", async () => {
    const respond: Array<(response: Response) => void> = [];
    fetchMock.mockImplementation(() => new Promise((resolve) => respond.push(resolve)));
    list({ id: 1 }, { id: 2 }, { id: 3 });
    await openPage();
    await act(async () => void sources.remove([1, 2, 3]));
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(["/api/sources/1", "/api/sources/2", "/api/sources/3"]);
    await act(async () => respond.forEach((answer) => answer(new Response("{}"))));
  });

  it("reports only what is still there: a 404 can mean that it is gone, or that the session has ended", async () => {
    list({ id: 1 }, { id: 2 });
    await openPage();
    fetchMock.mockImplementation(async () => new Response("", { status: 404 }));
    list({ id: 2 }); // 1 was removed in another window
    let refused: number[] | undefined;
    await act(async () => void (refused = await sources.remove([1])));
    expect(refused).toEqual([]);
    expect(ids()).toEqual([2]);

    m.getFiles.mockResolvedValue({ ok: false, error: "Could not load your sources." });
    await act(async () => void (refused = await sources.remove([2])));
    expect(refused).toEqual([2]);
    expect(ids()).toEqual([2]);
    expect(sources.removing.size).toBe(0);
  });
});
