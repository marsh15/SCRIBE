import { beforeEach, describe, expect, it, vi } from "vitest";

const { runQueuedSourceIntake } = vi.hoisted(() => ({
  runQueuedSourceIntake: vi.fn(),
}));

vi.mock("@/lib/env", () => ({ env: { CRON_SECRET: "cron-secret" } }));
const { finishStoredUploads, failAbandonedIntake, recoverTimedOutJobs, pythonEngineConfigured } = vi.hoisted(() => ({
  finishStoredUploads: vi.fn(async () => 2),
  recoverTimedOutJobs: vi.fn(async () => 0),
  failAbandonedIntake: vi.fn(async () => ({ staleUploadsFailed: 0, abandonedLegacySourcesFailed: 0 })),
  pythonEngineConfigured: vi.fn(() => false),
}));
vi.mock("@/lib/ingestion/source-intake", () => ({ runQueuedSourceIntake, failAbandonedIntake, recoverTimedOutJobs }));
vi.mock("@/lib/ingestion/finish-uploads", () => ({ finishStoredUploads }));
vi.mock("@/lib/ingestion/source-delete", () => ({ pythonEngineConfigured }));

import { GET } from "@/app/api/internal/ingest/run/route";

describe("Source intake cron interface", () => {
  beforeEach(() => {
    finishStoredUploads.mockClear();
    runQueuedSourceIntake.mockReset();
    runQueuedSourceIntake.mockResolvedValue({
      claimed: 0,
      ready: 0,
      retrying: 0,
      failed: 0,
    });
  });

  it("rejects requests without Vercel bearer authentication", async () => {
    const response = await GET(new Request("https://scribe.example/api/internal/ingest/run"));
    expect(response.status).toBe(401);
    expect(finishStoredUploads).not.toHaveBeenCalled();
    expect(runQueuedSourceIntake).not.toHaveBeenCalled();
  });

  it("runs one queued Source for an authenticated cron request", async () => {
    const response = await GET(
      new Request("https://scribe.example/api/internal/ingest/run?limit=1", {
        headers: { authorization: "Bearer cron-secret" },
      })
    );
    expect(response.status).toBe(200);
    expect(runQueuedSourceIntake).toHaveBeenCalledWith(1);
    expect(await response.json()).toMatchObject({ ok: true, uploadsFinished: 2 });
    // The worker fails uploads that are too old, so the ones whose file did arrive are finished first.
    expect(finishStoredUploads.mock.invocationCallOrder[0]).toBeLessThan(runQueuedSourceIntake.mock.invocationCallOrder[0]);
  });

  it("leaves the queue alone when the Python engine owns it, and only cleans up what that engine does not see", async () => {
    pythonEngineConfigured.mockReturnValueOnce(true);
    const response = await GET(
      new Request("https://scribe.example/api/internal/ingest/run", { headers: { authorization: "Bearer cron-secret" } })
    );
    expect(response.status).toBe(200);
    expect(runQueuedSourceIntake).not.toHaveBeenCalled();
    expect(failAbandonedIntake).toHaveBeenCalledOnce();
    expect(finishStoredUploads.mock.invocationCallOrder[0]).toBeLessThan(failAbandonedIntake.mock.invocationCallOrder[0]);
    expect(recoverTimedOutJobs).toHaveBeenCalledOnce();
  });
});
