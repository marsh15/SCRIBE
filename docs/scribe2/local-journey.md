# Local journey: what runs without provider credentials, and what does not

Verified 2026-11-21 on `main` at `ba6666a` plus the changes that add this page. The bounded journey is: an authenticated user uploads a small document, ingestion reaches a visible `ready` or actionable `failed` state, the user asks a question, and the answer exposes an accessible supporting citation, with the claim-verification state shown honestly and a second workspace denied.

**Result: the browser journey was NOT run. It cannot run locally with what this repository contains** (see [What needs real credentials](#what-needs-real-credentials)). What was run is the strongest deterministic substitute: the same ingestion, retrieval, evidence and verification code, in-process, against a disposable local Postgres with fake embedder and reranker and no keys. Treat every result below as plumbing and isolation evidence, not as a live-provider result and not as retrieval quality.

## The one reproducible local configuration

| Part | Choice |
|---|---|
| Database | `pgvector/pgvector:0.8.7-pg17` in Docker on `localhost:54329`, user and password `scribe`, database **`scribe_test`** (the name must contain `test`: the fake-embedder guard and the seed tool refuse anything else) |
| Node | CI uses 22. The checks below also passed on Node 26. `pdf-parse` can fail on valid PDFs under newer Node (README, Getting started) |
| Python | 3.12, installed by `uv sync` in `intelligence/` |
| Providers | none. `SCRIBE_EMBEDDER=fake`, `SCRIBE_RERANKER=fake`, no `GOOGLE_GENERATIVE_AI_API_KEY`, no `VOYAGE_API_KEY`, no Clerk, no Blob |
| Billing | off (`FEATURE_BILLING_ENABLED` is not set) |

```bash
# 1. Disposable database. Do not reuse a database you care about: apply-migrations.sh DROPS schema public.
docker run -d --name scribe-journey-db -e POSTGRES_USER=scribe -e POSTGRES_PASSWORD=scribe -e POSTGRES_DB=scribe_test \
  -p 127.0.0.1:54329:5432 pgvector/pgvector:0.8.7-pg17
export DATABASE_URL_TEST=postgresql://scribe:scribe@localhost:54329/scribe_test

# 2. Dependencies and schema (the same steps as .github/workflows/ci.yml)
npm ci && (cd intelligence && uv sync)
scripts/apply-migrations.sh "$DATABASE_URL_TEST"
scripts/test-migrations-nosuperuser.sh "$DATABASE_URL_TEST"      # migrations also apply twice as a non-superuser, as on Neon

# 3. The journey stand-in: ingest one document into a personal workspace, then retrieve, cite, verify, and deny a second workspace
SCRIBE_ALLOW_FAKE_EMBEDDINGS=1 uv run --project intelligence python scripts/demo-seed/demo_seed.py \
  --database-url "$DATABASE_URL_TEST" --user-id user_journey_a --only api-spec.md --embedder fake --apply
uv run --project intelligence python scripts/local-journey-check.py "$DATABASE_URL_TEST"
```

The CI gates, in CI's order:

```bash
NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_test_Y2xlcmsuZXhhbXBsZS5jb20k CLERK_SECRET_KEY=sk_test_placeholder_not_a_real_key npm run check
uv run --project intelligence python scripts/test-chat-rls.py "$DATABASE_URL_TEST"     # TypeScript chat/file/ingestion code as a real non-owner login
uv run --project intelligence python scripts/test-python-rls.py "$DATABASE_URL_TEST"   # the Python service as a real non-owner login
scripts/check-py-bundle.sh
(cd intelligence && uv run pytest)
docker rm -f scribe-journey-db                                                          # when finished
```

## What was run and what it showed

| Step | Result |
|---|---|
| `npm run check` (lint, typecheck, vitest, `next build` with placeholder Clerk keys) | pass. vitest: 60 files and 510 tests passed, 6 files and 31 tests skipped (the database suites skip without their bridge) |
| `scripts/apply-migrations.sh`, `scripts/test-migrations-nosuperuser.sh` | pass (35 tables; migrations apply and re-apply as a `NOSUPERUSER CREATEROLE` role) |
| `scripts/test-chat-rls.py` | pass: 4 chat, 10 file and 10 ingestion tests against a real `scribe_app` login |
| `scripts/test-python-rls.py` | pass: 154 tests, service connected as a real non-owner login |
| `scripts/check-py-bundle.sh` | pass: 102.7 MB estimated against the 500 MB limit |
| `uv run pytest` in `intelligence/` | 2290 passed, 1 skipped, 1 xfailed |
| `demo_seed.py` (fake embedder) | the Source `api-spec.md` reaches `ready`, generation `ACTIVE`, 10 of 10 chunks embedded |
| `scripts/local-journey-check.py` | 9 assertions pass: workspace A retrieves from its Source and opens the citation with the stored quote; workspace B opening A's citation gets a 404 identical to an unknown id, and retrieving with A's source id returns nothing; with no verifier model the claim is `UNVERIFIED` and the verifier reports `no_provider`, never `VERIFIED` |

The UI states for an unavailable verifier, an unsupported claim and an invalid citation are covered by `__tests__/claim-verification.test.tsx` and `__tests__/evidence-inspector-claims.test.tsx` (DOM tests, including keyboard open, focus into the dialog and Escape). No browser, screen reader or axe run exists for the citation viewer.

## What needs real credentials

| Behaviour | Why it cannot run locally | Needed |
|---|---|---|
| Sign in, every `/chat` and `/upload` request | `proxy.ts` and `lib/auth.ts` call Clerk; there is no development bypass | a Clerk development instance, with a second user for a real two-user denial in the browser |
| Upload of a document from the browser | the browser sends bytes straight to Vercel Blob with a client token, and the source leaves `uploading` only when Blob calls the public `/api/sources/upload-complete` webhook, which cannot reach `localhost` | `BLOB_READ_WRITE_TOKEN` and a public URL (a tunnel) for the callback |
| The web app's database access | `lib/db-config.ts` uses the Neon HTTP driver, which cannot talk to a plain local Postgres. The tests that run TypeScript against a local database do so through a Python bridge (`__tests__/support/rls-harness.ts`) | a Neon database (a branch) or an HTTP-to-Postgres bridge |
| Asking a question | `/api/chat` answers 503 without `GOOGLE_GENERATIVE_AI_API_KEY`; the model is not stubbable | a Gemini key (paid, within the $10 cap) |
| Real embeddings, scanned-page OCR, the claim verifier | Gemini | the same key; without it the verifier yields `UNVERIFIED` |
| Reranking | Voyage `rerank-2.5`, never run live | `VOYAGE_API_KEY` |
| The Python engine from the browser | one base URL (`INTELLIGENCE_BASE_URL`) is used both for `/api/py/*` calls and for the ingestion tick, a Next route. `/api/py` is a rewrite that exists only in `vercel.json`, so `next dev` has none | a deployment, or a same-origin reverse proxy that sends `/api/py/*` to uvicorn and everything else to Next |

## Legacy engine versus Python engine

Both are selected by environment variables read in `lib/env.ts` and both default to `legacy`.

| | `legacy` (default) | `python` |
|---|---|---|
| Ingestion (`INGEST_ENGINE`) | TypeScript extracts, chunks and embeds inline | leased, resumable steps in the Python service |
| Retrieval (`RETRIEVAL_ENGINE`) | pgvector cosine search in TypeScript; citations are links to the file | dense plus full-text search, rank fusion, rerank, evidence labels `[E1]` with stored quote, page and box or row |
| Claim verification | none. The inspector says "Verification is unavailable for this answer." | after the stream, each claim gets one of VERIFIED, PARTIAL, UNSUPPORTED, UNCITED, INVALID_CITATION, UNVERIFIED. If the service fails or times out the answer shows "Verification unavailable" and no badges. There is no silent fallback to the legacy engine |
| Source versions | not supported | supported |

"VERIFIED" means the deterministic checks passed (label exists in this turn, quote hash matches) and a Gemini verifier returned SUPPORTED against the stored quote. It is a model judgement, not proof.

## Still true

- **Production** still serves the pre-2.0 build; Vercel production auto-assign is paused after the 2026-10-12 incident, and no migration has been run on Neon. Nothing in this page changes that.
- **Row-level security** is not forced and the runtime connects as the table owner, which bypasses it, so in production isolation rests on application-level workspace filters. The real-login suites above prove the code is compatible with enforcement, locally only.
- **The retrieval gate is armed**: `benchmarks/gate/` holds the baseline and provider cache, so `scribe-eval gate --database-url <test db>` replays it offline with no keys.
- **Evaluation:** only the 38 validation cases of the 198-case golden set are human-reviewed. No retrieval-quality figure is published or implied, and none of the results above are one.
- **Unfixed finding, unverified in a browser:** `components/evidence-viewer.tsx` fetches `/api/files/{id}/view` without `?version=`, and nothing in the code updates `files.storage_url` when a new version is uploaded, so a citation to a newer version could be drawn over the first version's bytes. Single-version Sources are not affected.
