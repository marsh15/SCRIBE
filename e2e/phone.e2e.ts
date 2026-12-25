import { addSources, ask, corpus, expect, main, openCitation, signIn, startEmpty, test } from "./support";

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
