---
name: Scribe, the flagged page
description: A document workspace that looks like a page somebody has checked. Print is black on white, what you write is in blue pen, and a coloured flag on the edge says which document a sentence comes from.
colors:
  desk: "#d8dfe3"
  desk-ink: "#171b1f"
  desk-quiet: "#47535c"
  paper: "#ffffff"
  print: "#16181a"
  quiet: "#59626a"
  line: "#dde2e5"
  edge: "#84919a"
  pen: "#1b3fb5"
  on-pen: "#ffffff"
  red: "#b8141f"
  press: "rgb(23 40 54 / 0.08)"
  press-more: "rgb(23 40 54 / 0.14)"
  flag-1: "#ffd233"
  flag-2: "#ff9cc2"
  flag-3: "#86dc7c"
  flag-4: "#ffa552"
  flag-5: "#74d3dc"
  flag-6: "#c9a4f5"
  flag-7: "#d3e04a"
  flag-8: "#e2b48c"
  flag-none: "#b3bfc6"
  on-flag: "#16181a"
  desk-dark: "#14181c"
  desk-ink-dark: "#e8ebed"
  desk-quiet-dark: "#9aa6af"
  paper-dark: "#22282e"
  print-dark: "#e9ebec"
  quiet-dark: "#a4aeb6"
  line-dark: "#39424a"
  edge-dark: "#74818b"
  pen-dark: "#a3bbff"
  on-pen-dark: "#14181c"
  red-dark: "#ff8d86"
typography:
  display:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "3.125rem"
    fontWeight: 400
    lineHeight: "3.5rem"
  headline:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.75rem"
    fontWeight: 400
    lineHeight: "2.125rem"
  question:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.4375rem"
    fontWeight: 400
    lineHeight: 1.3
  answer:
    fontFamily: "Literata, Georgia, serif"
    fontSize: "1.0625rem"
    fontWeight: 400
    lineHeight: 1.62
  body:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 400
    lineHeight: "1.5rem"
  interface:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: "1.25rem"
  note:
    fontFamily: "Schibsted Grotesk, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: "1.125rem"
rounded:
  flag: "1.5px"
  sheet: "2px"
  control: "5px"
spacing:
  base: "4px"
  gutter-phone: "18px"
  gutter: "32px"
  flag-out-phone: "20px"
  flag-out: "30px"
  verdict-margin: "164px"
components:
  button-default:
    backgroundColor: "{colors.pen}"
    textColor: "{colors.on-pen}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "44px"
  button-secondary:
    backgroundColor: "{colors.press}"
    rounded: "{rounded.control}"
    padding: "0 16px"
    height: "44px"
  button-link:
    textColor: "{colors.pen}"
    padding: "0 16px"
    height: "44px"
  button-destructive:
    textColor: "{colors.red}"
    padding: "0 16px"
    height: "44px"
  sheet:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.print}"
    rounded: "{rounded.sheet}"
  tag:
    backgroundColor: "{colors.flag-1}"
    textColor: "{colors.on-flag}"
    rounded: "{rounded.flag}"
    padding: "0 4px"
    height: "15px"
  flag:
    backgroundColor: "{colors.flag-1}"
    textColor: "{colors.on-flag}"
    rounded: "{rounded.flag}"
    height: "21px"
    width: "42px"
  field:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.pen}"
    rounded: "{rounded.sheet}"
    padding: "0 12px"
    height: "44px"
---

# Scribe design system

## Overview

**Creative North Star: "The flagged page."** Somebody who has to rely on a document reads it with a pen and a pack of page flags. They write their question in blue, mark the words that decide, and stick a flag at that height, so that anyone can find the place again. Scribe does this for an answer, and its interface is made of nothing else.

There are four things on a page, and each says one thing:

| | says | where |
|---|---|---|
| **Print** | what a document or an answer says | black on white, in Literata |
| **Pen** | what comes from the person, or waits for them | questions, links, the caret, the selection, focus, the main button |
| **Flag** | which document | on the edge of a sheet, on the tag in the text, under the marker, in the list of sources |
| **Red** | what failed | an unsupported sentence, an error, the second step of a deletion |

