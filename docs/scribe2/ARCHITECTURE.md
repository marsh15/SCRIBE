# Scribe 2.0 architecture

This file describes how the system is built today and is kept current with the code. To follow one question and one upload through the files, read [`WALKTHROUGH.md`](WALKTHROUGH.md) first. Decisions and invariants live in `DESIGN.md` (cited here as "Design §"). Anything not run against a real deployment or real provider is marked **not verified**.

## 1. Components

| Component | Where | Role |
|---|---|---|
| Next.js app (Node) | `app/`, `components/`, `lib/`, `proxy.ts` | Clerk auth, chat streaming (AI SDK), Source intake and upload (Vercel Blob), billing, UI (chat, sources, source detail, compare lab, eval dashboard) |
| Python intelligence service | `intelligence/src/scribe_intel/`, entry `api/py/index.py`, rewrite `/api/py/*` in `vercel.json` | FastAPI: `/health`, `/retrieve`, `/retrieval/trace`, `/compare`, `/evidence/open`, `/verify`, `/verify/read`, `/ingest/step`, `/ingest/sweep`, `/ingest/purge` |
| Ingestion library | `intelligence/src/scribe_ingest/` | Parsers (PDF, Markdown, TXT, DOCX, CSV), chunker, Gemini embedder and OCR client, indexer with the activation transaction, purge, legacy upgrade |
| Evaluation CLI | `intelligence/src/scribe_eval/` (`scribe-eval`) | Dataset validation, metrics, scoring, answer scoring, run compare/publish, regression gate, corpus ingest |
| Performance CLI | `intelligence/src/scribe_perf/` (`scribe-perf`) | Synthetic scaling harness for dense and lexical search |
| Postgres | `lib/db-schema.ts` plus hand-written migrations in `drizzle/` | Single store: relational data, pgvector, Postgres FTS, RLS policies, queue functions |
| Object storage | Vercel Blob (private) | Original bytes of each Source version |
| Providers | Gemini (embeddings, OCR, verifier, chat), Voyage (rerank) | Behind adapters with cache and fakes for tests |

Internal auth: Next.js mints a 60-second HS256 token (`lib/internal-token.ts`: `sub`, `wid`, `scope`, `aud=scribe-intel`); Python takes the workspace only from the token or the job row (INV-15). The browser never sees the token.

## 2. Runtime topology

```
Browser ─► Next.js (Vercel, Node) ─────────────► Neon Postgres (pgvector, RLS)
           Clerk · chat stream · uploads          ▲  intended role scribe_app (NOBYPASSRLS)
           mints 60 s internal token              │  owner role: migrations
             │ /api/py/*                          │
             ▼                                    │
           Python FastAPI (Vercel Python fn) ─────┘
           /retrieve /compare /verify /ingest/*
             │                     │
             ▼                     ▼
           Vercel Blob (private)   Gemini · Voyage
```

Eval, perf and the regression gate run from the CLI (locally or in GitHub Actions), never on Vercel. **Not verified:** that Python co-deploys with Next.js on Vercel Hobby (checklist in `T02-verification.md`). Nothing here has run on Vercel or Neon.

## 3. Data model (summary of Design §B2)

- **Tenancy:** `workspaces` (kind `personal` or `eval`), `workspace_members`. `workspace_id` on files, chats, traces and every index table.
- **Sources and versions:** `files` is the Source table (soft delete via `deleted_at`, `desired_version_id`, `active_version_id`). `source_versions` is immutable once stored (trigger), unique `(source_id, version_number)`, `duplicate_of` for identical bytes.
- **Profiles (immutable):** `embedding_profiles`, `chunk_profiles`, `index_profiles`, `retrieval_profiles` (config + hash).
- **Index:** `index_generations` (BUILDING, READY, ACTIVE, SUPERSEDED, FAILED, CANCELLED), `active_indexes` (one active generation per source and index profile), `document_blocks` (canonical text with page, bbox, row, offsets), `chunks` (parent/child, generated `fts_en`/`fts_simple`), `chunk_source_spans`, `chunk_embeddings_1536` and `chunk_embeddings_3072` (legacy), both without a vector index (ADR-0013).
- **Queue:** `ingestion_jobs` with lease token, attempts, error code, next retry; OCR page results in `source_version_ocr_pages`.
- **Traces and evidence:** `retrieval_traces`, `retrieval_candidates`, `evidence_bundles`, `evidence_items`, `claim_verifications`.
- **Evaluation:** `eval_runs`, `eval_results` (global, read by the `/eval` dashboard for users with an eval workspace).
- Billing tables stay keyed by user.

