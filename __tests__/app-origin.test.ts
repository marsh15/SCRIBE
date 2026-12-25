import { afterEach, expect, it, vi } from "vitest";
import { appOrigin } from "@/lib/app-origin";

const req = new Request("https://preview.example/api/sources/reserve");
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it.each([
  ["https://scribe.example/some/path", "https://scribe.example"],
  [" scribe.example ", "https://scribe.example"],
  ["http://localhost:3100", "http://localhost:3100"],
  ["localhost:3100", "https://localhost:3100"], // without a scheme this reads as the scheme "localhost:"
  ["", "https://preview.example"],
])("NEXT_PUBLIC_APP_URL=%j is reached at %s", (configured, origin) => {
  vi.stubEnv("NEXT_PUBLIC_APP_URL", configured);
  expect(appOrigin(req)).toBe(origin);
});

it("falls back to the request, and says so, when the setting is not an address", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubEnv("NEXT_PUBLIC_APP_URL", "not an address");
  expect(appOrigin(req)).toBe("https://preview.example");
  expect(warn).toHaveBeenCalledOnce();
});
