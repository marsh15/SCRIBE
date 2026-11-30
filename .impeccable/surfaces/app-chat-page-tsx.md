---
version: 1
slug: "app-chat-page-tsx"
primary_target: "app/chat/page.tsx"
related_targets: ["app/page.tsx"]
---

Scope: Scribe workspace (/chat, /chat/[id]) as the primary Operate surface; landing (/) Persuade, and secondary screens (upload, files, pricing, changelog, sign-in) inherit the same world.
Audience: people answering questions from contracts, policies, research and ops documents. Task: add sources, ask, inspect evidence.

## Direction contract
THESIS: Every answer is filed like an exhibit; each claim carries a stamped locator to the page it came from. Refuses the category default of a grey chat with blue numbered chips and a diagnostics dashboard beside it.
OWN-WORLD: Copier-white ground (#F3F4F1), docket-ink navy rail (#1D2B3A), near-black ink, exhibit-sticker yellow reserved for citations and the active passage only; Public Sans for everything, JetBrains Mono tabular figures for locators and status stamps; square-ish 3-4px corners, 1px rules, no shadows except dialogs.
STORY: The visitor sees sources and their state, asks, reads an answer whose claims carry E-tags, opens any tag at its passage, and sees plainly which statements are verified, partial, or uncited.
FIRST VIEWPORT: Left 272px navy rail (brand, New question, Sources with status stamps and page counts, Recent questions); centre 680px answer column with question as heading, answer with yellow E-tags, verification line, composer pinned bottom; right 360px "Exhibits" pane listing this answer's citations (tag, source, locator, quote) with "Retrieval record" collapsed at its foot.
FORM: Exhibit Record, candidate 3 of 7 (litigation production sets: Bates stamps, exhibit stickers). seed:6b88251e2dba8c45. Raises: changed source state holds a marker until seen (gate board); yellow reserved for citations (orienteering); destructive actions isolated and confirm-gated (console).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