Migrations are `drizzle/0000`-`0026`. Only `0010` onward are replayable on an empty database. `scripts/apply-migrations.sh` builds a schema from `lib/db-schema.ts` via `drizzle-kit export` and replays `0010+` (ADR-0003). The deferred, guarded, manual SQL is `drizzle/deferred/force_rls.sql`, `drizzle/deferred/retire_legacy.sql`.

## 4. Ingestion step machine (Design §B3, ADR-0010, ADR-0011)

1. Upload: the browser uploads straight to Vercel Blob; `/api/sources/reserve` and `/api/sources/upload-complete` create the Source, a `source_versions` row and an `ingestion_jobs` row (identical bytes become `duplicate_of`). A reservation stores the path its file will have, so a delete removes the file even if Blob never reported it. Versions are ordered by number: one whose upload finishes after a newer one is stored but not indexed (`0023`).
2. A tick calls Python `/ingest/step`. Ticks come from `/api/internal/ingest/tick` (re-fired through `after()` while work remains, also after a crashed step, up to three in a row), `/api/sources/process-now`, and the daily cron `sweep`. `process-now` is the "Process now" button, and `SourcesProvider` calls it for a source that `getFiles` reports as overdue (upload stored but not reported, retry due, lease expired), first after 30 s, then half as often each time, up to every 10 minutes. `lib/ingestion/finish-uploads.ts` completes an upload that Blob holds but never reported, and fails one that has not arrived 30 minutes after its reservation; `process-now` and the daily cron `run` use it. `run` also requeues jobs that the legacy worker left behind.
3. Each step claims one job through a `SECURITY DEFINER` function with `FOR UPDATE SKIP LOCKED` and a fresh lease token. All progress is written `WHERE lease_token = :mine`; zero rows means the lease was lost and nothing more is written (INV-5).
4. Stages: PARSE, OCR (only pages with almost no text; bounded pages per step; OCR blocks flagged), CHUNK (children up to 384 tokens inside section parents, `o200k_base` as a recorded proxy), EMBED (batched, resumable from the embedded count), ACTIVATE.
5. ACTIVATE is one transaction: lock the source, check it is not deleted and this version is still desired, check the generation is READY with all chunks embedded, upsert `active_indexes`, supersede the old generation, delete its embeddings (INV-4).
6. Errors: retryable ones (rate limit, transient provider, database or storage) back off for up to 5 attempts. Permanent ones (invalid document, unsupported, resource limit, empty extraction) fail at once with a plain message. Limits: 300 pages, 50 OCR pages, 5,000 CSV rows per source (D21).
7. Delete is a soft delete that removes the Source from retrieval in the same transaction (INV-14). A background purge removes blobs and rows later. The browser deletes sources and conversations with `DELETE` requests that outlive the page (`lib/delete-request.ts`), not with server actions, which run one after the other and are lost when the page is left. Until the server has confirmed it, the row stays and says "Removing".
8. `INGEST_ENGINE=python|legacy` selects the engine. The default is `legacy`.

## 5. Query path (Design §B4)

The path through `POST /api/py/retrieve` is:

