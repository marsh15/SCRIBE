---
name: Scribe — Exhibit Record
description: A document workspace that files every answer like a court exhibit. Copier-white pages, a docket-navy rail, near-black ink, and one reserved yellow for citations.
colors:
  background: "#f3f4f1"
  foreground: "#16191f"
  paper: "#fbfbf9"
  muted: "#e9eae5"
  muted-foreground: "#565d67"
  border: "#d6d8d1"
  rule: "#c6c9c0"
  exhibit: "#f2cf3a"
  exhibit-ink: "#16191f"
  exhibit-wash: "#fbf0bd"
  ok: "#2b6a4c"
  warn: "#8a5d0b"
  bad: "#b4432f"
  sheet: "#ffffff"
  sheet-ink: "#2b2f36"
  rail: "#1d2b3a"
  rail-raised: "#263a4e"
  rail-foreground: "#eef1f4"
  rail-muted: "#9eabb9"
  rail-rule: "#2f4256"
typography:
  sans: "Public Sans (next/font, --font-public-sans)"
  mono: "JetBrains Mono 400/500/600, tabular figures (--font-jetbrains-mono)"
  display: "clamp(2.5rem, 4.6vw, 3.9rem) / 1.03, weight 600, tracking -0.035em"
  heading: "clamp(1.75rem, 3.2vw, 2.5rem) / 1.15, weight 600, tracking -0.025em"
  body: "15–17px / 1.75"
  label: "12–13px, weight 500, sentence case"
  stamp: "mono 10–11px uppercase in a 1px frame"
rounded:
  sm: 2px
  md: 4px
  lg: 6px
  xl: 8px
spacing:
  base: 4px
  gutter: "20px mobile, 32px from sm"
  section: "80px mobile, 96px from sm"
components:
  - exhibit-tag
  - stamp
  - passage-mark
  - rail (sources, questions, tools)
  - composer
  - exhibit card
  - evidence dialog
---

# Scribe design system

## Overview

**North Star: "The Exhibit Record."** Scribe answers questions about documents, so it looks like the paperwork of someone who has to defend an answer: a ruled page, a docket rail down the side, and yellow exhibit stickers on the statements that cite a source. It should feel precise, quiet and inspectable. It should never feel like a chat toy or a dashboard.

The workspace reveals Sources, Conversation and Exhibits progressively. All three stay visible on wide screens (1024px and up). Below that, mobile shows one region at a time, switched with bottom tabs (Sources / Ask / Exhibits). Only one layout tree is mounted at a time.

## Colors

Use semantic tokens (`bg-paper`, `text-muted-foreground`, `border-rail-rule`, `text-ok`) and never hard-coded hex in components. Every token has a light and dark value in `app/globals.css`.

- **Ground and ink.** Copier white `background`, `paper` for raised surfaces, and near-black `foreground`. Rules (`border`, `rule`) do the work that shadows do elsewhere.
- **Docket rail.** `rail` navy in both themes, with `rail-raised`, `rail-muted`, `rail-rule`, and `rail-ok` / `rail-bad` for status on navy. Used for the workspace sidebar, the landing hero, the closing band and the auth aside.
- **Sheet.** `sheet`, `sheet-ink` and `sheet-muted` render a source page. It stays paper-white in dark mode, because it is a printed page.
- **Status.** `ok` (verified, ready), `warn` (partial, OCR), `bad` (unsupported, failed, destructive). Status colours carry meaning only and are never decoration.
- **The Reserved Yellow rule.** `exhibit` yellow belongs to citations (`exhibit-tag`), the cited passage (`passage-mark`) and text selection. Nothing else: not CTAs, not progress, not "indexing", not highlights for emphasis.

## Typography

Public Sans for everything readable. JetBrains Mono, with tabular figures, for things that are *filed*: exhibit labels, stamps, page locators, counts and IDs. There is no display serif; legacy `font-serif` resolves to the sans.

Labels are concise and sentence case. Do not use letter-spaced uppercase eyebrows, except inside a stamp. Text never goes below 11px.

## Layout

- Content columns are capped at about 46–60ch for prose.
- Landing sections use ruled lists and definition lists, not card grids.
- The answer column reads as an ordered record: each question is an `h2` heading, and follow-ups are separated by a rule. The thread header shows "Questions", and reveals the chat title only once the first question has scrolled away.
- Pane splitters are 1px rules with a wider invisible hit area and a screen-reader label. "Reset panes" lives in the rail's Tools section, not in a floating button.

## Elevation & Depth

**Flat by default.** Surfaces separate by tone (`background` → `paper` → `sheet`) and by 1px rules. Shadows appear only on dialogs and popovers. No glows, no glass, no gradient fills.

## Shapes

