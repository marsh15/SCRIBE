import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, it } from "vitest";
import { markClaims, rehypeClaims, takeMarks } from "@/lib/claim-spans";
import { splitClaims } from "@/lib/evidence/claims";

const STATUS = ["VERIFIED", "UNSUPPORTED", "UNCITED", "PARTIAL"];

/** The answer as HTML, and the sentences that got a span in it: [number, verdict, text]. */
function render(text: string) {
  const { markdown, spans } = takeMarks(markClaims(text, splitClaims(text)).text);
  const html = renderToStaticMarkup(
    <ReactMarkdown rehypePlugins={[[rehypeClaims, { markdown, spans, statusOf: (index: number) => STATUS[index] }]]}>{markdown}</ReactMarkdown>,
  );
  const claims = [...html.matchAll(/<span class="claim" data-claim="(\d+)" data-status="(\w+)">(.*?)<\/span>/g)].map(([, n, status, inside]) => [Number(n), status, inside]);
  return { markdown, html, claims, spans };
}

it("puts each sentence in a span of its own with its verdict, and changes nothing in the text", () => {
  const text = "Leave is 27 days. Unused days are paid out.\n\n- Ask your manager first.";
  const { markdown, html, claims } = render(text);
  expect(markdown).toBe(text);
  expect(claims).toEqual([
    [0, "VERIFIED", "Leave is 27 days."],
    [1, "UNSUPPORTED", "Unused days are paid out."],
    [2, "UNCITED", "Ask your manager first."],
  ]);
  expect(html.replace(/<\/?span[^>]*>/g, "")).toBe(renderToStaticMarkup(<ReactMarkdown>{text}</ReactMarkdown>));
});

it("keeps bold and code inside the sentence that they belong to", () => {
  const { claims } = render("You get **27 days** of `annual` leave. That is all.");
  expect(claims).toEqual([
    [0, "VERIFIED", "You get <strong>27 days</strong> of <code>annual</code> leave."],
    [1, "UNSUPPORTED", "That is all."],
  ]);
});

it("splits a sentence that ends inside bold text, and does not lose a character", () => {
  const { html, claims } = render("**This is the first one. The second** one goes on.");
  expect(html.replace(/<[^>]+>/g, "")).toBe("This is the first one. The second one goes on.");
  expect(claims.filter(([n]) => n === 1).map(([, , inside]) => inside)).toEqual(["The second", " one goes on."]);
});