1. One `REPEATABLE READ READ ONLY` transaction with `set_config('app.workspace_id', …, true)`.
2. Query embedding (query task format) while lexical search runs.
3. Dense top 40, either exact or `ann`. `auto` switches at 20,000 chunks (`AUTO_ANN_THRESHOLD`). `ann` can use an HNSW index, but was measured not to in any of 15 cases (see benchmarks/performance.md), and the index is gone (ADR-0013). Lexical search is Postgres FTS (`fts_en`, `fts_simple`).
4. RRF (k=60, ranks only, INV-10).
5. Voyage rerank of the top 20. On failure the fused order is used and the result is `degraded: rerank_unavailable`.
6. A text that the same document repeats under the same heading is dropped. The same words in another document stay.
7. Section expansion and a 6,000-token packer: the other passages of a section that was found are read too, each as an entry of its own (`retrieval/packing.py`).
8. Answerability gate.
9. Trace, candidates and evidence bundle are persisted.

Migration `0012` seeds five retrieval profiles, `dense-only`, `lexical-only`, `hybrid-rrf`, `dense-rerank` and `hybrid-rrf-rerank` (the "profiles A-E"). The strategies are `dense-exact`, `dense-ann`, `lexical-v1`, `legacy-dense`. `POST /compare` runs 2-5 profiles in one snapshot and reports rank movement.

Chat uses `RETRIEVAL_ENGINE=python|legacy` (default `legacy`, with no silent fallback). In `python` mode the model has one tool (retrieve) with a server-fixed scope and a 3-step cap. Each passage follows its label and stands between `<<<` and `>>>`; a `Source:` line above gives file, page and section (`formatEvidenceContext`, INV-13). Supermemory is off (D16).

## 6. Evidence and verification flow

