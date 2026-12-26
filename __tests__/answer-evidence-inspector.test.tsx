// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { CitedMarkdown } from "@/components/cited-markdown";
import { collectEvidenceByLabel, type CitationEvidence } from "@/lib/evidence/citations";
import { splitClaims } from "@/lib/evidence/claims";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let root: Root | undefined;
let host: HTMLDivElement;
afterEach(() => { act(() => root?.unmount()); host?.remove(); });

function render(node: React.ReactNode) {
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
  act(() => root!.render(node));
  return host;
}
function expand(details: HTMLDetailsElement) {
  act(() => { details.open = true; details.dispatchEvent(new Event("toggle")); });
}

describe("answer evidence inspector", () => {
  it("expands message-scoped sources and claim statuses without mixing answers", () => {
    const first = new Map([["E1", { itemId: "one", label: "E1", sourceName: "First.pdf", page: 3 }]]);
    const second = new Map([["E1", { itemId: "two", label: "E1", sourceName: "Second.pdf", page: null }]]);
    const el = render(<>
      <CitedMarkdown text="First claim [E1]." evidence={first} verification={{ state: "done", claims: [{ text: "First claim [E1].", status: "PARTIAL", labels: ["E1"] }] }} />
      <CitedMarkdown text="Second claim [E1]." evidence={second} />
    </>);
    const details = el.querySelectorAll("details");
    expect(details).toHaveLength(2);
    expect(details[0].querySelector("summary")?.textContent).toContain("Evidence inspector");
    expand(details[0]);
    expect(details[0].textContent).toContain("First.pdfPage 3[E1]");
    expect(details[0].textContent).toContain("Partly supported · [E1]");
    expect(details[0].textContent).not.toContain("Second.pdf");
    expect(details[0].querySelector('button[aria-label*="First.pdf"]')).not.toBeNull();
    expand(details[1]);
    expect(details[1].textContent).toContain("Second.pdfpage unavailable[E1]");
    expect(details[1].textContent).toContain("Verification is unavailable");
  });

  it("lists the passages of a file by page, and shows which of them the answer cites", () => {
    const at = (label: string, sourceName: string, page: number | null): [string, CitationEvidence] => [label, { itemId: label, label, sourceName, page }];
    const evidence = new Map([at("E1", "Lease.pdf", 1), at("E2", "Lease.pdf", 1), at("E3", "Lease.pdf", 2), at("E4", "notes.md", null)]);
    const el = render(<CitedMarkdown text="The rent is due monthly [E2]." evidence={evidence} />);
    expand(el.querySelector("details")!);
    const list = el.querySelector('ul[aria-label="Retrieved evidence"]')!;
    expect([...list.querySelectorAll("p, li li")].map((line) => line.textContent)).toEqual(["Lease.pdf", "Page 1[E1][E2]", "Page 2[E3]", "notes.md", "[E4]"]);
    expect([...list.querySelectorAll("button:not(.exhibit-tag-quiet)")].map((b) => b.textContent)).toEqual(["[E2]"]);
    // The bullets, indents and heading sizes of the answer's text are not for the inspector.
    expect([...el.querySelectorAll(".answer-prose")].map((prose) => prose.textContent)).toEqual(["The rent is due monthly [E2]."]);
  });

  it.each([
    ["a row with bold text and a line break", "| Plan | Included |\n|---|---|\n| **Basic** | 25 days<br>Phone support [E1] |", "Basic | 25 days Phone support [E1]"],
    ["code", "Set `LEAVE_DAYS` to **25** [E1].", "Set LEAVE_DAYS to 25 [E1]."],
    ["marks that stand in code", "Use `<br>` for `src/**/test/**` and `2 ** 3 ** 4` [E1].", "Use <br> for src/**/test/** and 2 ** 3 ** 4 [E1]."],
    ["bold code", "**Set `LEAVE_DAYS` now**, or **`MAX`** [E1].", "Set LEAVE_DAYS now, or MAX [E1]."],
    ["a sentence whose bold text goes on in the next", "**The fee is 25 EUR [E1]. It is not refundable [E1].**", "The fee is 25 EUR [E1]."],
    ["a power", "The product is 2 ** 3 and 2**3 [E1].", "The product is 2 ** 3 and 2**3 [E1]."],
    ["characters that only look like marks", "Leave above 5 * 3 days is > 10 % of #1 [E1].", "Leave above 5 * 3 days is > 10 % of #1 [E1]."],
  ])("lists a claim as the answer shows it: %s", (_case, text, listed) => {
    const claims = splitClaims(text).map((claim) => ({ text: claim.text, status: "VERIFIED" as const, labels: claim.labels }));
    const el = render(<CitedMarkdown text={text} evidence={new Map()} verification={{ state: "done", claims }} />);
    expand(el.querySelector("details")!);
    expect(el.querySelector("[data-testid=claim-row] p")?.textContent).toBe(listed);
  });

  it("does not call the page of a Markdown file unavailable: it has none", () => {
    const el = render(<CitedMarkdown text="A claim [E1]." evidence={new Map([["E1", { itemId: "one", label: "E1", sourceName: "notes.md", page: null }]])} />);
    expand(el.querySelector("details")!);
    expect(el.textContent).toContain("notes.md");
    expect(el.textContent?.toLowerCase()).not.toContain("page unavailable");
  });

  it("describes unavailable and in-progress data without asserting verification", () => {
    const el = render(<CitedMarkdown text="Answer" evidence={new Map()} verification={{ state: "unavailable" }} />);
    expand(el.querySelector("details")!);
    expect(el.querySelector('[data-testid="answer-evidence-inspector"]')?.textContent).toContain("No evidence is available");
    expect(el.querySelector('[data-testid="answer-evidence-inspector"]')?.textContent).toContain("Verification unavailable");
  });

  it("shows unavailable information for an empty assistant answer and excludes user messages", () => {
    const el = render(<>
      <CitedMarkdown text="Answer" evidence={new Map()} inspectable />
      <CitedMarkdown text="Prompt" evidence={new Map()} streaming inspectable={false} />
    </>);
    expect(el.querySelectorAll("details")).toHaveLength(1);
    expand(el.querySelector("details")!);
    const panel = el.querySelector('[data-testid="answer-evidence-inspector"]');
    expect(panel?.textContent).toContain("No evidence is available for this answer");
    expect(panel?.textContent).toContain("Verification is unavailable for this answer");
  });

  it("updates an open inspector as streaming evidence and verification arrive", () => {
    const el = render(<CitedMarkdown text="Answer" evidence={new Map()} streaming />);
    expand(el.querySelector("details")!);
    expect(el.textContent).toContain("Evidence is not yet available");
    expect(el.textContent).toContain("Waiting for verification");
    const evidence = new Map([["E1", { itemId: "one", label: "E1", sourceName: "Source.pdf", page: 2 }]]);
    act(() => root!.render(<CitedMarkdown text="Answer [E1]." evidence={evidence} streaming verification={{ state: "verifying" }} />));
    expect(el.querySelector('[data-testid="answer-evidence-inspector"]')?.textContent).toContain("Source.pdfPage 2[E1]");
    expect(el.querySelector('[data-testid="answer-evidence-inspector"]')?.textContent).toContain("Verifying citations");
    act(() => root!.render(<CitedMarkdown text="Answer [E1]." evidence={evidence} verification={{ state: "done", claims: [{ text: "Answer [E1].", status: "VERIFIED", labels: ["E1"] }] }} />));
    expect(el.querySelector('[data-testid="answer-evidence-inspector"]')?.textContent).toContain("Verified · [E1]");
    expect(el.querySelector("details")?.open).toBe(true);
  });

  it("renders evidence from persisted tool invocation parts", () => {
    const evidence = collectEvidenceByLabel([{ type: "tool-invocation", result: {
      type: "rag_search_result", chunks: [], timings: {}, evidence: {
        items: [{ id: "saved", label: "E2", sourceName: "Saved.pdf", pageStart: 4 }],
      },
    } }]);
    const el = render(<CitedMarkdown text="Stored answer [E2]." evidence={evidence} />);
    expand(el.querySelector("details")!);
    expect(el.querySelector('[data-testid="answer-evidence-inspector"]')?.textContent).toContain("Saved.pdfPage 4[E2]");
    expect(el.querySelector('details button[aria-label*="Saved.pdf"]')).not.toBeNull();
  });
});
