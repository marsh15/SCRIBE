import { addSources, ask, citations, corpus, expect, main, openCitation, signIn, source, startEmpty, test, textFile } from "./support";

const LEAVE = "How many working days of annual leave do full-time employees get?";

test.beforeEach(startEmpty);

test("sign in, add a document, ask, open the citation, and find it all again after a reload", async ({ page }) => {
  // A page that needs an account sends the visitor to Scribe's own sign-in page and back again.
  await page.goto("/upload");
  await expect(page).toHaveURL(/\/sign-in\?/);
  await page.getByRole("button", { name: "Continue as Asha Rao" }).click();
  await expect(page).toHaveURL(/\/upload$/);
  await expect(page.getByText("Asha Rao", { exact: true })).toBeVisible();

  await addSources(page, corpus("hr-leave-policy-2026.pdf"));
  await ask(page, LEAVE);
  await expect(main(page)).toContainText("27 working days of annual leave");
  await expect(main(page).getByText(/^✓?\s*Verified$/).first()).toBeVisible();

  const dialog = await openCitation(page);
  await expect(dialog.getByRole("heading")).toHaveText("hr-leave-policy-2026.pdf, Page 2");
  await expect(dialog.locator("blockquote")).toContainText("entitled to 27 working days of annual leave per calendar year");
  await expect(dialog.getByRole("img", { name: "hr-leave-policy-2026.pdf, page 2, cited passage highlighted" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(citations(page).first()).toBeFocused();

  await page.reload();
  await expect(citations(page).first()).toBeVisible();
  await expect(main(page).getByTestId("invalid-citation")).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Exhibits" })).toContainText("27 working days");
  await openCitation(page);
});

test("a new version answers from then on, and an old citation still opens the old version", async ({ page, context }) => {
  await signIn(context, "Asha Rao");
  const handbook = (days: string) => textFile("handbook.md", `# Handbook\n\n## Notice period\n\nThe notice period for an employee is ${days} days.\n`, "text/markdown");
  await addSources(page, handbook("thirty"));
  await ask(page, "What is the notice period for an employee?");
  await expect(main(page)).toContainText("thirty days");
  const firstAnswer = page.url();

  await page.goto("/upload");
  const choosing = page.waitForEvent("filechooser");
  await source(page, "handbook.md").getByRole("button", { name: /new version/i }).click();
  await (await choosing).setFiles(handbook("sixty"));
  await expect(source(page, "handbook.md")).toContainText(/v2[\s\S]*Active/i, { timeout: 45_000 });

  await ask(page, "What is the notice period for an employee?");
  await expect(main(page)).toContainText("sixty days");
  await expect(main(page)).not.toContainText("thirty days");

  await page.goto(firstAnswer);
  const dialog = await openCitation(page);
  await expect(dialog).toContainText("version 1");
  await expect(dialog.locator("pre mark")).toContainText("thirty days");
});