Radii are small and deliberate: 2px for tags and stamps, 4px for controls, 6–8px for panels and dialogs. Never pill-shaped buttons.

## Components

- **Exhibit tag** (`.exhibit-tag`): a yellow mono sticker reading `E1`, never smaller than 11px, with a `::before` hit area that extends past the visible sticker. An active ring shows when its dialog is open (`[data-state=open]`) or in the demo (`[data-active=true]`). Its screen-reader text is `[E1]`, using bracketed sr-only spans. A passage that was read but is not cited gets the same sticker without the yellow (`.exhibit-tag-quiet`).
- **Stamp** (`.stamp`): mono 10–11px uppercase inside a 1px `currentColor` frame. Used for source status (Ready, Indexing 42%, Failed), claim verdicts (✓ Verified, Partial, Unsupported, ○ Uncited) and plan labels. Muted states use dashed or dotted frames. **The Stamp rule:** a stamp states a fact the system recorded. Never use one for marketing.
- **Passage mark** (`.passage-mark`): exhibit yellow with a 2px ink underline on the cited text, inside a `sheet`. In page images the cited region is a translucent yellow box with an ink outline. Opened from a sentence of an answer, only the part that backs that sentence is marked and the rest of the passage stays plain (a faint yellow box in page images); when no part stands out, all of it is marked.
- **Rail**: brand row, then "New question", then Sources, Questions, Tools and the account. Each source row shows its type and a status stamp. A source whose status changed since the user last looked keeps a dashed "Updated" stamp until it is seen. While any source is processing, the rail polls: every 1.5s at first, then every 5s.
- **Destructive actions** are isolated and confirmed in place. The first press arms the action, the second confirms it, and it disarms after 3s or on blur. "Remove all" is a separate two-step control. Both live in `components/confirm-delete.tsx`.
- **Composer**: an auto-growing textarea. Enter sends, Shift+Enter adds a new line. The icon send button has an `aria-label`. Errors appear on a `role=alert` line.
- **Answer text** (`.answer-prose`): bullets, indents, headings and code as in a document. It wraps the rendered Markdown only; the verification line and the evidence inspector below it are interface, not prose.
- **Exhibits pane**: the cards cited in the latest answer, sorted by label. Each card shows the tag, the source name, a page locator (`p.` / `pp.`, or "page unavailable" for a PDF whose page is unknown; formats without pages show none), a clamped quote taken from the evidence API, and the heading path. Passages that were read but not cited are folded away below the cards as a **passage index**, like the index of a book: each file once, and under it its pages (or sections, in a file without pages) with a tag for each passage there, because a search reads whole sections and can put 80 passages in front of the model. Nothing in the index is loaded before a tag is opened. The evidence inspector of an answer lists its passages the same way, with the cited ones in yellow. The header line says what is happening, read from the answer as it streams. Metrics, latency and judge output stay in a closed "Retrieval record" disclosure.
- **Evidence dialog**: a sticky header with the title and Close, a meta row with the tag, an OCR notice in warn colours, and a Retry button on load failure.
- **Empty states** teach the mechanism. Ask offers starting prompts plus an "Add a source" link. Exhibits shows the anatomy of a tag.

Citation anatomy everywhere: reference tag, file name, page or section, excerpt, and an optional retrieval score in expert mode.

## Motion

One motion moment, **file-in**: a 420ms rise plus unblur on `cubic-bezier(0.22, 1, 0.36, 1)` (`--ease-out-quint`), used when content is filed into place. State feedback is limited to colour and transform transitions of 200ms or less, the scan bar while searching, and the streaming caret. Everything respects `prefers-reduced-motion`; the landing demo does not auto-advance under reduced motion. No bounce, glow, ambient pulsing or decorative choreography.

## Accessibility

Core workflows meet WCAG 2.2 AA: touch targets of at least 44px (40px for icon buttons inside the dense rail, with an extended hit area), visible focus that never relies on colour alone, keyboard paths through every flow, and usable layout at 200% zoom. Focus moved programmatically onto `tabindex="-1"` containers shows no outline. Status changes are announced through live regions.

## Do's and Don'ts

- **Do** reserve yellow for exhibits. **Don't** use it for buttons, progress or emphasis.
- **Do** separate with rules and tone. **Don't** add shadows outside dialogs.
- **Do** state missing evidence plainly ("Your sources may not answer this"). **Don't** show "Verified" unless the check returned it.
- **Do** keep status visible until the user has seen it. **Don't** rely on toasts for source state.
- **Do** use mono for filed facts. **Don't** use mono for body copy.
- **Don't** use card grids, gradient text, glassmorphism, or letter-spaced uppercase eyebrows.

_Not canonized:_ the ✓ / ○ glyphs inside claim stamps are kept because tests pin their text, not because glyph icons are a rule. Replace them with real icons when those tests are revised.
