// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { CitedMarkdown } from "@/components/cited-markdown";
import type { VerificationData } from "@/lib/evidence/verification";
import { SIGNED_OUT } from "@/lib/signed-out";

// An answer re-renders on every streamed token and again when its verdicts arrive. None of that may take the citation the
// reader has open, or their keyboard focus, away from them.

const pdf = vi.hoisted(() => ({ rendered: [] as number[] }));
vi.mock("pdfjs-dist", () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({
    promise: Promise.resolve({
      numPages: 9,
      destroy: async () => {},
      getPage: async (page: number) => ({
        getViewport: ({ scale }: { scale: number }) => ({ width: 600 * scale, height: 800 * scale }),
        render: () => ({ promise: Promise.resolve(void pdf.rendered.push(page)) }),
        getTextContent: async () => ({ items: [] }),
      }),
    }),
  }),
}));

// Opening the dialog alone takes jsdom over a second, more on a busy machine.
vi.setConfig({ testTimeout: 30_000 });

const EVIDENCE = new Map(
  ["E1", "E2"].map((label) => [label, { itemId: `item-${label}`, label, sourceName: "Policy.docx", page: null }]),
);
const TEXT = "Staff get 17 days [E1]. Contractors get none [E2].";
const DONE: VerificationData = {
  state: "done",
  claims: [
    { text: "Staff get 17 days [E1].", status: "VERIFIED", labels: ["E1"] },
    { text: "Contractors get none [E2].", status: "VERIFIED", labels: ["E2"] },
  ],
};

let root: Root;
let host: HTMLDivElement;
const flush = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
const dialog = () => document.querySelector('[role="dialog"]');
const tag = (label: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("p button")].find((button) => button.textContent === `[${label}]`)!;
const render = (props: { text?: string; streaming?: boolean; verification?: VerificationData }) =>
  act(async () => root.render(<CitedMarkdown text={TEXT} evidence={EVIDENCE} {...props} />));

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true, ResizeObserver: class { observe() {} unobserve() {} disconnect() {} } });
  vi.stubGlobal("fetch", vi.fn(async (url: string) => Response.json({
    sourceDeleted: false, itemId: url.split("/").pop(), label: "E2", sourceId: 7, sourceName: "Policy.docx", sourceVersionId: "v1",
    versionNumber: 1, mimeType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    quote: "Contractors get none.", headingPath: [], page: null, ocr: false, ocrNotice: null, spans: [],
  })));
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("keeps an open citation open through new tokens and the arrival of the verdicts, then returns focus to its tag", async () => {
  await render({ streaming: true, text: TEXT });
  await act(async () => tag("E2").click());
  await flush();
  expect(dialog()?.textContent).toContain("Contractors get none.");

  await render({ streaming: true, text: `${TEXT} Interns` });
  await render({ verification: { state: "verifying" } });
  await render({ verification: DONE }); // adds a badge after each claim, so every later link moves
  expect(dialog()?.textContent).toContain("Contractors get none.");
  expect(fetch).toHaveBeenCalledTimes(1); // still the same open dialog, not a reopened one

  await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
  await flush();
  expect(dialog()).toBeNull();
  expect(document.activeElement).toBe(tag("E2"));
});

it("says that the session has ended, and not that the citation does not exist", async () => {
  vi.mocked(fetch).mockImplementationOnce(async () => Response.json({ error: SIGNED_OUT }, { status: 401 }));
  await render({});
  await act(async () => tag("E2").click());
  await flush();
  expect(dialog()?.querySelector('[role="alert"]')?.textContent).toBe(SIGNED_OUT);
});

it("keeps keyboard focus on a tag when the answer renders again", async () => {
  await render({});
  tag("E1").focus();
  await render({});
  expect(document.activeElement).toBe(tag("E1"));
});

it("marks the part of the passage that backs the sentence of the tag, before and after the verdicts arrive", async () => {
  const quote = "Travel policy\n\nStaff may book trains in standard class.\n\nTaxis are paid back up to forty euros a day.\n\nMeals need a receipt.";
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    sourceDeleted: false, itemId: "item-E1", label: "E1", sourceId: 7, sourceName: "Policy.docx", sourceVersionId: "v1", versionNumber: 1,
    mimeType: null, quote, headingPath: [], page: null, ocr: false, ocrNotice: null, spans: [],
  }));
  const text = "Trains are booked in standard class [E1]. For taxis, up to forty euros a day are paid back [E1].";
  const claims = text.split(/(?<=\.) /).map((claim) => ({ text: claim, status: "VERIFIED" as const, labels: ["E1"] }));
  const marks = () => [...dialog()!.querySelectorAll("mark")].map((mark) => mark.textContent);
  for (const verification of [undefined, { state: "done" as const, claims }]) {
    await render({ text, verification });
    const tags = [...host.querySelectorAll<HTMLButtonElement>("p button")];
    for (const [i, part] of ["Staff may book trains in standard class.", "Taxis are paid back up to forty euros a day."].entries()) {
      await act(async () => tags[i].click());
      await flush();
      expect(marks()).toEqual([part]);
      expect(dialog()!.querySelector("blockquote")!.textContent).toBe(quote); // the passage is still shown as a whole
      expect(dialog()!.textContent).toContain("The citation covers the whole passage.");
      await act(async () => void document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));
      await flush();
    }
  }
});

it("opens a passage that runs over a page break on the page of the sentence, and shows the other page on request", async () => {
  const blocks = [["Invoices are issued on the first working day.", 7], ["Late payment costs nine percent interest a year.", 8]] as const;
  vi.mocked(fetch).mockImplementation(async () => Response.json({
    sourceDeleted: false, itemId: "item-E1", label: "E1", sourceId: 7, sourceName: "Terms.pdf", sourceVersionId: "v1", versionNumber: 1,
    mimeType: "application/pdf", quote: blocks.map(([text]) => text).join("\n\n"), headingPath: [], page: 7, ocr: false, ocrNotice: null,
    spans: blocks.map(([text, page], blockIndex) => ({
      blockIndex, page, bbox: [60, 100, 300, 120], ocr: false, rowNumber: null, charStart: 0, charEnd: text.length, lineStart: null, lineEnd: null,
    })),
  }));
  HTMLElement.prototype.scrollIntoView = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn() as never;
  vi.stubGlobal("matchMedia", () => ({ matches: false }));
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(600); // jsdom has no layout
  const shown = () => dialog()!.querySelector('[role="img"]')!.getAttribute("aria-label");
  const pages = () => [...dialog()!.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
  await render({ text: "Interest of nine percent a year is due on late payment [E1]." });
  await act(async () => host.querySelector<HTMLButtonElement>("p button")!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(shown()).toMatch(/highlighted$/);
  });

  expect(dialog()!.querySelector("h2")!.textContent).toBe("Terms.pdf, Pages 7 to 8");
  expect(shown()).toBe("Terms.pdf, page 8, cited passage highlighted");
  expect(pages()).toEqual([["Page 7", "false"], ["Page 8", "true"]]);

  await act(async () => dialog()!.querySelector<HTMLButtonElement>('button[aria-pressed="false"]')!.click());
  await vi.waitFor(async () => {
    await flush();
    expect(shown()).toBe("Terms.pdf, page 7, cited passage highlighted");
  });
  expect(pages()).toEqual([["Page 7", "true"], ["Page 8", "false"]]);
  expect(pdf.rendered).toEqual([8, 7]);
});
