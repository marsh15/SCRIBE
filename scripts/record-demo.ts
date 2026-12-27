/**
 * Records the walkthrough in the README (docs/demo/demo.mp4, demo.gif and demo-poster.jpg) from the running app.
 *
 *   PORT=3100 npm run local -- --prod      in one terminal
 *   PORT=3100 npx tsx scripts/record-demo.ts [output folder]
 *
 * The app, the search, the citations and the page of the PDF are real. The models are the stand-ins of the local stack, and the answer is written
 * below, with one sentence that the policy contradicts, so that the check has something to find. Whoever shows the recording has to say so.
 * Needs ffmpeg. Deletes what is in the local stack, like the browser tests do.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium, type Locator, type Page } from "@playwright/test";
import { addSources, citations, corpus, expect, main, openCitation, providers, resetProviders, signIn, source, startEmpty } from "../e2e/support";

const QUESTION = "How many days of annual leave do full-time employees get, and what happens to unused days?";
const ANSWER = `## Answer
Full-time employees are entitled to 27 working days of annual leave per calendar year [E3]. The previous policy entitled full-time employees to 24 working days of annual leave per calendar year [E11].

Up to 8 unused days may be carried over and must be taken by 30 June of the following year [E3]. Days not taken by that date are paid out at 100% of base pay [E3].`;

const SIZE = { width: 1280, height: 800 };
const out = path.resolve(process.argv[2] ?? "docs/demo");
const base = `http://localhost:${process.env.PORT ?? 3200}`;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A recording of the page has no mouse pointer in it, so the page draws one. */
function drawPointer() {
  const pointer = document.createElement("div");
  pointer.setAttribute("aria-hidden", "true");
  pointer.style.cssText = "position:fixed;left:0;top:0;width:22px;height:22px;z-index:2147483647;pointer-events:none;transform:translate(-40px,-40px)";
  pointer.innerHTML = '<svg viewBox="0 0 22 22" width="22" height="22"><path d="M3 2v15l4-3.6 2.6 6 2.7-1.2-2.6-5.8H15z" fill="#111" stroke="#fff" stroke-width="1.4" stroke-linejoin="round"/></svg>';
  addEventListener("mousemove", (event) => (pointer.style.transform = `translate(${event.clientX - 3}px,${event.clientY - 2}px)`), true);
  const add = () => document.documentElement.append(pointer);
  if (document.documentElement) add();
  else addEventListener("DOMContentLoaded", add);
}

let at = { x: SIZE.width * 0.62, y: SIZE.height * 0.7 };
/** Moves the pointer to the middle of something, as fast as a hand does it. */
async function pointAt(page: Page, target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const box = (await target.boundingBox())!;
  const to = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const steps = 32;
  for (let step = 1; step <= steps; step++) {
    const eased = 0.5 - Math.cos((step / steps) * Math.PI) / 2;
    await page.mouse.move(at.x + (to.x - at.x) * eased, at.y + (to.y - at.y) * eased);
    await pause(14);
  }
  at = to;
  await pause(260);
}

