import { expect, it, vi } from "vitest";
import { isRetryableDatabaseError, withDatabaseRetry } from "@/lib/db-retry";

const pgError = (code: string) => Object.assign(new Error("deadlock detected"), { code });

it("retries a deadlock, also when Drizzle has wrapped it", async () => {
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const run = vi.fn()
    .mockRejectedValueOnce(new Error("Failed query: select 1", { cause: pgError("40P01") }))
    .mockResolvedValue("done");
  expect(await withDatabaseRetry("test", run)).toBe("done");
  expect(run).toHaveBeenCalledTimes(2);
});

it("does not retry an error that would only happen again", () => {
  expect(isRetryableDatabaseError(new Error("Failed query", { cause: pgError("23505") }))).toBe(false);
  expect(isRetryableDatabaseError(new Error("boom"))).toBe(false);
});
