import { addSources, ask, corpus, expect, main, openCitation, providers, signIn, startEmpty, test } from "./support";

test("on a phone: add a document, ask, read the citation and the exhibits", async ({ page, context }) => {
  await startEmpty();
  await signIn(context, "Asha Rao");
  await addSources(page, corpus("hr-leave-policy-2026.pdf"));
  await ask(page, "How many working days of annual leave do full-time employees get?");
  await expect(main(page)).toContainText("27 working days");

  const dialog = await openCitation(page);
  const box = (await dialog.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize()!.width);
  await dialog.getByRole("button", { name: "Close" }).click();

  // One pane at a time, switched with the bar at the bottom.
  const panes = page.getByRole("navigation", { name: "Workspace" });
  await panes.getByRole("button", { name: "Exhibits" }).click();
  await expect(page.getByText("1 cited in the latest answer")).toBeVisible();
  await panes.getByRole("button", { name: "Sources" }).click();
  await expect(page.getByRole("link", { name: "hr-leave-policy-2026.pdf" }).filter({ visible: true })).toBeVisible();
});

test("on a phone: a long answer with a wide table arrives complete, and only the table scrolls sideways", async ({ page, context }) => {
  await startEmpty();
  await signIn(context, "Asha Rao");
  await addSources(page, corpus("hr-leave-policy-2026.pdf"));
  const rows = Array.from({ length: 12 }, (_, i) => `| Arrangement-number-${i + 1} | Reimbursement-of-${i + 1}-days [E1] | Responsibilities | Approval-by-management |`);
  const table = ["| Arrangement | Reimbursement | Responsibilities | Approval |", "|---|---|---|---|", ...rows].join("\n");
  await providers.script({ answers: [`The arrangements in short:\n\n${table}\n\nThat is all of them [E1].`] }); // sent word by word, all at once
  await ask(page, "How many working days of annual leave do full-time employees get?");
  await expect(main(page).getByRole("row")).toHaveCount(13);
  await expect(main(page)).toContainText("That is all of them");
  const [box, wide] = await main(page).getByRole("group", { name: "Table" }).evaluate((el) => [el.clientWidth, el.scrollWidth]);
  expect(wide).toBeGreaterThan(box);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize()!.width);
});
