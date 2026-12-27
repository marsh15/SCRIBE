# Run the whole product on your own machine

```bash
npm ci && (cd intelligence && uv sync)
docker compose up -d db
npm run local            # http://localhost:3100, sign in as Asha Rao or Ben Okoye with one click
```

No account, no API key and no other setup. You can add documents, ask questions, open citations, upload new versions and delete sources, as two different people, and see what a second person cannot see. `npm run local -- --prod` runs the production build instead of the development server, and `npm run local -- --reset` starts with an empty database. A second copy can run beside the first from its own folder (a second clone or a git worktree, because Next.js allows one server per build folder), with its own port and database: `PORT=3200 LOCAL_STACK_DATABASE_URL=postgresql://scribe:scribe@localhost:54329/scribe_second_test npm run local`. Open it in a private window or another browser: browsers share the cookies of all ports of `localhost`, so signing in to one copy signs you out of the other.

Needs Node 22, [uv](https://docs.astral.sh/uv/), `psql` and a Postgres with pgvector on `localhost:54329` (that is what `docker compose up -d db` starts). Another local Postgres works too: `LOCAL_STACK_DATABASE_URL=postgresql://user:password@localhost:5432/scribe_local_test npm run local`. The script refuses a database that is not on localhost or whose name contains neither `local` nor `test`, because it rebuilds that database when the schema changes.

## What is real and what is replaced

The web app and the Python service run unchanged, with their production configuration. Requests that would leave the machine are sent to one local process instead (`scripts/local-stack/server.py`), and every other outgoing request is refused, so a real key in your shell cannot be used by accident.

| Part | Locally |
|---|---|
| Next.js app, proxy, route handlers, server actions | real |
| Python service: parsing, chunking, search, evidence, verification, ingestion steps | real, mounted at `/api/py` as on Vercel |
| Postgres, pgvector, migrations | real. The app connects as a login that is bound by row-level security, which is the target setup for production |
| Neon's HTTP driver | the driver is real; its requests are answered by a small bridge to the local Postgres (`neon_http.py`) |
| Vercel Blob | a folder on disk with the same API: upload tokens, private reads, the upload-completed callback (`blob_store.py`) |
| Clerk | session tokens signed with a key made for this run, checked by the real Clerk SDK. The sign-in page is a stand-in with one button per person |
| Gemini, Voyage | small deterministic stand-ins that compare words (`models.py`). The "chat model" copies the best matching sentences out of the evidence and cites them |
| Text recognition | returns an empty page unless a test provides the text |

**Nothing here measures quality.** The stand-in models are good enough to use the product and to test the code around them. Retrieval quality is measured by `scribe-eval` with real embeddings, see [the benchmarks](benchmarks/).

## End-to-end tests

```bash
npx playwright install chromium firefox webkit      # once
npm run test:e2e                                    # builds the app, starts everything above, runs all tests
npm run test:e2e -- journey --project=chromium      # one file, one browser
```

They run the production build with its own database (`scribe_e2e_test`). To use a stack that is already running, set its port: `PORT=3100 npm run test:e2e`. The tests delete what is in it.

| File | What a user would lose if it broke |
|---|---|
| `e2e/journey.e2e.ts` | sign in, add a document, ask, open the citation on its page, find it all after a reload; a new version answers from then on and old citations still open the old one. In Chromium, Firefox and WebKit |
| `e2e/documents.e2e.ts` | Word clause numbers and footnotes, two-column PDFs, text beside tables, passages over a page break, scanned pages, CSV files without a header or over the row limit, files saved on Windows |
| `e2e/failures.e2e.ts` | a question the documents do not answer, a model or an embedding provider that is down, unreadable files |
| `e2e/removal.e2e.ts` | a source or conversation that is deleted is really gone: on a slow database, when the reader leaves at once, for the Back button, and for the citations of old answers |
| `e2e/isolation.e2e.ts` | a second person cannot find, open or guess the first one's documents, conversations and citations |
| `e2e/accessibility.e2e.ts` | axe on every page, empty and in use, on a desktop and a phone screen; no page scrolls sideways |
| `e2e/phone.e2e.ts` | the same journey on a phone |

A console error or an unhandled exception fails the test it happens in. A test can make a provider fail, slow down or give a scripted answer through the stack's `/control` routes; `e2e/support.ts` wraps them.

## What still needs the real services

| Behaviour | Why |
|---|---|
| Answer, embedding, reranking and text-recognition quality, real latency and cost | the models are stand-ins |
| Clerk's hosted sign-in, sign-up and email flows | the sign-in page is a stand-in |
| Limits and timing of Vercel functions, the daily cron, the Python bundle on Vercel | nothing here enforces them |
| Neon's connection limits, its roles and its Postgres settings | the bridge talks to a plain Postgres. See the [migration rehearsal](neon-rehearsal.md) |

`scripts/smoke.ts` checks a deployment with real providers, see the [release checklist](release-checklist.md).

## The two engines

`SCRIBE_ENGINE=legacy npm run local` runs the 1.0 engine instead. In a deployment both `INGEST_ENGINE` and `RETRIEVAL_ENGINE` choose it, they default to `legacy`, and the app refuses to start when they differ.

| | `legacy` (default) | `python` |
|---|---|---|
| Ingestion | TypeScript extracts, chunks and embeds in one go | leased, resumable steps in the Python service |
| Retrieval | cosine search in TypeScript; citations are links to the file | dense and full-text search, rank fusion, reranking; labels `[E1]` with the stored passage and its page, box, line or row |
| Claim verification | none. The inspector says "Verification is unavailable for this answer." | after the answer, each sentence gets one of `VERIFIED`, `PARTIAL`, `UNSUPPORTED`, `UNCITED`, `INVALID_CITATION`, `UNVERIFIED`. When the check cannot run the answer says so and shows no verdicts |
| Source versions | not supported | supported |

`VERIFIED` means that the label belongs to this answer, the stored passage is unchanged, and the verifier model found the statement supported by that passage. It is a model's judgement, not proof.