async function record() {
  execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
  const folder = mkdtempSync(path.join(tmpdir(), "scribe-demo-"));
  const browser = await chromium.launch();
  try {
    await startEmpty();
    const context = await browser.newContext({ baseURL: base, viewport: SIZE, deviceScaleFactor: 1.5, colorScheme: "light" });
    await context.addInitScript(drawPointer);
    await signIn(context, "Asha Rao");
    const page = await context.newPage();
    await addSources(page, corpus("expense-policy.pdf"), corpus("hr-leave-policy-2024.pdf"));

    // Every frame that Chromium paints, with the time at which it did.
    const frames: { file: string; time: number }[] = [];
    const devtools = await context.newCDPSession(page);
    devtools.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
      const file = path.join(folder, `${String(frames.length).padStart(5, "0")}.jpg`);
      writeFileSync(file, Buffer.from(data, "base64"));
      frames.push({ file, time: metadata.timestamp! });
      void devtools.send("Page.screencastFrameAck", { sessionId });
    });
    await page.mouse.move(at.x, at.y);
    await devtools.send("Page.startScreencast", { format: "jpeg", quality: 96, everyNthFrame: 1 });
    const now = () => frames[frames.length - 1].time - frames[0].time;

    // 1. A document is added.
    await pause(900);
    await page.getByLabel("Files to add").setInputFiles(corpus("hr-leave-policy-2026.pdf"));
    await expect(source(page, "hr-leave-policy-2026.pdf").getByText("Ready", { exact: true })).toBeVisible({ timeout: 45_000 });
    await pause(1100);

    // 2. A question is asked, and the answer arrives.
    await page.goto("/chat");
    const box = main(page).getByRole("textbox");
    await pointAt(page, box);
    await box.click();
    await box.pressSequentially(QUESTION, { delay: 26 });
    await providers.script({ answers: [ANSWER], token_delay_ms: 45 });
    await pause(350);
    await page.keyboard.press("Enter");
    await expect(main(page).getByTestId("verification-status")).toHaveText(/Verification complete/, { timeout: 45_000 });
    await expect(citations(page)).toHaveCount(4);
    await pause(600);
    const answered = now();
    await pause(2000);

    // 3. The number behind the first sentence opens the page that it rests on.
    await pointAt(page, citations(page).first());
    const dialog = await openCitation(page);
    await expect(dialog.getByRole("heading")).toHaveText("hr-leave-policy-2026.pdf, Page 2");
    await expect(dialog.getByRole("img", { name: /cited passage highlighted/ })).toBeVisible();
    await pause(1500);
    const poster = now();
    await pause(2200);
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await pause(700);

    // 4. The last sentence cites the same page, which says something else.
    await expect(main(page).getByText(/Unsupported/).first()).toBeVisible();
    await pointAt(page, citations(page).last());
    const wrong = await openCitation(page, 3);
    await expect(wrong.getByRole("heading")).toHaveText("hr-leave-policy-2026.pdf, Page 2");
    await expect(wrong.getByRole("img", { name: /cited passage highlighted/ })).toBeVisible();
    await pause(3400);
    await page.keyboard.press("Escape");
    await expect(wrong).toBeHidden();
    await pause(1600);
    await devtools.send("Page.stopScreencast");
    await resetProviders();

    const list = frames.map(({ file, time }, index) => `file '${file}'\nduration ${((frames[index + 1]?.time ?? time + 1.2) - time).toFixed(4)}`);
    writeFileSync(path.join(folder, "frames.txt"), [...list, `file '${frames[frames.length - 1].file}'`].join("\n"));
    mkdirSync(out, { recursive: true });
    const ffmpeg = (...args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: "inherit" });
    const film = path.join(out, "demo.mp4");
    ffmpeg("-f", "concat", "-safe", "0", "-i", path.join(folder, "frames.txt"), "-vf", "fps=30,scale=1600:-2:flags=lanczos,format=yuv420p",
      "-c:v", "libx264", "-preset", "slow", "-crf", "20", "-movflags", "+faststart", film);
    // A GIF has 256 colours for everything. A part of them is chosen from the answer alone; otherwise the red of a wrong sentence, which covers
    // few points, comes out brown.
    const palette = (name: string) => path.join(folder, `${name}.png`);
    const small = "scale=1000:-1:flags=lanczos";
    ffmpeg("-ss", answered.toFixed(2), "-t", "1", "-i", film, "-vf", `fps=1,${small},crop=iw*0.58:ih*0.58:iw*0.2:ih*0.03,palettegen=max_colors=96`, palette("answer"));
    ffmpeg("-ss", answered.toFixed(2), "-i", film, "-vf", `fps=1,${small},palettegen=max_colors=160`, palette("rest"));
    ffmpeg("-i", palette("answer"), "-i", palette("rest"), "-filter_complex", "vstack,palettegen", palette("all"));
    ffmpeg("-i", film, "-i", palette("all"), "-filter_complex", `fps=10,${small}[film];[film][1:v]paletteuse=dither=none:diff_mode=rectangle`, path.join(out, "demo.gif"));
    ffmpeg("-ss", poster.toFixed(2), "-i", film, "-frames:v", "1", "-q:v", "3", path.join(out, "demo-poster.jpg"));
    console.log(`${frames.length} frames, ${(now() + 1.2).toFixed(1)} s, written to ${out}`);
  } finally {
    await browser.close();
    rmSync(folder, { recursive: true, force: true });
  }
}

record().catch((error) => {
  console.error(error);
  process.exit(1);
});
