---
version: 2
slug: "app-chat-page-tsx"
primary_target: "app/chat/page.tsx"
related_targets: ["app/page.tsx"]
---

Scope: the workspace of Scribe (/chat, /chat/[id]) is the primary surface. The landing page and the secondary pages (upload, files, pricing, changelog, sign-in, usage, compare, evaluation) belong to the same world.
Audience: people who answer questions from contracts, policies, research and operations documents. Task: add sources, ask, check the answer.

## Direction contract
THESIS: An answer is a page that somebody has checked. A coloured flag on its edge says which document a sentence comes from, at the height of that sentence.
OWN-WORLD: White sheets with 2 px corners on a grey-blue desk. Print is black, what the person writes is in blue pen, each document has one of eight flag colours, and red is only for what fails. Literata for what is said, Schibsted Grotesk for the interface. No boxes, no lines around groups.
STORY: The person writes a question in pen, reads the answer, sees at the edge which documents it rests on, points at a flag and sees the same colour in the sources and the exhibits, and opens the original page with the deciding words marked.
FIRST VIEWPORT: The sources and questions on the desk at the left, each source with its flag. In the middle the sheet: the question in blue, the answer, flags on the right edge, verdicts in the margin, the line to write on below. At the right the passages that the answer cites.
FORM: The flagged page. DESIGN.md at the root describes the system.
