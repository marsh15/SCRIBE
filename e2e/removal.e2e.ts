import type { Page } from "@playwright/test";
import { addSources, ask, corpus, expect, main, providers, resetProviders, signIn, source, startEmpty, test, textFile } from "./support";

const handbook = textFile("handbook.md", "# Handbook\n\nThe notice period for an employee is thirty days.\n", "text/markdown");
const QUESTION = "What is the notice period for an employee?";

test.beforeEach(async ({ context }) => {
  await startEmpty();
  await signIn(context, "Asha Rao");
});

/** Presses a delete button twice: the first press only arms it. */
async function confirm(page: Page, label: string) {
  await page.getByRole("button", { name: label, exact: true }).click();
  await page.getByRole("button", { name: `Confirm: ${label}`, exact: true }).click();
}

test("after a source is removed, its old citation says so and shows nothing of it", async ({ page }) => {
  await addSources(page, corpus("glossary.txt"), handbook);
  await ask(page, QUESTION);
  const answer = page.url();
  await page.goto("/upload");
  await confirm(page, "Remove handbook.md");
  await expect(source(page, "handbook.md")).toHaveCount(0);
  await page.goto(answer);
  await main(page).getByRole("button", { name: /^Citation E1/ }).first().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Source deleted");
  await expect(dialog).not.toContainText("thirty days");
});

test("a source is not shown as gone before it is, and is removed even if the reader leaves at once", async ({ page }) => {
  await addSources(page, corpus("glossary.txt"), handbook);
  await providers.fail({ path: "/neon/sql", delay_ms: 1_500, times: 50 }); // the database is slow
  await page.evaluate(() => window.dispatchEvent(new Event("focus"))); // and the page is loading its list again
  await confirm(page, "Remove handbook.md");
  await expect(source(page, "handbook.md")).toContainText("Removing");
  await page.goto("/pricing");
  await resetProviders();
  await expect(async () => {
    await page.goto("/upload");
    await expect(source(page, "glossary.txt")).toBeVisible(); // the list is there
    await expect(source(page, "handbook.md")).toHaveCount(0, { timeout: 500 });
  }).toPass({ timeout: 20_000 });
});

test("a deleted conversation is gone, also for the Back button", async ({ page }) => {
  await addSources(page, handbook);
  await ask(page, QUESTION);
  const rail = page.getByRole("region", { name: /^Questions/ });
  await rail.getByRole("listitem").hover();
  await confirm(page, `Delete question ${QUESTION}`);
  await expect(page).toHaveURL(/\/chat$/);
  await expect(rail).toContainText("Questions you ask are kept here.");
  await page.goBack();
  await expect(page.getByRole("heading", { name: "There is nothing here" })).toBeVisible();
});
