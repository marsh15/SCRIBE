// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const put = vi.hoisted(() => vi.fn());
vi.mock("@vercel/blob/client", () => ({ put }));

import { useSourceUpload } from "@/hooks/useSourceUpload";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
const probe: { api: ReturnType<typeof useSourceUpload> | null } = { api: null };
function Probe() {
  probe.api = useSourceUpload();
  return null;
}
const api = () => probe.api!;
beforeEach(() => {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root.render(<Probe />));
  put.mockReset();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const file = new File(["# v2"], "notes.md", { type: "text/markdown" });

it("reserves a version, uploads privately with the issued token, then asks the queue to run", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ ok: true, version: { id: "vid", versionNumber: 2 }, uploadPath: "sources/u/7/v2/notes.md", clientToken: "tok" }))
    .mockResolvedValueOnce(json({ ok: true, ticked: true }));
  vi.stubGlobal("fetch", fetchMock);
  put.mockResolvedValue({});
  let result: Awaited<ReturnType<ReturnType<typeof api>["uploadNewVersion"]>> | undefined;
  await act(async () => {
    result = await api().uploadNewVersion(7, file);
  });
  expect(result).toEqual({ success: true, sourceId: 7, versionNumber: 2 });
  expect(fetchMock.mock.calls[0][0]).toBe("/api/sources/7/versions");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ name: "notes.md", size: file.size, type: "text/markdown" });
  expect(put).toHaveBeenCalledWith("sources/u/7/v2/notes.md", file, expect.objectContaining({ access: "private", token: "tok" }));
  expect(fetchMock.mock.calls[1][0]).toBe("/api/sources/process-now");
});

it("surfaces a refused reservation without uploading anything", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ error: "Source not found", code: "source_not_found" }, 404)));
  let result: Awaited<ReturnType<ReturnType<typeof api>["uploadNewVersion"]>> | undefined;
  await act(async () => {
    result = await api().uploadNewVersion(7, file);
  });
  expect(result).toEqual({ success: false, error: "Source not found" });
  expect(put).not.toHaveBeenCalled();
  expect(api().state.status).toBe("error");
});

it("takes a source back out of the list when its bytes never arrive", async () => {
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(json({ source: { id: 31 }, uploadPath: "sources/u/31/notes.md", clientToken: "tok" }))
    .mockResolvedValueOnce(json({ ok: true }));
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  put.mockRejectedValue(new TypeError("Failed to fetch"));
  let result: Awaited<ReturnType<ReturnType<typeof api>["uploadSource"]>> | undefined;
  await act(async () => {
    result = await api().uploadSource(file);
  });
  expect(result).toEqual({ success: false, error: "The upload did not finish. Check your connection and try again." });
  expect(fetchMock.mock.calls[1]).toEqual(["/api/sources/31", expect.objectContaining({ method: "DELETE", keepalive: true })]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it.each([
  [new File(["x"], "photo.heic", { type: "image/heic" }), "This file type is not supported"],
  [new File([], "notes.md", { type: "text/markdown" }), "This file is empty."],
])("refuses a file it could never index without sending anything", async (bad, reason) => {
  const fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
  let result: Awaited<ReturnType<ReturnType<typeof api>["uploadSource"]>> | undefined;
  await act(async () => {
    result = await api().uploadSource(bad);
  });
  expect(result).toMatchObject({ success: false, error: expect.stringContaining(reason) });
  expect(fetchMock).not.toHaveBeenCalled();
});

it("marks a refusal that every following file would get too", async () => {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(json({ error: "Too many uploads.", code: "rate_limited" }, 429)));
  let result: Awaited<ReturnType<ReturnType<typeof api>["uploadSource"]>> | undefined;
  await act(async () => {
    result = await api().uploadSource(file);
  });
  expect(result).toEqual({ success: false, error: "Too many uploads.", rateLimited: true });
});
