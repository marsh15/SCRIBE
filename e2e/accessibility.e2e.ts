import { readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { addSources, ask, corpus, expect, openCitation, signIn, startEmpty, test } from "./support";

const axe = readFileSync(path.join(process.cwd(), "node_modules/axe-core/axe.min.js"), "utf8");
const RULES = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];

/** Everything axe can check by itself, and that nothing makes the page scroll sideways. */
async function check(page: Page, name: string) {
  await page.waitForLoadState("networkidle");
  // Text that is fading in has too little contrast until it has arrived. A spinner never arrives, so it is not waited for.
  await page.evaluate(() =>
    Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime !== Infinity).map((a) => a.finished)),
  );
  await page.evaluate(axe);
  const problems = await page.evaluate(async (rules) => {
    const { violations } = await (window as unknown as { axe: typeof import("axe-core") }).axe.run(document, { runOnly: rules });
    return violations.flatMap((v) =>
      v.nodes
        // The handles between the panes belong to no pane, so they are the one thing outside every landmark.
        .filter((n) => !(v.id === "region" && n.html.includes('role="separator"')))
        .map((n) => `${v.id} (${v.impact}): ${n.html.slice(0, 140)}`),
    );
  }, RULES);
  expect.soft(problems, `${name}: accessibility`).toEqual([]);
  const tooWide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect.soft(tooWide, `${name}: pixels wider than the screen`).toBeLessThanOrEqual(0);
}

/** Opens every folded section, also the ones inside another. */
async function unfold(page: Page) {
  const closed = page.locator("details:not([open]) > summary");
  while (await closed.count()) await closed.first().click();
}

test.use({ expectedErrors: [/status of 404/] }); // the missing page

test("public pages", async ({ page }) => {
  for (const address of ["/", "/pricing", "/changelog", "/sign-in", "/no-such-page"]) {
    await page.goto(address);
    await check(page, address);
  }
});

test("the workspace, empty and in use", async ({ page, context }) => {
  test.setTimeout(150_000);
  await startEmpty();
  await signIn(context, "Asha Rao");
  for (const address of ["/chat", "/upload", "/compare", "/settings/billing"]) {
    await page.goto(address);
    await check(page, `${address} (empty)`);
  }
  await addSources(page, corpus("hr-leave-policy-2026.pdf"), corpus("office-locations.csv"));
  await check(page, "/upload (two sources)");
  const source = await page.getByRole("link", { name: "hr-leave-policy-2026.pdf" }).last().getAttribute("href");
  await page.goto(source!);
  await page.getByRole("tab").first().waitFor();
  for (const tab of await page.getByRole("tab", { name: /Original|Structure|Chunks|Versions|History/ }).all()) {
    await tab.click();
    await expect(page.getByText(/^Loading/)).toHaveCount(0);
    await check(page, `source, ${await tab.innerText()}`);
  }
  await ask(page, "How many working days of annual leave do full-time employees get?");
  await check(page, "an answer");
  const dialog = await openCitation(page);
  await expect(dialog.getByRole("img", { name: /cited passage highlighted/ })).toBeVisible(); // the page is drawn, and can be scrolled
  await check(page, "an open citation");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await unfold(page);
  await expect(page.getByRole("list", { name: "Retrieved evidence" })).toBeVisible();
  await unfold(page); // a section draws what is inside it only once it is open
  await expect(page.getByRole("region", { name: "Search 1" })).toBeVisible();
  const exhibits = page.getByRole("navigation", { name: "Workspace" }).getByRole("button", { name: "Exhibits" });
  if (await exhibits.isVisible()) {
    await check(page, "an answer with everything unfolded"); // a phone shows one pane at a time
    await exhibits.click();
    await unfold(page);
  }
  await expect(page.getByRole("list", { name: "Passages that were read but not cited" })).toBeVisible();
  await check(page, "the exhibits with everything unfolded");
});
