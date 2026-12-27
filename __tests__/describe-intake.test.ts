import { describe, expect, it } from "vitest";
import { describeIntake } from "@/lib/ingestion/intake-client";

describe("describeIntake (what a process-now response may honestly say)", () => {
  it("says indexing started only when work was claimed and nothing failed or is retrying", () => {
    expect(describeIntake({ claimed: 1 }).status).toBe("processing");
    expect(describeIntake({ ticked: true }).status).toBe("processing");
  });

  it("reports a failure even when the job was claimed", () => {
    const outcome = describeIntake({ claimed: 1, failed: 1 });
    expect(outcome.status).toBe("failed");
    expect(outcome.message).not.toMatch(/started/i);
  });

  it("reports a retry even when the job was claimed", () => {
    const outcome = describeIntake({ claimed: 1, retrying: 1 });
    expect(outcome.status).toBe("retrying");
    expect(outcome.message).toMatch(/retried/);
  });

  it("prefers ready, and falls back to queued when nothing happened", () => {
    expect(describeIntake({ claimed: 1, ready: 1, failed: 1 }).status).toBe("ready");
    expect(describeIntake({}).status).toBe("queued");
  });
});
