# Scribe 2.0 release checklist

Use this list for the remaining owner work. Keep secrets, private hostnames, session cookies and user documents out of release notes. Record the tested commit, environment, date and outcome for each stage. No live rollout is implied by a passing local test.

## Before opening Preview

1. [ ] Confirm Preview and Production have **different** database endpoints and separate test storage. Keep production auto-assignment paused. Verify the live commit and migration journal before relying on the historical deployment names in the [runbook](runbook-promote-rollback.md).
2. [ ] Review the release branch and run CI on the selected commit. Check the Node, Python and retrieval jobs, including the uploaded gate verdict. The existing validation baseline excludes OCR for the scanned facility notice. Recheck that the three jobs remain required on main, and make the new `e2e` job required once it has passed on GitHub.
3. [ ] Repeat the [1.0 baseline](benchmarks/baseline-1.0-howto.md) on reviewed labels in a disposable database. Use Node 18 for the legacy PDF script and Node 22 for the application. Check the ledger before any provider calls. Keep the combined evaluation within the existing $10 limit.
4. [ ] Follow the [final report](benchmarks/final.md) preconditions. Complete missing standalone lexical comparisons on dev and validation if reporting them. Freeze the selected configuration before running the held-out milestone once. Preserve the lock, run IDs and raw results. Resume interrupted work with the same milestone ID. Label 60 blinded answers for judge agreement or mark it unmeasured. Include five failures and limitations. Remove temporary credentials.
5. [ ] Complete phases 1–11 of the [Neon rehearsal](neon-rehearsal.md) on a disposable branch. Verify migrations 0008–0026 twice, schema diff, journal, ownership, backfill repeatability, rollback build and restore. Record the go/no-go decision. Never use the local schema reset script on a shared database.

## Isolated Preview

6. [ ] Verify Clerk development login, Blob, Gemini, Voyage, internal and cron secrets. Test both Python engines and the restricted database role. Keep billing and Supermemory off by default. Use test-mode accounts for optional integrations.
7. [ ] Set SCRIBE_NONCE_PREVIEW=true for a Vercel Preview build and redeploy. This opts into dynamic rendering and request-specific report-only script nonces. Check a full page reload, theme initialization, authentication, upload, file viewer and sandbox checkout for console violations. Check different nonces across reloads. Resolve violations and validate caching before considering enforcement in a separate release.
8. [ ] Run [deployment checks](T02-verification.md) and the [lifecycle smoke](runbook-promote-rollback.md). Confirm v1 and v2 cite their own passages, deleted evidence is withheld and no production data changes. Check answers after reload, contradictory claims, missing support and scanned PDFs. Test keyboard navigation and a narrow viewport. Record unexpected skips as unresolved.
9. [ ] Interrupt a worker, retry a failed reindex, replay a completion callback and check purge. Confirm the prior index remains usable, usage is counted once and retries recover. Repeat the existing isolation tests with restricted roles. Rehearse forced RLS on the isolated branch before adopting it.

## Production and portfolio

10. [ ] Follow [promotion steps 3–6](runbook-promote-rollback.md) in order. Record the rollback URL, restore point and time, migration timings, postchecks, journal and backfill counts. Keep both engines on legacy initially. Stop and follow rollback instructions on failed checks.
11. [ ] After stability checks, switch ingestion and retrieval to `python` **together**, following [runbook step 7](runbook-promote-rollback.md); the app refuses to start when the two flags differ. Rebuild the index for existing Sources immediately, then validate both new and existing documents. Record the deployed commit, flags and role. Check failures, queue age, purge, cost, latency, alerts and backup retention. Confirm compatibility before forcing RLS.
12. [ ] Record the [authenticated demo](demo-script.md) with fixtures. Link the running site, dated recording, tested commit and [measured results](benchmarks/final.md) from the README. Keep the note that the recording in the README was made locally with stand-in models. Review the [architecture](ARCHITECTURE.md) and explain the selection rule, isolation boundaries and rollback trade-offs using real results.
13. [ ] Retire unused temporary branches after the recovery window. Keep commercial billing and the [user study](user-study-protocol.md) separate from the portfolio release.

## How to interpret the new diagnostics

The snapshot timestamp comes from PostgreSQL's first statement inside the repeatable-read transaction. It identifies when the snapshot was acquired to statement precision. It cannot reconstruct the exact transaction visibility set. Verification duration covers workspace and evidence checks plus the verifier call, excluding persistence, transport and rendering. The verifier can distinguish a claim contradicted by evidence from conflicting passages. Both outcomes remain unsupported. The labels are model assessments, so open the passages to check them. Older answers may have no recorded details.

## Local release evidence, December 26, 2026

Everything ran on one Mac against the [local stack](local-journey.md): production build, Python service and Postgres 17 are real; Clerk, Blob, Gemini and Voyage are stand-ins. Nothing here is a statement about a deployment or about the quality of answers.

- Lint and types without errors. 884 web tests passed. The 51 that skip without a database passed in their own runs, 44 of them signed in with the restricted role.
- 29 browser tests passed in Chromium, Firefox, WebKit and on a phone screen, among them automatic accessibility checks of the public pages and the workspace.
- Smoke script with `--lifecycle`: 12 of 12 steps with the Python engine; 7 passed and 5 skipped with the legacy engine, which has no stored passages and no versions.
- Python suite with a database: 2,464 passed, 3 skipped. As the restricted login: 166 passed. The Python function is about 101.5 MB of the 500 MB allowed.
- The hand-written migrations 0010 to 0026 applied twice under an owner without superuser rights.
- Cached validation replay: Recall@5 1.0000 and MRR 0.9583 over 36 answerable cases, as in the baseline, zero cross-workspace hits and zero missed abstentions on two unanswerable cases. No held-out measurement and no live provider was used.

## Local release evidence, December 20, 2026

- Clean export with Node 22, npm 10 and Python 3.12. The offline installs, lint, type check, 546 web tests and Preview-mode build passed. The default production build also passed. The 31 database-dependent web tests ran separately against disposable databases, including 24 restricted-login cases. The legacy integration used fake embeddings and the Node 18 baseline runner.
- Local PostgreSQL 17 with pgvector 0.8.6. Migrations applied twice under a non-superuser owner. The Python suite had 2,324 passes, two skips (pre-arming behavior and optional Tesseract) and one expected failure for the original 1.0 queue statement. Use the compatible 1.0.1 rollback build after migration. The restricted-login Python run passed 155 tests. After the final change to verification write ordering, all 24 verification integration tests passed again.
- The reviewed set validated with 198 cases. Cached validation replay passed with Recall@5 1.0000 and MRR 0.9583 over 36 answerable cases, zero cross-workspace hits and zero missed abstentions on two unanswerable cases. The scanned PDF remained unindexed as expected. No held-out measurement or live provider validation was performed.
