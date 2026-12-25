import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests of the whole product: the production build, the real Python service and a real Postgres. Only the hosted
 * providers are replaced (scripts/local-stack), so no account, key or network is needed.
 *
 *   npm run test:e2e                       everything
 *   npm run test:e2e -- journey --headed   one file, in a visible browser
 *   PORT=3100 npm run test:e2e             against a running `npm run local -- --prod`. The tests delete what is in it.
 */
const port = Number(process.env.PORT ?? 3200);
const database = process.env.LOCAL_STACK_DATABASE_URL ?? "postgresql://scribe:scribe@localhost:54329/scribe_e2e_test";

export default defineConfig({
  testDir: "e2e",
  testMatch: "*.e2e.ts",
  workers: 1, // one database, and one set of stand-ins that tests can make fail
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0, // a test that needs the second try is reported as flaky
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${port}`, trace: "retain-on-failure", screenshot: "only-on-failure" },
  projects: [
    { name: "chromium", use: devices["Desktop Chrome"], testIgnore: "phone.e2e.ts" },
    { name: "phone", use: devices["Pixel 7"], testMatch: ["accessibility.e2e.ts", "phone.e2e.ts"] },
    { name: "firefox", use: devices["Desktop Firefox"], testMatch: "journey.e2e.ts" },
    { name: "webkit", use: devices["Desktop Safari"], testMatch: "journey.e2e.ts" },
  ],
  webServer: {
    command: "node scripts/local-stack/run.mjs --prod --reset",
    url: `http://localhost:${port}/api/health`,
    env: { PORT: String(port), LOCAL_STACK_DATABASE_URL: database },
    timeout: 15 * 60_000,
    reuseExistingServer: !process.env.CI,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
