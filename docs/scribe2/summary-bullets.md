# Resume and summary bullets: measured or literal facts only

Every bullet below is one of three things: (a) a count taken from a command run on 2026-11-10 on the combined working tree described in `FINISH_PLAN.md`, (b) a literal fact visible in the repository, or (c) a figure copied from a committed result file, with its limits. Anything about quality, accuracy, latency against real providers, cost, or "improvement over Scribe 1.0" is **pending measurement** and has no number here. Do not add one until the matching command in `docs/scribe2/benchmarks/final.md` has been run on a reviewed golden set.

## Safe to use now

Counts (re-run to confirm before quoting; the commands are in the README):
- 2,464 Python tests pass, 3 skipped, against a local pgvector Postgres (`uv run pytest -q`, 2026-12-26; 94 test files; the Python code has not changed since).
- 884 TypeScript tests pass (vitest, 2026-12-26; 51 more skip in a plain `npm test` because they need a database, and pass when run with one; `scripts/test-chat-rls.py` runs 44 of them with a restricted login); `tsc --noEmit` and `eslint` report no errors.
- 29 browser tests pass in Chromium, Firefox, WebKit and on a phone screen, against the production build, the real Python service and a real Postgres (2026-12-26). The hosted providers are stand-ins in them, so they say nothing about the quality of answers.
- 98 commits between the pre-2.0 build `0edddb1` and the `main` commit this work started from (`git rev-list --count 0edddb1..655e157`; includes merge commits).

Built (literal repo facts):
- Python FastAPI retrieval and ingestion service with 10 endpoints, authenticated by audience-bound HS256 tokens that Next.js mints with a 60-second lifetime.
- Hybrid retrieval: dense search (an exact scan; an HNSW index was built, measured and removed, because no query used it and it made indexing 2 to 3 times slower, ADR-0013) plus Postgres full-text search, reciprocal rank fusion (k=60), a Voyage rerank adapter with a fake for tests, dedup, 6,000-token context packing, and five seeded retrieval profiles plus the `*-v2` variants. The default (and the profile the chat and the CI gate use) is `hybrid-rrf-rerank`, chosen on the dev and validation splits (`docs/scribe2/benchmarks/m1-decision.md`; small n, not held-out, and about half of the reranked rows in those runs had the reranker unavailable).
- Versioned sources with index generations and a single-transaction activation; leased, resumable ingestion steps with a retry taxonomy; soft delete that removes a source from search in the same transaction.
- Parsers for PDF, Markdown, TXT, DOCX and CSV with exact page, bounding box and row provenance; OCR path for scanned pages; parent/child chunker with source spans.
- Evidence labels `[E#]`, an answerability gate (threshold calibrated on dev: `tau` 0.654), and claim verification after the stream, with six statuses. "Verified" requires both deterministic checks and a verifier verdict.
- Postgres row-level-security policies, a NOBYPASSRLS application role and SECURITY DEFINER queue functions. The policies are not forced and the deployed runtime still connects as the table owner. The TypeScript chat, file, ingestion and version code and the Python endpoints pass cross-workspace tests as a real non-owner login locally (`scripts/test-chat-rls.py`, `scripts/test-python-rls.py`); not run on Neon.
- Evaluation toolkit: 24-document synthetic corpus, 198-case golden set across 10 categories (all 198 cases human-reviewed as of 2026-12-13; no machine-drafted unreviewed cases remain), metrics with paired bootstrap confidence intervals, answer-level scoring, run dashboard, 2-5 profile compare lab, CI regression gate (armed 2026-12-15 on the validation split), scaling harness.
- Security work: an adversarial-document suite, an IDOR sweep over every route and server action, a token-rejection matrix of about 550 parametrised cases, log-canary tests, and a written threat model with 19 documented residual risks. This was an engineering review with tests, not a penetration test.
- 13 architecture decision records, 27 SQL migrations (`0000`-`0026`), a documented 14-week milestone plan.

Measured, with limits (from `docs/scribe2/benchmarks/performance.md`, synthetic data, one Mac laptop, OrbStack Postgres 17 with pgvector 0.8.7, scales 1k/10k/30k chunks, 100k not measured, not Neon, not Vercel, not real embeddings):
- Exact dense search about 14 microseconds per eligible chunk, linear: p50 9.9 ms at 700 chunks, 79 ms at 7,000, 300 ms at 21,000.
- The shipped ANN query did not use the HNSW index in any of 15 measured cases. Forced HNSW was 3x to 3.4x faster than exact for a large workspace and slower for a small workspace in a large table.
- halfvec(1536) halves per-embedding storage (3,076 vs 6,148 bytes) with exact-halfvec vs exact-vector recall@10 of 0.999 to 1.0 on this synthetic data.

## Pending measurement (no numbers; do not invent)

| Claim one might want to make | What is needed | Status |
|---|---|---|
| Retrieval Recall@k / MRR / nDCG of Scribe 2.0 | Test-split run per `final.md`, after a clean (non-degraded) rerank re-run | dev and validation only, not held-out (`m1-decision.md`); test split not scored, so nothing here is quotable as a result |
| Improvement over Scribe 1.0 (any percentage) | Live 1.0 baseline (`baseline-1.0-howto.md`), then paired bootstrap | not yet measured |
| Citation precision, groundedness, abstention quality | `scribe-eval answer` on a reviewed set with real providers | not yet measured |
| Claim-verification accuracy (false-VERIFIED rate) | `scribe-eval judge-sheet` and 60 human labels | not yet measured |
| End-to-end latency, cost per query | Run against Gemini, Voyage and Neon | not yet measured |
| Behaviour at 100,000 chunks | Re-run `scribe-perf` with at least 8 GB free disk | not yet measured |
| Production readiness on Vercel Hobby | Preview deploy per `T02-verification.md` | not yet verified |
| Regression-gate protection | Arm the gate (`release-rules.md`) | armed 2026-12-15; make the check required in branch protection |