1. The retriever issues labels `[E1]…` in order, unique per turn; the bundle stores quote, quote hash, version and page for each item.
2. The model cites labels. After streaming, `lib/chat-verify-stream.ts` splits the answer into claims (`lib/evidence/claims.ts`) and calls `/verify`.
3. `/verify` runs deterministic checks (label exists in this turn's bundle, version, quote hash/span) and, for cited claims, one bounded Gemini Flash call (at most 20 claims, 20 s timeout; extra claims, a timeout, a provider error or a missing key give `UNVERIFIED`).
4. Statuses: `VERIFIED` (only when deterministic checks pass AND the verdict is `SUPPORTED`, INV-9), `PARTIAL`, `UNSUPPORTED`, `UNCITED`, `INVALID_CITATION`, `UNVERIFIED`. The verifier sees the stored quote, which is exactly what the model read under that label.
5. Clicking a citation calls `/api/evidence/[id]` → `/evidence/open`, which re-checks workspace and deletion and returns the quote, page and bbox or row; the UI highlights it ("page unavailable" when unknown, "source deleted" when purged).
6. The answerability gate compares the reranker's top score with `tau`. For the default profile `hybrid-rrf-rerank`, `tau` is 0.654 (`tau_calibrated=True`), calibrated on the dev split with `scribe-eval calibrate-tau` (`benchmarks/m1-decision.md` section 5). Every other profile keeps the uncalibrated placeholder 0.0, which rejects nothing, and the UI labels it "gate uncalibrated".

## 7. Tenancy and RLS: current state

- Migration `0013` enables RLS (not FORCEd) on workspace tables, creates `scribe_app` (NOBYPASSRLS) and `scribe_definer`, and the `app_*` / `scribe_*` SECURITY DEFINER functions.
- Every query also filters by `workspace_id` explicitly, and Python sets `app.workspace_id` per transaction. Cross-tenant behavior is tested in SQL and for every route (`__tests__/security/`, `intelligence/tests/security/`).
- **FORCE RLS is deferred** (`drizzle/deferred/force_rls.sql`): the owner role still bypasses policies, so isolation for that role rests on application filters. Chat, file, ingestion, version and queue code use transaction-local `scoped()` statements (`lib/scoped.ts`), and two local real-login suites (`scripts/test-chat-rls.py` for TypeScript, `scripts/test-python-rls.py` for the Python service) cover them, including guessed ids from another workspace, revoked privileges and context cleanup on the same connection. Work that cannot run inside one workspace uses a separate owner connection (`adminSql`/`adminDb`, env `NEON_ADMIN_DATABASE_URL`, falling back to `NEON_DATABASE_URL`) and only the modules listed in `__tests__/security/db-boundary.test.ts` may import it: admin analytics, the admin migration route, eval queries, the admin backfill retry and the legacy-engine cron worker. Cross-workspace purge listing uses the existing `app_list_purgeable_sources` function. See `threat-model.md` R1/R2 and `archive/HANDOVER.md` §8. **The runtime role has not been switched or verified on Neon.**

Answer inspection uses the tool results attached to that message, including every search and its recorded query, ranks, stage timings and answerability result. `GET /api/retrieval-traces/[id]` calls Python `POST /retrieval/trace` with the dedicated `retrieval_trace_read` scope. Both boundaries enforce the authenticated workspace, bound candidate results to 100, omit document content and redact deleted/purged source identities. Stored creation time is not a retrieval snapshot cutoff. The current personal-workspace model authorizes trace reads by workspace; this is not a new chat-sharing permission model.

## 8. Deployment topology

The system runs as one Vercel Hobby project (300 s functions, 500 MB Python bundle, once-daily cron, non-commercial so `FEATURE_BILLING_ENABLED` stays off), with Neon Postgres and Vercel Blob. `vercel.json` has the two crons, the `/api/py/*` rewrite and the Python function config (`maxDuration` 300). Python dependencies for Vercel come from the root `requirements.txt`, which is kept in sync by hand with `intelligence/pyproject.toml`. If co-deployment fails, ADR-0002 prescribes a second Vercel project rooted at `intelligence/`. **Not verified on Vercel or Neon.**

For local and CI use there are `docker-compose.yml` (pgvector pg17 on port 54329), `npm run local` (the whole product with stand-ins for the hosted providers, see `local-journey.md`) and `.github/workflows/ci.yml` (jobs `node`, `python`, `e2e` and `retrieval-gate`; the gate is armed, see `release-rules.md`). The `e2e` job is new and has not run on GitHub yet.

## 9. ADR index (`docs/adr/`)

| ADR | Title |
|---|---|
| 0001 | Private Blob uploads with server-owned Source intake |
| 0002 | Python service runs inside the existing Vercel deployment |
| 0003 | Drizzle is the only migration owner |
| 0004 | Light parsers plus Gemini OCR |
| 0005 | Lexical search is Postgres FTS, not BM25 |
| 0006 | Reciprocal rank fusion plus Voyage rerank |
| 0007 | Personal workspaces enforced with Postgres RLS |
| 0008 | Evidence labels and claim verification |
| 0009 | Evaluation labels are independent of any index profile |
| 0010 | Ingestion as leased, resumable steps |
| 0011 | Source versions and index generations |
| 0012 | Deferred to P1/P2 |
| 0013 | No approximate vector index until a query uses it |

## 10. Limits and known gaps

- Hobby limits drive the design (Design §A2): resumable steps of at most 300 s, evaluation outside Vercel.
- Only active versions are searched (D22); no shared workspaces or roles; no OpenTelemetry; lexical search is Postgres FTS, not BM25 (ADR-0005).
- The default profile (`hybrid-rrf-rerank`) and `tau` were chosen on dev and validation (`benchmarks/m1-decision.md`; small n, not held-out). Held-out test-split results go in `benchmarks/final.md`, which is not measured yet.
- All 198 retained golden-set cases are marked human-reviewed (`validate --require-reviewed`; 80 dev, 38 validation, 80 test). The retrieval gate is armed on 2026-12-15 on the reviewed validation split (`hybrid-rrf-rerank`, tau 0.654; baseline Recall@5 1.000, MRR 0.958 over 36 answerable cases) (`release-rules.md`).
- Claim verification has only run against fakes or mock transports. Voyage reranking has run on the dev and validation splits (2026-12-12 to 12-15, free-tier key). Live Gemini was used for the Scribe 1.0 baseline and the preliminary profile A-C run (embeddings and OCR of the scanned PDF), on a local database, not Neon.
- Performance numbers are synthetic and come from one Mac. 100,000 chunks was not measured (`benchmarks/performance.md`).
- Security work was an engineering review with tests, not a penetration test. `threat-model.md` §6 lists 19 residual risks and their status.