The person learns the colours without being told, because they never mean anything else. Do not explain them in the interface.

The main reference is Things 3: a calm sheet, one accent for what can be pressed, no lines that are not needed, and details that show only when they are asked for.

## Colors

Use the tokens of `app/globals.css` (`bg-desk`, `text-quiet`, `text-pen`), never a colour in a component.

- **Desk and paper.** The desk is a grey-blue, the sheets on it are white. Text on the desk uses `desk-ink` and `desk-quiet`; on a sheet it uses `print` and `quiet`. `edge` is for the few outlines that carry information (a form field, a tag without a colour), `line` for the rows of a table.
- **Pen.** One blue. If it is blue, the person wrote it or can press it.
- **Flags.** Eight colours, given to a source by `lib/source-colour.ts` from its id, never from its name or its position in a list. Up to eight sources never share one. `data-flag="3"` on an element sets `--f` (the flag) and `--wash` (the marker over text) for everything inside it. `data-flag="0"` is a flag without a colour: the source is still loading, was deleted, or cannot be searched yet.
- **Red.** Only for what failed. A warning that is not a failure is written in words.
- **There is no green.** A sentence that was checked and holds is the normal case. It gets a small tick on its flag and no colour.

**The flag rule.** The colour of a flag is never the only sign. A number or the name of the file always stands with it.

**Dark mode** is a dark desk with dark sheets, a lighter pen and slightly deeper flags. The original page of a document (`.original`) stays white in it, and so does the marker on that page.

## Typography

- **Literata** (`font-serif`) for everything that is said or asked: questions, answers, passages, headlines, the titles of pages.
- **Schibsted Grotesk** (`font-sans`) for the interface around it: buttons, lists, notes, the words in tables.
- **Figures under one another** are print (`.num`): Literata with tabular figures. Do not set `tabular-nums` on Schibsted Grotesk where a full stop or a comma can occur, because it gives them the width of a digit.
- The monospaced font of the system for code, and only there. File sizes, dates and page numbers are ordinary text.

Two families, both through `next/font/google`. The italic of Literata loads only when an answer uses it. Headlines are set in regular weight; a heading inside an answer is semibold. Everything is in sentence case, without letter-spacing. Nothing is smaller than 13 px, except for the numbers on flags and tags.

An answer has a line of about 66 characters at 17 px and 1.62. That is the text that people read for a long time; do not make it smaller to fit more around it.

## Layout

- **The workspace** has three parts: the sources and questions on the desk, the sheets in the middle, the exhibits at the right. Below 1024 px one part is shown at a time, with tabs at the bottom.
- **A sheet** holds one question and its answer. Its right margin belongs to the flags, and from a width of 660 px to the verdicts as well. The width of the column decides that (`@container thread`), not the width of the window. On a narrow sheet the verdict stands in the text after its sentence.
- **The desk separates.** Groups are kept apart by space and by the change from desk to paper. There is no line around a group and no line between a heading and its text.
- **Public pages** have one width (`PAGE` in `components/site-chrome.tsx`). They work like the product: what Scribe says about itself is an answer to a question (`components/landing/own-documents.tsx`), each sentence cites a document of the repository, and that document stands beside it. A sentence that no document backs does not belong there.
- **Pages beside the workspace** (usage, retrieval lab, evaluation, administration) use `SidePage`, `PageTitle` and `TableSheet` from `components/workspace/side-page.tsx`. A table that is too wide scrolls inside its sheet; the page never does.
- Nothing scrolls sideways from 320 px on.

## Elevation & Depth

A sheet lies on the desk: `--sheet-shadow` is one short shadow, as a sheet of paper has it. Nothing lies higher, except for a dialog, which is a second desk over the first. There is no glow, no glass and no gradient. The two gradients in the code are the clear film of a flag and the fade at the end of a passage that goes on.

A place that lies deeper than the desk (`.tray`) is where files are put down.

## Shapes

Paper has corners: 2 px on sheets, 1.5 px on flags and tags. Controls have 5 px, so that a button is not taken for a sheet. No pills and no circles.

## Components

