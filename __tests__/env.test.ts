import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env";

describe("engine flags", () => {
  it("defaults to legacy for both and needs no secret", () => {
    expect(parseEnv({})).toMatchObject({ INGEST_ENGINE: "legacy", RETRIEVAL_ENGINE: "legacy" });
  });

  it("accepts python for both with the internal secret", () => {
    expect(parseEnv({ INGEST_ENGINE: "python", RETRIEVAL_ENGINE: "python", INTERNAL_SERVICE_SECRET: "s" }).INGEST_ENGINE).toBe("python");
  });

  it.each([["python", "legacy"], ["legacy", "python"]])("refuses ingest=%s with retrieval=%s: uploads would be unsearchable", (ingest, retrieval) => {
    expect(() => parseEnv({ INGEST_ENGINE: ingest, RETRIEVAL_ENGINE: retrieval, INTERNAL_SERVICE_SECRET: "s" })).toThrow("must match");
  });

  it("treats a blank value as not set, as in .env.example", () => {
    expect(parseEnv({ GOOGLE_CHAT_MODEL: "", INTERNAL_SERVICE_SECRET: " " })).toMatchObject({ INGEST_ENGINE: "legacy" });
    expect(() => parseEnv({ INGEST_ENGINE: "python", RETRIEVAL_ENGINE: "python", INTERNAL_SERVICE_SECRET: "" })).toThrow("INTERNAL_SERVICE_SECRET");
  });

  it("refuses python without the internal secret", () => {
    expect(() => parseEnv({ INGEST_ENGINE: "python", RETRIEVAL_ENGINE: "python" })).toThrow("INTERNAL_SERVICE_SECRET");
  });
});
