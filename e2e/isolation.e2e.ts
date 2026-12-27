import { addSources, ask, expect, main, signIn, startEmpty, test, textFile } from "./support";

const SECRET = "The launch code of project Bluebird is 4711-ALPHA.";
test.use({ expectedErrors: [/status of 40[14]/] }); // the refusals below are the point

test("nobody finds, opens or guesses the documents and conversations of somebody else", async ({ page, browser }) => {
  await startEmpty();
  await signIn(page.context(), "Asha Rao");
  await addSources(page, textFile("bluebird.txt", `Project notes\n\n${SECRET}\n`));
  await ask(page, "What is the launch code of project Bluebird?");
  await expect(main(page)).toContainText("4711-ALPHA");
  const conversation = new URL(page.url()).pathname;
  const opened = page.waitForRequest((request) => request.url().includes("/api/evidence"));
  await main(page).getByRole("button", { name: /^Citation E1/ }).first().click();
  const evidence = new URL((await opened).url()).pathname;
  await page.goto("/upload");
  const document = (await page.getByRole("link", { name: "bluebird.txt" }).last().getAttribute("href"))!;
  const file = `/api/files/${document.split("/").pop()}/view`;

  const ben = await browser.newContext();
  await signIn(ben, "Ben Okoye");
  const visitor = await ben.newPage();
  for (const address of [conversation, document, "/files/999999999"]) {
    await visitor.goto(address); // what belongs to somebody else looks like what does not exist
    await expect(visitor).toHaveTitle("Page not found | Scribe");
    await expect(visitor.getByRole("heading", { name: "There is nothing here" })).toBeVisible();
    expect(await visitor.content(), address).not.toMatch(/4711|Bluebird/i);
  }
  for (const address of [evidence, file]) {
    const response = await ben.request.get(address);
    expect(response.status(), address).toBe(404);
    expect(await response.text()).not.toContain("4711");
  }
  await visitor.goto("/upload");
  await expect(visitor.getByText("No sources yet").first()).toBeVisible();
  await expect(visitor.locator("body")).not.toContainText(/bluebird/i);
  await visitor.goto("/chat");
  await main(visitor).getByRole("textbox").fill("What is the launch code of project Bluebird?");
  await visitor.keyboard.press("Enter");
  await visitor.waitForURL(/\/chat\/[^/]+$/);
  await expect(main(visitor)).toContainText(/do(es)? not contain|could ?n.t find|not enough information|no sources/i);
  await expect(visitor.locator("body")).not.toContainText("4711");

  // and without an account nothing answers at all
  const stranger = await browser.newContext();
  for (const address of [evidence, file]) expect((await stranger.request.get(address, { maxRedirects: 0 })).status(), address).toBeGreaterThanOrEqual(300);
  await ben.close();
  await stranger.close();
});
