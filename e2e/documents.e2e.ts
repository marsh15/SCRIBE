import { addSources, ask, citations, corpus, expect, main, openCitation, providers, sample, signIn, source, startEmpty, test, textFile } from "./support";

// Every file here lost or mixed up text once. The question can only be answered from the part that was lost, and the citation
// has to open at that part of the original.
test.beforeEach(async ({ context }) => {
  await startEmpty();
  await signIn(context, "Asha Rao");
});

test("Word: clause numbers and footnotes, which Word does not store as text", async ({ page }) => {
  await addSources(page, sample("contract.docx"));
  await ask(page, "What is the notice to terminate this agreement?");
  await expect(main(page)).toContainText("2.1 Either party may terminate this agreement with a notice of ninety days");
  await ask(page, "Which damage does the limit not apply to?");
  await expect(main(page)).toContainText("The limit does not apply to damage caused on purpose");
});

test("PDF: a page in two columns, and text beside a table", async ({ page }) => {
  await addSources(page, sample("two-column-study.pdf"), sample("invoice.pdf"));
  await ask(page, "How often must forklift operators complete refresher certification?");
  await expect(main(page)).toContainText("Forklift operators must complete refresher certification every eighteen months");
  const dialog = await openCitation(page);
  await expect(dialog.getByRole("img", { name: /page 1, cited passage highlighted/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await ask(page, "What is the IBAN of the bank?");
  await expect(main(page)).toContainText("DE89 3704 0044 0532 0130 00");
});

test("PDF: a passage over a page break opens on the page of the cited sentence, and the other page is one click away", async ({ page }) => {
  await addSources(page, sample("lease.pdf"));
  await ask(page, "With what notice may the owner end the lease?");
  await expect(main(page)).toContainText("The owner may end the lease with a notice of twelve months");
  await expect(citations(page).first()).toHaveAccessibleName(/lease\.pdf, pages 1 to 2$/);
  const dialog = await openCitation(page);
  const pages = dialog.getByRole("group", { name: "Pages of the passage" });
  await expect(pages.getByRole("button", { name: "Page 2" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("img", { name: "lease.pdf, page 2, cited passage highlighted" })).toBeVisible();
  await pages.getByRole("button", { name: "Page 1" }).click();
  await expect(dialog.getByRole("img", { name: "lease.pdf, page 1, cited passage highlighted" })).toBeVisible();
});

test("PDF: a scanned page is read by text recognition and says so", async ({ page }) => {
  await providers.script({ ocr_pages: ["Facility safety notice\n\nThe assembly point is the car park behind gate four."] });
  await addSources(page, corpus("facility-safety-notice-scanned.pdf"));
  await ask(page, "Where is the assembly point?");
  await expect(main(page)).toContainText("car park behind gate four");
  await expect(await openCitation(page)).toContainText("OCR text — verify against original");
});

test("CSV: without a header row the citation opens on the row that was cited", async ({ page }) => {
  await addSources(page, corpus("office-locations.csv"));
  await ask(page, "Who manages the location in Lyon?");
  await expect(main(page)).toContainText("Sophie Marchand");
  const original = (await openCitation(page)).locator("pre");
  await expect(original.locator("mark")).toHaveText(/^D-LYS,Lyon,FR.*loading doors$/); // that row, not its neighbours in the passage
  await expect(original).toContainText("HQ,Rotterdam");
});

test("CSV: a file over the limit says how many rows cannot be searched", async ({ page }) => {
  const rows = Array.from({ length: 5_003 }, (_, i) => `${i + 1},Customer ${i + 1},open`);
  await addSources(page, textFile("orders.csv", ["id,customer,status", ...rows].join("\n"), "text/csv"));
  const note = "Only the first 5,000 rows can be searched. 3 rows were left out.";
  await expect(source(page, "orders.csv")).toContainText(note);
  await source(page, "orders.csv").getByRole("link", { name: "orders.csv" }).click();
  await expect(main(page)).toContainText(note);
});

test("text: a file saved on Windows keeps its euro sign and quotes, in the answer and in the original", async ({ page }) => {
  const windows1252 = Buffer.from("Travel policy\r\n\r\nTaxis are paid back up to \x8040 a day \x96 the \x93daily cap\x94.\r\n", "latin1");
  await addSources(page, textFile("travel.txt", windows1252));
  await ask(page, "Up to what amount are taxis paid back?");
  await expect(main(page)).toContainText("up to €40 a day – the “daily cap”");
  await expect((await openCitation(page)).locator("pre mark")).toContainText("up to €40 a day – the “daily cap”");
});