- **Sheet** (`.sheet`, `.sheet-page`): white, 2 px corners, one short shadow. `.sheet-page` adds the margin for the flags.
- **Flag** (`.flag`, `.flag-left`): stands at the height of the words it was written behind, on the right edge of an answer and on the left edge of a passage or an original page. It repeats what the tag says, so it is hidden from screen readers. `useSpacedMargin` moves flags and verdicts apart when they would lie on top of each other.
- **Tag** (`.tag` in `.cite`): the number of the passage in the text, in the colour of its document. It is a button with the name "Citation E3: …", and its hit area is larger than the chip. Word joiners keep it on one line with the last word and the full stop. A passage that was read but is not cited has a tag without colour (`.tag-plain`).
- **Marker** (`.marked`): over the words that decide, not over the whole passage. In the picture of a page it is a rectangle in the same colour.
- **Claim** (`.claim`, `data-status`): a sentence and its verdict. Verified: nothing but the tick on the flag. Partly supported: a dotted line. Unsupported or an invalid citation: a wavy red line and the word in red. Uncited or not verified: quieter text and the word. The words come from `STATUS_META`, and "Verified" is only shown when the check returned it.
- **Pointing at one thing lights it everywhere** (`useLitPassages`, `data-lit`): the tag, its flag, the passage in the exhibits and the source in the list.
- **Source in a list** (`.source-flag`): its flag hangs on the edge. It stands out further when the latest answer cites the source. A source that is ready says nothing; what is under way or failed is written out.
- **Evidence dialog**: the sentence and the stored passage on the left, the original page with the marker at the right. On a phone the page is below, and the passage stays in view when it opens. A long passage opens as a window onto the deciding words, with a button for the rest.
- **Original of a PDF**: the viewer of a desktop browser, with its search and print. A phone has none that works inside a page, so there the pages are drawn (`components/pdf-document.tsx`).
- **Check details** (evidence inspector): a parallel text. The sentence on the left, the words of the document that decide on the right.
- **Table row as evidence** (`components/passage-text.tsx`): the name of the column and its value, one pair in each line, and not the stored string.
- **Buttons**: `default` is the one thing to do on a page, `secondary` everything else that needs a surface, `link` for actions in a line of text, `destructive` for the second step of a deletion. A button says what it does; it has no arrow and no icon in front of the words.
- **Deleting** takes two presses in the same place (`components/confirm-delete.tsx`). The first arms, the second deletes, and after three seconds or on blur it is disarmed.
- **Field** (`.field`): what is typed into it is in pen.
- **Empty states** name the next step and offer it. **Errors** say what happened, what was not affected, and what to do. **Waiting for an answer** says what is being done at the place where the first word will stand. **Loading** keeps the place and says so in words; there are no grey placeholder bars that shimmer.
- **Mark** (`components/scribe-mark.tsx`, `app/favicon.ico`): a page with two flags. The sign-in form lies on the same page.

## Motion

Only as the answer to an action, 200 ms at most, with `--ease-out-quint`. A sheet that was just asked for is laid down. While an answer is written, its flags come out from under the sheet, and a caret stands where the next word will be. Nothing moves on scroll and nothing moves by itself. With `prefers-reduced-motion` nothing moves at all.

## Accessibility

WCAG 2.2 AA in both themes. Targets are 44 px; in dense lists the row is 40 px and the hit area larger. Focus is a 2 px ring in pen. Every state that has a colour has a word as well, and in forced colours sheets and tags get an outline. The layout holds at 200 % zoom. Changes are announced through live regions.

## Do's and Don'ts

- **Do** ask which of the four things something is (print, pen, flag, red) before giving it a colour.
- **Do** let a verdict be quieter than the sentence it stands beside.
- **Do** say plainly when a sentence has no source and when the sources are silent.
- **Don't** use a flag colour for a button, a chart, a badge or decoration. The one exception is the mark.
- **Don't** put a box or a line around things that space keeps apart.
- **Don't** set capitals, letter-spaced labels, monospaced facts, or facts joined with dots.
- **Don't** imitate paper: no texture, no torn edge, no tape, no handwriting. The page is an idea about order, not a costume.
- **Don't** promise in the interface what the product does not do. Not every sentence has a source, and then Scribe says so.
