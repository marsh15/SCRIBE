import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { deleteRequest, deletionsDone } from "@/lib/delete-request";

const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

it("sends a request that outlives the page, but not one that lasts for ever", async () => {
  fetchMock.mockResolvedValue(new Response("{}"));
  const limit = vi.spyOn(AbortSignal, "timeout");
  expect(await deleteRequest("/api/sources/7")).toBe(true);
  expect(fetchMock.mock.calls).toEqual([["/api/sources/7", { method: "DELETE", keepalive: true, signal: limit.mock.results[0].value }]]);
  expect(limit).toHaveBeenCalledWith(20_000);
});

it.each([401, 404, 429, 500])("counts %i as a refusal", async (status) => {
  fetchMock.mockResolvedValue(new Response("", { status }));
  expect(await deleteRequest("/api/sources/7")).toBe(false);
});

it("counts a broken connection as a refusal", async () => {
  fetchMock.mockRejectedValue(new TypeError("Failed to fetch"));
  expect(await deleteRequest("/api/sources/7")).toBe(false);
});

it("knows when every deletion is over, however it ended", async () => {
  const respond: Array<(response: Response) => void> = [];
  fetchMock.mockImplementation(() => new Promise((resolve) => respond.push(resolve)));
  await deletionsDone(); // nothing to wait for
  const requests = [deleteRequest("/api/sources/1"), deleteRequest("/api/chats/c1")];
  const done = vi.fn();
  void deletionsDone().then(done);
  respond[0](new Response("{}"));
  await requests[0];
  expect(done).not.toHaveBeenCalled();
  respond[1](new Response("", { status: 500 }));
  await requests[1];
  await deletionsDone();
  expect(done).toHaveBeenCalledTimes(1);
});
