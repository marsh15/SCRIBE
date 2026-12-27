# Scribe

Scribe is an evidence-first workspace for private documents. Upload a PDF, DOCX, CSV, Markdown or text file, ask a question, and open the citation alongside the answer. Scribe 2.0 adds version-specific citations, source history and claim verification through its Python engine.

[Open the live Scribe 1.0 demo](https://scribe-marsh.vercel.app) · [Explore the 2.0 architecture](docs/scribe2/ARCHITECTURE.md) · [MIT license](LICENSE)

## Walkthrough

![Recording: a policy is added, a question is answered with numbered citations, a citation opens the page it rests on, and a wrong sentence is marked as unsupported](docs/demo/demo.gif)

[Watch it as a video](docs/demo/demo.mp4). This is the app itself, recorded on one computer with fictional policies. The models in it are stand-ins, and the answer was written for the recording, with one wrong sentence that the check finds. It says nothing about the quality or speed of real answers. [What is real in it](docs/demo/README.md).

## Results

- `npm run local` runs the whole product on your machine without accounts or API keys, and `npm run test:e2e` tests it in Chromium, Firefox and WebKit. Only the hosted providers are replaced by stand-ins. [How that works](docs/scribe2/local-journey.md).
- The evaluation harness compares retrieval profiles on a labeled document corpus. [Preliminary retrieval results](docs/scribe2/benchmarks/m1-prelim.md) and [synthetic scaling measurements](docs/scribe2/benchmarks/performance.md) document the test conditions. The [final held-out report](docs/scribe2/benchmarks/final.md) is pending. See the [release checklist](docs/scribe2/release-checklist.md) before testing a deployment.

## Problem and approach

Answers from a language model are only useful on private documents if the reader can tell where each statement came from and whether the source actually says it. Scribe's approach:

- Retrieval over the user's own documents on every question. The chat model has one tool, search, and is told to answer only from what it returns.
- Citations point at stored source spans (page and bounding box, text quote, or CSV row), not at whole files. Opening a citation re-checks access and highlights the exact location.
- Each answer sentence gets a verification status after streaming. `VERIFIED` requires both deterministic checks (the label exists in this turn's evidence, the quote hash matches) and a verifier model returning `SUPPORTED`.
- The repo includes a labeled question set, a metrics CLI, a profile comparison lab and a CI regression gate.

## Architecture

![Scribe 2.0 architecture: browser, Next.js on Vercel, Python FastAPI service, Neon Postgres with pgvector, Vercel Blob, Gemini, Voyage rerank, Clerk, and the offline eval tooling](docs/assets/architecture.svg)

The diagram is generated from [`scripts/gen_architecture_diagram.py`](scripts/gen_architecture_diagram.py). The editable source is [`docs/assets/architecture.excalidraw`](docs/assets/architecture.excalidraw) (open it at excalidraw.com); change the tables in the script and re-run it to regenerate both files.

### Components

| Component | Location | Role |
|---|---|---|
| Next.js 16 app | `app/`, `components/`, `lib/`, `proxy.ts` | UI, Clerk authentication, chat streaming through the Vercel AI SDK, private upload intake, billing, internal cron and tick routes |
| Python service | `intelligence/src/scribe_intel`, entry `api/py/index.py` | FastAPI app on a Vercel Python function, mounted at `/api/py/*`. Retrieval, compare, evidence open, claim verification, ingestion steps |
| Ingestion library | `intelligence/src/scribe_ingest` | PDF, DOCX, CSV, Markdown and text parsers, OCR client, chunker, embedder, indexer, purge |
| Eval and perf CLIs | `intelligence/src/scribe_eval`, `scribe_perf` | `scribe-eval` and `scribe-perf`. Run locally or in GitHub Actions, never on Vercel |
| Postgres | `lib/db-schema.ts`, `drizzle/` | Single store: relational data, pgvector embeddings, full-text search, RLS policies, queue functions |
| Object storage | Vercel Blob (private) | Original bytes of every source version |

### Query path

1. The browser posts to `/api/chat`. Clerk middleware authenticates the request and `resolveWorkspace()` returns the user's personal workspace.
2. The model (`gemini-2.5-flash` unless `GOOGLE_CHAT_MODEL` is set) gets one tool, `searchKnowledgeBase`, with a cap of 3 steps per turn.
3. With `RETRIEVAL_ENGINE=legacy` the tool runs a pgvector cosine search in TypeScript (top 10, similarity threshold 0.3). With `RETRIEVAL_ENGINE=python` it calls `POST /api/py/retrieve` with a 60-second HS256 token carrying `sub`, `wid` (workspace), `scope` and `aud=scribe-intel`.
4. The Python service runs one `REPEATABLE READ READ ONLY` transaction with `app.workspace_id` set. It embeds the query, runs dense search (top 40) and Postgres full-text search, fuses the lists with reciprocal rank fusion (k=60), reranks the top 20 with Voyage `rerank-2.5`, removes repetitions within a document, adds the other passages of the same sections and packs up to 6,000 tokens. The result is an evidence bundle in which every passage has its own label: `[E1]`, `[E2]`, and so on.
5. If the reranker fails, the fused order is used and the response is marked `degraded: rerank_unavailable`. There is no silent fallback from the Python engine to the legacy one.
6. After the answer streams, `lib/chat-verify-stream.ts` splits it into claims and calls `/api/py/verify`. The result arrives as a `data-verification` stream part. Claim verification runs only with the Python engine.

### Ingestion path

1. `POST /api/sources/reserve` checks plan and size limits, inserts a `files` row and returns a Vercel Blob client token. The browser uploads straight to Blob.
2. Blob calls `/api/sources/upload-complete`. One SQL statement marks the source `queued` and inserts an `ingestion_jobs` row. With `INGEST_ENGINE=python` a tick is fired.
3. `/api/internal/ingest/tick` (authenticated with `CRON_SECRET`) calls Python `/ingest/step`. A step claims one job through a `SECURITY DEFINER` function using `FOR UPDATE SKIP LOCKED`, with a lease token. It runs PARSE, OCR (only for pages with almost no text), CHUNK, EMBED (batched, resumable) and ACTIVATE, and re-fires the tick while work remains. All writes are fenced by the lease token.
4. ACTIVATE is one transaction that switches the active index generation for the source and deletes the superseded generation's embeddings. A new version never makes the old one unsearchable until it is ready.
5. Work that got stuck is picked up again. A step that crashes does not end the tick chain (it gives up after three crashes in a row). An open page asks for a source that is overdue: its upload was stored but never reported, the time of a retry has come, or its worker died.
6. With every page closed, the two daily Vercel crons do the same: `run` finishes uploads that were never reported and fails the ones that never arrived (with the legacy engine it also processes the queue), and `sweep` requeues expired leases, starts the queue and purges soft-deleted sources after a 24-hour grace period. A retry can therefore wait up to a day while nobody has Scribe open. Doing better needs a plan with a minute cron.

With `INGEST_ENGINE=legacy` the TypeScript worker does extraction, 4,000-character chunking and 3,072-dimension embeddings inline.

### Trust boundaries

- `proxy.ts` makes `/api/py/*` publicly routable, because the Python service has no Clerk session. Every Python route instead verifies the internal token (HS256, audience `scribe-intel`, required scope) and takes the workspace only from the token or the job row, never from a request body.
- The browser never sees the internal token. Internal cron and tick routes require `Authorization: Bearer $CRON_SECRET` (constant-time compare).
- Foreign chat, evidence, file and source ids return 404. `__tests__/security/` enumerates every route and fails when a new one is not classified.

More detail, including the data model: [`docs/scribe2/ARCHITECTURE.md`](docs/scribe2/ARCHITECTURE.md).

## Implemented features

| Area | What exists |
|---|---|
| Sources | Private upload (PDF, DOCX, CSV, Markdown, TXT), per-user plan and size limits, status states (uploading, queued, processing, retrying, ready, failed), retry, delete (soft delete with background purge when the Python engine is configured; with the default legacy engine blobs and rows are deleted at once) |
| Versions | Upload a new version of a source while the old one stays searchable; identical bytes are recorded as `duplicate_of`; Python engine only |
| Parsing | pdfplumber, python-docx, CSV with delimiter and BOM handling. Limits: 300 pages, 50 OCR pages, 5,000 CSV rows per source. Scanned pages are rendered with pypdfium2 and transcribed by Gemini 2.5 Flash |
| Chunking | Child chunks up to 384 tokens inside section parents, with source spans back to the original blocks. Token counts use tiktoken `o200k_base` as a recorded proxy |
| Retrieval | Dense (exact scan), Postgres FTS (`fts_en`, `fts_simple`), RRF, rerank adapter, dedup, section expansion, packing; seeded profiles from dense-only to hybrid with rerank, including `*-v2` profiles whose lexical channel is OR-ranked (chat and the regression gate use `hybrid-rrf-rerank`, chosen on dev and validation, see [`m1-decision.md`](docs/scribe2/benchmarks/m1-decision.md); `hybrid-rrf-rerank-v2` remains available) |
| Evidence | Labels `[E#]` unique per turn, stored quotes and spans, an answerability gate (threshold `tau` 0.654 for the default profile, calibrated on dev with `scribe-eval calibrate-tau`), post-stream claim verification with six statuses |
| Citation viewer | `/files/[id]` source detail with Original, Structure, Chunks, Versions and History tabs; PDF highlight, text quote and CSV row highlight |
| Retrieval lab | `/compare` runs 2 to 5 profiles on one query and shows rank movement |
| Eval dashboard | `/eval` lists runs with failure categories; visible only to users who own or belong to an `eval` workspace |
| Inspector | Each answer has expandable sources, claim verification and per-search queries, ranks, timings and answerability. Python trace details load on demand with access rechecked, showing recorded cost and source versions; deleted/purged source identities are withheld. The right-hand pane retains the latest retrieval view. |
| Billing | Razorpay checkout, webhook, plans and usage metering, all behind `FEATURE_BILLING_ENABLED` (off) |

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Web | Next.js 16 (App Router, webpack dev server), React 19, Tailwind CSS v4, shadcn/ui on Radix | Existing app; server routes keep Clerk, uploads and chat streaming in one place |
| Auth | Clerk | Hosted sessions; the Clerk user id is the identity everywhere |
| Chat | Vercel AI SDK with `@ai-sdk/google` (Gemini 2.5 Flash default) | Streaming UI messages and tool calls |
| Retrieval service | Python 3.12, FastAPI, psycopg 3 | Same code serves chat and offline evaluation, so measured behaviour is the shipped behaviour |
| Database | Neon Postgres, pgvector, Drizzle ORM | One store for rows, vectors and full-text search; Drizzle is the only migration owner |
| Embeddings | `gemini-embedding-2` at 1,536 dimensions (2.0); `gemini-embedding-2-preview` at 3,072 (legacy) | Half the storage, and pgvector can index 1,536 dimensions when a workspace gets large (it stops at 2,000) |
| Rerank | Voyage `rerank-2.5` behind an adapter, with a cache and a fake for tests | Replaceable provider |
| Files | Vercel Blob, private | Direct browser upload without proxying bytes through a function |
| Hosting | One Vercel Hobby project | Functions up to 300 s, once-daily cron; ingestion is therefore resumable steps |
| Billing | Razorpay (INR/USD plans) | Inherited from 1.0; off |

## Getting started

Prerequisites: Node 22, [uv](https://docs.astral.sh/uv/) (Python 3.12 is pinned in `intelligence/.python-version`), Docker, `psql`. CI uses Node 22. The Scribe 1.0 baseline script needs Node 18 because `pdf-parse` fails on valid PDFs under newer Node versions.

```bash
git clone https://github.com/marsh15/SCRIBE.git && cd SCRIBE
npm ci
(cd intelligence && uv sync)
docker compose up -d db        # pgvector/pgvector:0.8.7-pg17 on localhost:54329

npm run local                  # http://localhost:3100, no accounts and no API keys
```

Sign in with one click, add a document from `fixtures/corpus/` and ask about it. The app, the Python service and the database are the real ones; Clerk, Vercel Blob, Gemini and Voyage are replaced by local stand-ins. [`docs/scribe2/local-journey.md`](docs/scribe2/local-journey.md) explains what is real, how the end-to-end tests use it, and what still needs the real services.

### With the real providers

```bash
cp .env.example .env.local     # fill in values; see Configuration
npm run dev                    # http://localhost:3000
```

This needs Clerk keys, a Gemini key, a Blob token and a Neon database: the web app speaks Neon's HTTP protocol, so a plain Postgres URL does not work here. `scripts/apply-migrations.sh <url>` prepares a new, empty one (it drops and rebuilds schema `public`). `npm run dev` does not start the Python service: in a deployment it is reached through the `/api/py/*` rewrite in `vercel.json`, and `INTELLIGENCE_BASE_URL` is one base for both that service and the ingestion tick (a Next route). So use `npm run local` to work on the Python engine, and a Vercel preview to test it with real providers.

## Configuration

Values are never committed. `.env.example` lists the web app's names; Python-only names are read from the process environment. "Required" means a feature fails without it.

**Web app**

| Variable | Required | Purpose |
|---|---|---|
| `NEON_DATABASE_URL` | yes | Postgres connection (Drizzle, neon-http). The Python service falls back to it when `DATABASE_URL` is unset |
| `NEON_ADMIN_DATABASE_URL` | no | Owner connection for the few cross-workspace jobs; falls back to `NEON_DATABASE_URL` |
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`, `CLERK_SECRET_KEY` | yes | Clerk. `next build` also needs them; CI uses placeholders |
| `GOOGLE_GENERATIVE_AI_API_KEY` | yes | Chat model, legacy embeddings. `/api/chat` returns 503 without it |
| `BLOB_READ_WRITE_TOKEN` | yes | Vercel Blob uploads and downloads |
| `CRON_SECRET` | yes for ingestion | Bearer secret for `/api/internal/ingest/{run,sweep,tick}` |
| `INTERNAL_SERVICE_SECRET` | for the Python engine | Signs and verifies the 60-second internal token |
| `INTELLIGENCE_BASE_URL` | no | Base URL for `/api/py` calls; defaults to `https://$VERCEL_URL`, then `http://localhost:3000` |
| `VERCEL_AUTOMATION_BYPASS_SECRET` | previews | Lets internal calls pass Vercel deployment protection |
| `INGEST_ENGINE` | no | `legacy` (default) or `python`; must equal `RETRIEVAL_ENGINE` |
| `RETRIEVAL_ENGINE` | no | `legacy` (default) or `python`; must equal `INGEST_ENGINE` |
| `GOOGLE_CHAT_MODEL` | no | Overrides `gemini-2.5-flash` |
| `NEXT_PUBLIC_APP_URL` | no | Absolute URL for upload callbacks and metadata; falls back to the request origin and a hardcoded default |
| `FEATURE_BILLING_ENABLED` | no | Default `false`. Gates Razorpay checkout, usage metering and plan limits |
| `FEATURE_PUBLIC_LANDING_ENABLED` | no | Default `true`. Controls the `/` to `/chat` redirect |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET`, `RAZORPAY_PLAN_PRO_INR`, `RAZORPAY_PLAN_TEAM_INR`, `RAZORPAY_MANAGE_BILLING_URL` | only with billing | Razorpay integration. The webhook (`/api/webhooks/razorpay`) needs the event `order.paid`, and the `subscription.*` events if plans renew by themselves |
| `ENABLE_SUPERMEMORY`, `SUPERMEMORY_API_KEY` | no | Supermemory wrapper; ignored when `RETRIEVAL_ENGINE=python` |
| `ENABLE_RAG_EVALS`, `GOOGLE_RAG_JUDGE_MODEL` | no | LLM-judge scoring of legacy-engine answers |
| `SCRIBE_NONCE_PREVIEW` | no | `true` on an isolated Preview tests the per-request nonce CSP (report-only) |

**Python service and CLIs**

| Variable | Purpose |
|---|---|
| `INTERNAL_SERVICE_SECRET` | Verifies internal tokens. Without it every request is rejected |
| `DATABASE_URL` | Postgres DSN (falls back to `NEON_DATABASE_URL`) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Embeddings, OCR and the claim verifier |
| `VOYAGE_API_KEY` | Rerank. Without it rerank profiles fail or degrade |
| `BLOB_READ_WRITE_TOKEN` | Downloading originals and purging blobs |
| `SCRIBE_EMBEDDER`, `SCRIBE_OCR` | `gemini` (default) or `fake`. `fake` also needs `SCRIBE_ALLOW_FAKE_EMBEDDINGS=1` and a database whose name contains `test` |
| `SCRIBE_RERANKER` | `voyage` (default), `fake` or `none`. `fake` also needs `SCRIBE_ALLOW_FAKE_RERANKER=1` |
| `SCRIBE_CACHE_MODE` | Controls the embedding and rerank response cache used by the eval tooling |
| `INGEST_STEP_BUDGET_S` (240), `PURGE_GRACE_SECONDS` (86400), `PURGE_BUDGET_S` (45) | Time budgets; defaults in parentheses |
| `DATABASE_URL_TEST` | Throwaway database for Python tests; its name must contain `test` |

TypeScript tests read `TEST_DATABASE_URL` in a few baseline and migration suites and `BASELINE_NODE_DIR` in `__tests__/eval-baseline.test.ts`. `NEON_ADMIN_DATABASE_URL` (optional) is the owner connection used only by the allow-listed admin modules; it falls back to `NEON_DATABASE_URL`, so setting it is how the runtime and owner credentials are split later (see `docs/scribe2/archive/HUMAN_TODO.md` step 12).

## Database and migrations

`lib/db-schema.ts` is the Drizzle schema and the source of truth. SQL lives in `drizzle/`, journaled in `drizzle/meta/_journal.json` (`0000` to `0026`).

- `0000`-`0009` are the original Scribe history and cannot be replayed on an empty database (for example `0004` assumes columns earlier files never create).
- `0010`-`0026` are hand-written and idempotent: source versions, profiles, index generations, chunks, retrieval, evidence and eval tables (`0010`), seed profiles (`0011`, `0012`), RLS roles and policies (`0013`), resumable ingestion (`0014`), version uploads (`0015`), soft delete and purge (`0016`), OCR pages (`0017`), legacy upgrade state (`0018`), composite workspace foreign keys (`0019`), the legacy-build workspace default shim (`0020`, lets the 1.0 build insert files, chats and traces without a `workspace_id` while it is a rollback target), per-user request limits (`0021`), indexes for chat messages and usage (`0022`), version uploads that finish out of order (`0023`), notes about what could not be read from a file (`0024`), policies that let the planner estimate a new workspace correctly (`0025`), and the removal of a vector index that no query used (`0026`).
- `drizzle/rollback/` holds `.down.sql` files for `0013` to `0026`. `drizzle/deferred/` holds guarded, manual, non-journaled SQL (`force_rls.sql`, `retire_legacy.sql`).
- Embeddings: `chunk_embeddings_1536` for 2.0 and `chunk_embeddings_3072` (legacy). Both are searched exactly ([ADR-0013](docs/adr/0013-no-vector-index-until-a-query-uses-it.md)).

For a **test or throwaway** database, `scripts/apply-migrations.sh <url>` exports the schema from `lib/db-schema.ts` with `drizzle-kit export` and replays `0010+`. `scripts/test-migrations-nosuperuser.sh` proves the migrations apply twice as a non-superuser that owns the database, as on a managed Postgres.

For an **existing** database, follow the [migration rehearsal](docs/scribe2/neon-rehearsal.md) on a copy first (a Neon branch). The rehearsal script validates the local journal before connecting and rejects conflicting journal hashes, timestamps and unexpected future entries during registration. Never run `drizzle-kit push` against a database that has the RLS objects: Drizzle does not model them and could drop them.

Personal workspace resolution uses the restricted-role bootstrap function from migration `0013`; apply it before running this app. Chat CRUD, message persistence, legacy search and trace reads/writes use `scoped()` to set transaction-local workspace context in Neon HTTP batches. File, ingestion and version paths use it too. The allow-listed admin, eval and legacy-worker paths use the owner connection (`NEON_ADMIN_DATABASE_URL`). The runtime role has not been switched to `scribe_app` or verified on Neon.

## Commands

```bash
# Everything on this machine, no accounts or keys (docs/scribe2/local-journey.md)
npm run local                 # add -- --prod for the production build, -- --reset for an empty database
npx playwright install chromium firefox webkit && npm run test:e2e

# Web app
npm run dev          # next dev --webpack, with the real providers from .env.local
npm run build        # next build (needs Clerk keys; CI uses placeholders)
npm run lint         # eslint
npm run typecheck    # tsc --noEmit
npm test             # vitest run
npm run check        # lint + typecheck + test + build

# Python (from intelligence/)
uv sync
DATABASE_URL_TEST=postgresql://scribe:scribe@localhost:54329/<name containing test> uv run pytest -q -n 4   # 4 processes, each on its own copy of that database; leave out -n for one file

# Evaluation and performance (from the repo root)
uv run --project intelligence scribe-eval --help     # validate, assign-splits, score, answer, judge-sheet,
                                                     # judge-agreement, compare, publish-run, gate,
                                                     # ingest-corpus, run-profile, review, report,
                                                     # fetch-corpus, parse-compare, calibrate-tau
uv run --project intelligence scribe-perf --help     # run, render, drop, probe

# Other scripts
scripts/apply-migrations.sh <url>
scripts/test-migrations-nosuperuser.sh [admin-url]
uv run --project intelligence python scripts/test-chat-rls.py <local-test-admin-url>
uv run --project intelligence python scripts/test-python-rls.py <local-test-admin-url>
scripts/arm-gate.sh --check        # preflight for arming the retrieval gate; spends nothing
npx tsx scripts/smoke.ts --base-url <url> --session <Clerk session ID> --lifecycle   # deployment smoke: ingest, ask, cite, update, delete
npx tsx scripts/backfill-legacy-generations.ts --dry-run   # tsx is not a dependency; npx downloads it
(cd intelligence && uv run python -m scribe_ingest.upgrade backfill|progress)
uv run --project intelligence python scripts/demo-seed/demo_seed.py --help
python3 scripts/gen_architecture_diagram.py
```

## Testing

- **End to end:** `npm run test:e2e` runs the production build, the real Python service and a real Postgres, with stand-ins for the hosted providers, in Chromium, Firefox, WebKit and a phone screen. It covers the journey from sign-in to an opened citation, every file format, provider outages, isolation between two people, and accessibility with axe. See [`local-journey.md`](docs/scribe2/local-journey.md#end-to-end-tests).
- **TypeScript:** `npm test` runs vitest (Node environment, jsdom for `.tsx` files that opt in). `__tests__/security/` holds the route-table guard, IDOR sweep, proxy access rules, log-capture canaries and adversarial documents. Database-specific suites skip without their explicit test configuration.
- **Non-owner isolation:** `uv run --project intelligence python scripts/test-chat-rls.py <local-test-admin-url>` creates a temporary database and restricted login, applies migrations, runs the exported chat, search, trace, file, ingestion, version and queue functions, checks two tenants, guessed ids from another workspace, revoked privileges and same-connection context cleanup after commit/rollback, then removes the temporary database and login. `scripts/test-python-rls.py` does the same for the Python service: eight endpoint suites run with the service connected as a real `scribe_app` member. `__tests__/security/db-boundary.test.ts` fails if any module other than the documented allow-list uses the owner connection. It refuses remote URLs and requires a local superuser test connection. The SQL bridge preserves parameter binding; it is a local PostgreSQL adapter, not a test of Neon's HTTP transport.
- **Python:** `uv run --project intelligence pytest` covers ingestion, retrieval, integration, security, evaluation, perf and schema. Database tests require `DATABASE_URL_TEST`; use a disposable local database whose name contains `test`. CI runs them against pgvector.
- **CI** (`.github/workflows/ci.yml`): `node` (`npm run check`), `python` (migration checks, real-login isolation for the TypeScript and Python code, bundle check and `pytest`), `e2e` (the end-to-end tests) and `retrieval-gate` (cached replay, no keys). The gate is armed on the reviewed validation set ([`release-rules.md`](docs/scribe2/release-rules.md)).

Passing tests show that code behaves as specified against fakes or recorded responses. They are not retrieval-quality measurements.

## Evaluation

The evaluation set is a synthetic 24-document corpus (`fixtures/corpus/`, five formats plus a scanned PDF) and a 198-case golden set (`benchmarks/datasets/golden-v1/`) across ten categories, split into 80 dev, 38 validation and 80 test cases. The test split is refused by the CLI unless `--milestone-report` is passed, so it is used once rather than for tuning.

```bash
uv run --project intelligence scribe-eval validate benchmarks/datasets/golden-v1
uv run --project intelligence scribe-eval ingest-corpus --corpus fixtures/corpus --embedder gemini \
  --database-url <EVAL DB> --reset
uv run --project intelligence scribe-eval run-profile --profile hybrid-rrf --split dev \
  --database-url <EVAL DB> --out benchmarks/runs/m1/hybrid-rrf.dev.jsonl
uv run --project intelligence scribe-eval score --rankings benchmarks/runs/m1/hybrid-rrf.dev.jsonl \
  --split dev --profile hybrid-rrf --out benchmarks/runs/m1sc
uv run --project intelligence scribe-eval compare <run dir A> <run dir B>
uv run --project intelligence scribe-eval gate --status
```

Metrics are Recall@k, Hit@k, MRR, nDCG@10 and P@5 with paired bootstrap confidence intervals. Reports and formats: [`docs/scribe2/benchmarks/`](docs/scribe2/benchmarks/).

Gate baseline creation requires reviewed cases. Comparisons pin the profile configuration, model IDs and abstention settings, and reject missing or nonfinite metrics. CI retains its status, results and failure logs as a `retrieval-gate` artifact. The gate is armed with a reviewed baseline and a committed provider cache; the seeded regression tests prove the gate machinery, not retrieval quality.

## Deployment

The intended target is one Vercel Hobby project with Neon and Vercel Blob. [`vercel.json`](vercel.json) defines the `/api/py/*` rewrite, the Python function (`maxDuration` 300, bundles `intelligence/src/**`) and two daily crons (`/api/internal/ingest/run` at 00:00 and `/api/internal/ingest/sweep` at 01:00). Python dependencies on Vercel come from the root `requirements.txt`, which must be kept in sync by hand with `intelligence/pyproject.toml`.

> **Warning: Preview and Production share `NEON_DATABASE_URL` today** (as reported by the owner; it cannot be read from this repository). A Vercel preview, including a pull-request preview, therefore runs on the production database. Give Preview its own database before testing 2.0 anywhere: [`runbook-promote-rollback.md`](docs/scribe2/runbook-promote-rollback.md) step 1.

Hobby limits drive the design: functions run at most 300 seconds and cron runs once a day, so ingestion is leased, resumable steps that re-trigger themselves. Hobby is non-commercial, so `FEATURE_BILLING_ENABLED` stays off.

Not verified: that the Python function co-deploys with Next.js on Hobby (checklist in [`T02-verification.md`](docs/scribe2/T02-verification.md); the fallback is a second Vercel project rooted at `intelligence/`, ADR-0002). Before any production promotion:

1. Rehearse migrations `0008`-`0026` on a Neon branch copy of production. Check `drizzle.__drizzle_migrations`, the Postgres version, `pgvector` 0.8 or newer, and whether the app's database role has `BYPASSRLS`.
2. Deploy with `INGEST_ENGINE=legacy` and `RETRIEVAL_ENGINE=legacy` first, then switch both to `python` together on a preview. The app refuses to start with a mixed pair.
3. Verify the full authenticated source lifecycle on Preview before following the [production cutover runbook](docs/scribe2/runbook-promote-rollback.md). The [optional non-owner RLS rollout](docs/scribe2/archive/HUMAN_TODO.md#12-split-the-database-credentials-then-force-rls-remote-optional-hardening) follows a stable Python rollout.

## Design decisions and trade-offs

The full list (D1-D22, invariants INV-1 to INV-16) is in [`docs/scribe2/DESIGN.md`](docs/scribe2/DESIGN.md) and the ADRs in [`docs/adr/`](docs/adr/). The ones that shape the code:

- **Python owns retrieval.** One implementation serves chat and offline evaluation. The cost is a second runtime and a service-to-service token.
- **Postgres does everything.** Vectors, full-text search and rows share a store and a transaction, which gives snapshot-consistent retrieval and atomic index activation. The cost is that scaling dense search past tens of thousands of chunks per workspace is a Postgres tuning problem. Performance measurements are in [`performance.md`](docs/scribe2/benchmarks/performance.md); exact search takes about 14 µs for each passage there. An HNSW index was measured and removed: no query used it, and it made indexing 2 to 3 times slower ([ADR-0013](docs/adr/0013-no-vector-index-until-a-query-uses-it.md)).
- **Lexical search is Postgres FTS, not BM25** (ADR-0005), and is named that way.
- **Fusion uses ranks only** (RRF), never added scores from different rankers. The answerability gate uses the reranker's score, never cosine similarity.
- **Light parsers plus Gemini OCR instead of Docling**, to fit the 500 MB Vercel Python bundle (ADR-0004).
- **Source versions and index generations** are immutable and activated in one transaction, so a failed re-index never removes searchable content.
- **Workspaces with RLS** (ADR-0007): every table carries `workspace_id`, policies compare it with `app.workspace_id`, and composite foreign keys stop cross-workspace references.
- **One label, one stored passage.** The model reads a passage, the bundle stores it, the verifier judges against it and the citation opens it: always the same text. The passages around it come with labels of their own, so a search returns 50 to 80 labels, about 20 tokens each.
- **Evaluation labels are independent of any index profile** (quote-based), so legacy and new pipelines are scored on the same labels.

## Known limitations

- The public demo serves 1.0. Scribe 2.0 requires a Neon migration rehearsal and an isolated Preview deployment before promotion. The engine flags default to legacy TypeScript. Versioned citations and claim verification require the Python engine.
- All 198 golden-set cases are human-reviewed. The default retrieval profile is `hybrid-rrf-rerank`, chosen on the dev and validation splits (small n, not held-out; the test split has not been scored). The answerability threshold is calibrated on dev (`tau` 0.654: 3 of 72 answerable dev cases and 2 of 36 validation cases wrongly declined; 6 of 8 and 2 of 2 unanswerable cases declined, too few to be more than indicative). Reranking latency has not been measured cleanly (about 1 to 2 s p50 on a free-tier key). See [`m1-decision.md`](docs/scribe2/benchmarks/m1-decision.md). The CI retrieval gate is armed on 2026-12-15 on the reviewed validation split (`hybrid-rrf-rerank`, tau 0.654; baseline Recall@5 1.000, MRR 0.958 over 36 answerable cases).
- Production workspace isolation relies on application-level filters because the runtime database role owns the tables. Non-owner isolation has been tested on local PostgreSQL. See the [threat model](docs/scribe2/threat-model.md) for deployment risks and the [release plan](docs/scribe2/completion-plan.md) for remaining checks.
- Search covers the active version of each source. The application is designed for personal workspaces, with instance-wide analytics restricted to configured Clerk administrators.

## Security

Workspace scoping on every query, 60-second audience-bound internal tokens, document text treated as untrusted data (fixed data markers, a single server-scoped tool, labels issued by the server), no document text in logs, and a signature-verified Razorpay webhook. An adversarial test suite and a route-by-route IDOR sweep back these up. This is an engineering review with tests, not a penetration test. See [`docs/scribe2/threat-model.md`](docs/scribe2/threat-model.md).

## Documentation

[`docs/README.md`](docs/README.md) indexes everything. Start with the [`WALKTHROUGH.md`](docs/scribe2/WALKTHROUGH.md), which follows one upload and one question through the code. [`ARCHITECTURE.md`](docs/scribe2/ARCHITECTURE.md) and [`DESIGN.md`](docs/scribe2/DESIGN.md) are the reference. [`CONTRIBUTING.md`](CONTRIBUTING.md) covers how to work on the repo, and [`HANDOVER.md`](docs/scribe2/archive/HANDOVER.md) is the running status log.

## Repository layout

```
app/                  Next.js routes: chat, upload, files/[id], compare, eval, billing, api/*
components/, lib/     UI components; server helpers (workspace, internal token, evidence, ingestion, billing)
proxy.ts              Clerk middleware and the public-route list
api/py/index.py       Vercel entry for the Python service (rewrite in vercel.json)
intelligence/         Python package: scribe_intel (service), scribe_ingest, scribe_eval, scribe_perf, tests
drizzle/              Migrations 0000-0026, rollback/, deferred/
benchmarks/           golden-v1 dataset, gate/ (baseline and provider cache), perf/ results
fixtures/             Northwind corpus (24 docs), adversarial documents, distractor generators
e2e/                  End-to-end tests of the whole product (Playwright)
scripts/              Local stack, migration helpers, eval baseline, legacy backfill, demo seed, diagram generator
docs/                 adr/, scribe2/ (design, architecture, handover, threat model, benchmarks), assets/
```

## License

MIT. See [`LICENSE`](LICENSE).
