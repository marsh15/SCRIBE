import path from "node:path";
import { expect, test as base, type BrowserContext, type Locator, type Page } from "@playwright/test";

const appPort = Number(process.env.PORT ?? 3200);
const appUrl = `http://localhost:${appPort}`;
const stackUrl = `http://localhost:${Number(process.env.LOCAL_STACK_PORT ?? appPort + 1)}`;

/** A document of the evaluation corpus. */
export const corpus = (name: string) => path.join(process.cwd(), "fixtures/corpus", name);
/** A document that only these tests use. */
export const sample = (name: string) => path.join(process.cwd(), "e2e/documents", name);
export const textFile = (name: string, content: string | Buffer, mimeType = "text/plain") => ({
  name,
  mimeType,
  buffer: Buffer.isBuffer(content) ? content : Buffer.from(content),
});
export type Upload = string | ReturnType<typeof textFile>;
const nameOf = (file: Upload) => (typeof file === "string" ? path.basename(file) : file.name);

async function control(action: string, body: unknown = {}) {
  const response = await fetch(`${stackUrl}/control/${action}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`The local stack refused ${action}: ${response.status}`);
}

/** The stand-ins for the hosted providers. Whatever a test asks for is taken back after it. */
export const providers = {
  /** The next `times` requests whose path contains `path` fail with `status`, or only wait. */
  fail: (fault: { path: string; status?: number; times?: number; delay_ms?: number }) => control("fault", fault),
  /** What the chat model answers next, word for word, and what text recognition reads on the next scanned pages. */
  script: (script: { answers?: string[]; ocr_pages?: string[]; token_delay_ms?: number }) => control("script", script),
};
/** The providers work again. Happens after every test by itself. */
export const resetProviders = () => control("reset");
/** Every source, conversation and request count of everybody is gone. */
export const startEmpty = () => control("forget");

export async function signIn(context: BrowserContext, name: "Asha Rao" | "Ben Okoye" | "Ines Admin") {
  const people = (await (await fetch(`${stackUrl}/clerk/sessions`)).json()) as { name: string; token: string; issuedAt: number }[];
  const person = people.find((p) => p.name === name)!;
  await context.addCookies([
    { name: "__session", value: person.token, url: appUrl },
    { name: "__client_uat", value: String(person.issuedAt), url: appUrl },
  ]);
}

/** The security policy is in report-only mode and does not list the local stand-ins; browsers mention that as an error. */
const localStackNoise = (message: string) =>
  /report-only mode, but does not specify/i.test(message) || (/\[Report Only\]|\(Report-Only policy\)/i.test(message) && message.includes(stackUrl));
/** WebKit's words for a request that ended because the page was left. Within one origin there are no access control checks. */
const leftThePage = (message: string) => message.includes(`/localhost:${appPort}/`) && message.endsWith("due to access control checks.");

type Options = { /** Errors in the browser console that the test provokes on purpose. */ expectedErrors: RegExp[] };

export const test = base.extend<Options & { noErrors: void }>({
  expectedErrors: [[], { option: true }],
  /** A page that looks right but throws, or a request that fails unseen, fails the test. */
  noErrors: [
    async ({ page, expectedErrors }, run) => {
      const errors: string[] = [];
      const record = (message: string) => {
        if (!localStackNoise(message) && !leftThePage(message)) errors.push(`${page.url()}: ${message}`);
      };
      page.on("pageerror", (error) => record(error.message));
      page.on("console", (message) => message.type() === "error" && record(message.text()));
      await run();
      await control("reset");
      expect(errors.filter((error) => !expectedErrors.some((expected) => expected.test(error)))).toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const main = (page: Page) => page.getByRole("main");

/** The entry of a source in the list on /upload. */
export const source = (page: Page, name: string): Locator =>
  page.getByRole("region", { name: "Your sources" }).getByRole("listitem").filter({ has: page.getByRole("link", { name, exact: true }) });

/** Adds files on /upload and waits until all of them can be searched. */
export async function addSources(page: Page, ...files: Upload[]) {
  await page.goto("/upload");
  // a mix of paths and in-memory files is not accepted in one call
  const inMemory = files.filter((file) => typeof file !== "string");
  const paths = files.filter((file) => typeof file === "string");
  for (const batch of [paths, inMemory]) {
    if (batch.length === 0) continue;
    await page.getByLabel("Files to add").setInputFiles(batch as string[]);
    for (const file of batch) await expect(source(page, nameOf(file)).getByText("Ready", { exact: true })).toBeVisible({ timeout: 45_000 });
  }
}

/** Asks a new question and waits for the checked answer. */
export async function ask(page: Page, question: string) {
  await page.goto("/chat");
  await main(page).getByRole("textbox").fill(question);
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/chat\/[^/]+$/);
  await expect(main(page).getByTestId("verification-status")).toHaveText(/Verification complete/);
}

/** Citation tags in the text of the answer. */
export const citations = (page: Page) => main(page).getByRole("button", { name: /^Citation E\d+:/ });

/** Opens a citation and returns the dialog, once its original is there. */
export async function openCitation(page: Page, index = 0) {
  await citations(page).nth(index).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Opening citation…")).toBeHidden();
  await expect(dialog.locator("blockquote")).toBeVisible();
  return dialog;
}
