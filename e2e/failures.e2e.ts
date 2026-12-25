import { addSources, ask, corpus, expect, main, providers, resetProviders, signIn, source, startEmpty, test, textFile } from "./support";

const handbook = textFile("handbook.md", "# Handbook\n\nThe notice period for an employee is thirty days.\n", "text/markdown");
const QUESTION = "What is the notice period for an employee?";

test.beforeEach(async ({ context }) => {
  await startEmpty();
  await signIn(context, "Asha Rao");
});

test("asked for something the documents do not say, Scribe says that and cites nothing", async ({ page }) => {
  await addSources(page, handbook);
  await page.goto("/chat");
  await main(page).getByRole("textbox").fill("Which colour is the roof of the Madrid office?");
  await page.keyboard.press("Enter");
  await expect(main(page)).toContainText(/do(es)? not contain|could ?n.t find|not enough information/i);
  await expect(main(page).getByRole("button", { name: /^Citation/ })).toHaveCount(0);
});

test.describe("provider trouble", () => {
  test.use({ expectedErrors: [/Failed to load resource.*(429|500|503)/, /status of (429|500|503)/] });

  test("the model is down: the reader is told, and can try again", async ({ page }) => {
    await addSources(page, handbook);
    await providers.fail({ path: "streamGenerateContent", status: 503, times: 20 });
    await page.goto("/chat");
    await main(page).getByRole("textbox").fill(QUESTION);
    await page.keyboard.press("Enter");
    const alert = main(page).getByRole("alert");
    await expect(alert).toBeVisible({ timeout: 40_000 });
    await expect(alert).not.toContainText(/503|gemini|google|api key/i);
    await resetProviders();
    await main(page).getByRole("button", { name: "Try again" }).click();
    await expect(main(page)).toContainText("thirty days");
  });

  test("a file that cannot be indexed right now is tried again and becomes ready", async ({ page }) => {
    await page.goto("/upload");
    await providers.fail({ path: "batchEmbedContents", status: 503, times: 8 });
    await page.getByLabel("Files to add").setInputFiles(handbook);
    await expect(source(page, "handbook.md")).toContainText("Scribe will try again by itself", { timeout: 60_000 });
    await resetProviders();
    await source(page, "handbook.md").getByRole("button", { name: "Process now" }).click();
    await expect(source(page, "handbook.md").getByText("Ready", { exact: true })).toBeVisible({ timeout: 45_000 });
  });
});

test("files that cannot be read are refused in words, and the good ones go on", async ({ page }) => {
  await page.goto("/upload");
  await page.getByLabel("Files to add").setInputFiles([
    { name: "photo.heic", mimeType: "image/heic", buffer: Buffer.from("x") },
    { name: "broken.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 and then nothing that makes sense") },
    handbook,
  ]);
  await expect(source(page, "handbook.md").getByText("Ready", { exact: true })).toBeVisible({ timeout: 45_000 });
  await expect(source(page, "broken.pdf")).toContainText("damaged or not a valid PDF");
  await expect(page.getByRole("alert").first()).toContainText("photo.heic");
});

test("after a source is removed, its old citation says so and shows nothing of it", async ({ page }) => {
  await addSources(page, corpus("glossary.txt"), handbook);
  await ask(page, QUESTION);
  const answer = page.url();
  await page.goto("/upload");
  await page.getByRole("button", { name: "Remove handbook.md", exact: true }).last().click();
  await page.getByRole("button", { name: "Confirm: Remove handbook.md" }).last().click();
  await expect(source(page, "handbook.md")).toHaveCount(0);
  await page.goto(answer);
  await main(page).getByRole("button", { name: /^Citation E1/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Source deleted");
  await expect(dialog).not.toContainText("thirty days");
});
