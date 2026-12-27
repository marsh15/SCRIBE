import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import { expect, it } from "vitest";
import { markClaims, rehypeClaims, rehypeKeepTags, takeMarks, withoutMarks } from "@/lib/claim-spans";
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

it("keeps a citation on one line with the word before it and the full stop behind it, without a change to the text", () => {
  const text = "Leave is **27 days** [E1](#cite-E1) [E2](#cite-E2). See [the policy](https://example.com).";
  const isTag = (href: unknown) => String(href).startsWith("#cite-");
  const html = renderToStaticMarkup(<ReactMarkdown rehypePlugins={[[rehypeKeepTags, { isTag }]]}>{text}</ReactMarkdown>);
  expect(html).toContain('</strong><span class="keep"> <a href="#cite-E1">E1</a></span><span class="keep"> <a href="#cite-E2">E2</a>.</span>');
  expect(html).toContain('See <a href="https://example.com">');
  expect(html.replace(/<\/?span[^>]*>/g, "")).toBe(renderToStaticMarkup(<ReactMarkdown>{text}</ReactMarkdown>));
});

it("loses nothing of an answer that holds the marks themselves", () => {
  const text = "Leave \uFDD0is 27 days\uFDD1 a year.\uFDD1 Unused days\uFDD1 are paid out.";
  const { html, claims } = render(withoutMarks(text));
  expect(html.replace(/<[^>]+>/g, "")).toBe("Leave is 27 days a year. Unused days are paid out.");
  expect(claims.map(([, , inside]) => inside)).toEqual(["Leave is 27 days a year.", "Unused days are paid out."]);
});

it.each([
  ["an indented line of a list, with the same words before it", "- The documents do not cover sick pay.\n  The documents say that leave is 27 days.", ["The documents say that leave is 27 days."]],
  ["a list item whose text goes on in the next line", "1. **Leave**\n   Employees get 27 days of leave.", ["Employees get 27 days of leave."]],
  ["a quoted paragraph over two lines", "> Leave is 27 days a year.\n> Leave is paid in full.", ["Leave is 27 days a year.", "Leave is paid in full."]],
  ["escaped characters", "Rate \\*A\\* is 5 percent. Rate \\*A\\* is not 7 percent.", ["Rate *A* is 5 percent.", "Rate *A* is not 7 percent."]],
  ["written entities", "Rules &amp; pay &ndash; see A&#38;B. Rules &amp; pay &#x1F600; are separate.", ["Rules &amp; pay – see A&amp;B.", "Rules &amp; pay 😀 are separate."]],
  ["an entity that nobody knows", "The code &leave; is \\_old\\_. The code &leave; is gone.", ["The code &amp;leave; is _old_.", "The code &amp;leave; is gone."]],
])("marks exactly the sentence that was judged: %s", (_, text, sentences) => {
  const { html, claims } = render(text);
  expect(claims.map(([, , inside]) => inside)).toEqual(sentences);
  expect(splitClaims(text)).toHaveLength(sentences.length);
  expect(html.replace(/<\/?span[^>]*>/g, "")).toBe(renderToStaticMarkup(<ReactMarkdown>{text}</ReactMarkdown>));
});
