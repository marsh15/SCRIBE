# Runbook: promote Scribe 2.0 to production, and roll back

**Cutover pending.** The production domain was verified on December 2, 2026. Vercel has separate internal service secrets for Preview and Production and a cron secret for both environments. Run the migration and cutover commands one step at a time. After each step there is a **STOP: verify** line. Do not start the next step until its check holds. If a check fails, jump to "Rollback".

This runbook is the sequencing layer over [neon-rehearsal.md](neon-rehearsal.md) (the details, the scripts and the expected outputs of phases 1-12) and [T02-verification.md](T02-verification.md) (the preview checks). Read those first.

> **LOUD WARNING: Preview and Production share `NEON_DATABASE_URL` today.** Any branch preview, including a preview of a pull request, runs against the **production database**. Until step 1 is done, do not open a preview, do not run `scripts/smoke.ts --lifecycle` against one, and do not merge anything that runs migrations. A preview of 2.0 code on the production database is exactly how the 2026-10-12 incident happened (migrations 0008+ never ran; "relation workspaces does not exist").

## Facts to have in front of you

| Item | Value |
|---|---|
| Production domain | `scribe-marsh.vercel.app`, serving the pre-2.0 build `scribe-9wz4vw60w` (commit `0edddb1`). Auto-assign of production is paused. |
| Rollback build (1.0.1) | branch `rollback/1.0-compat`, commit `baa1634`. Works on the migrated schema only because migration 0020 is applied. |
| Migrations to run on production | 0008 through 0026, in journal order, by `scripts/neon-rehearsal/apply.sh` (never `scripts/apply-migrations.sh`, which starts with `DROP SCHEMA public CASCADE`). |
| Crons to avoid | 00:00 and 01:00 UTC (05:30 and 06:30 IST). |
| Flags at cutover | `INGEST_ENGINE=legacy`, `RETRIEVAL_ENGINE=legacy`, `FEATURE_BILLING_ENABLED` off. Flip both to `python` together later, preview first (step 7). |

## Gate: do not start until all are true

- [ ] The rehearsal on a Neon branch copy passed end to end (neon-rehearsal.md phases 1-11) and its results table is filled with a written Go decision.
- [ ] `INTERNAL_SERVICE_SECRET` and `CRON_SECRET` exist in Vercel for Preview and Production. Configure `VOYAGE_API_KEY` before the Python retrieval smoke test.
- [ ] Preview has its own database and Blob store (step 1).
- [ ] The preview smoke script passed (step 2).
- [ ] You know the Neon history-retention window (Neon console, Settings -> Postgres). Restoring to `$T0` is only possible inside it. The Free plan keeps **6 hours**, capped at 1 GB of changes, so decide go or rollback within that time.

## Step 1. Give Preview its own database and file storage

**Look first.** In Vercel -> Project -> Settings -> Environment Variables, note which environments `NEON_DATABASE_URL`, `DATABASE_URL`, `BLOB_READ_WRITE_TOKEN` and the Clerk keys cover. The Python service reads `DATABASE_URL` before `NEON_DATABASE_URL`, so a Preview `DATABASE_URL` that points at production defeats this step. If the Neon integration manages the variable, find out how it sets Preview before editing it.

**Create the branch without user data.** `--schema-only` copies production's tables but no rows, so preview links never expose real documents. (The rehearsal is different: it needs a full copy.) If Neon refuses because of a plan limit, stop; do not upgrade.

```bash
npx neonctl@latest branches create --project-id "$NEON_PROJECT" --parent <prod branch> --name preview-scribe2 --schema-only
export PROD_HOST='<prod ep- host>'
read -rs PREVIEW_URL; export PREVIEW_URL     # paste the new branch's DIRECT (non -pooler) URL; nothing is shown
host=$(printf '%s' "$PREVIEW_URL" | sed -E 's#^[a-z]+://([^@]*@)?([^/:?]+).*#\2#'); echo "$host"   # must not be the production host
CONFIRM_HOST="$host" scripts/neon-rehearsal/apply.sh "$PREVIEW_URL"
```

Go on only if it printed `all 19 files applied`. `--register-journal` does not check that the migrations ran, so running it after a failure would record them as applied.

```bash
psql "$PREVIEW_URL" -X -f scripts/neon-rehearsal/postcheck.sql      # sections 1-6b meet their EXPECT lines; user counts are 0
CONFIRM_HOST="$host" scripts/neon-rehearsal/apply.sh "$PREVIEW_URL" --register-journal
```

**Set the Preview variables.** Leave every Production value untouched. Where one entry covers both environments, take Preview off that entry (do not delete it), then add a Preview-only one.

```text
NEON_DATABASE_URL      (Preview only)  = the new branch's POOLED URL
DATABASE_URL           no Preview value, or the same branch
BLOB_READ_WRITE_TOKEN  (Preview only)  = the token of a separate Blob store (Preview code can delete files)
Clerk keys             (Preview only)  = development keys (pk_test_..., sk_test_...)
INGEST_ENGINE, RETRIEVAL_ENGINE        = legacy for now; both change together in step 2
```

Redeploy a preview: variables only reach new deployments. **Older preview deployments keep the old database and Blob token**, so do not open them.

**STOP: verify.** In Vercel, the Preview and Production database hosts (`ep-...`) and Blob tokens differ. `/api/health` on the new preview says `"db":"connected"`; that only proves *a* database answers, so also sign in with a test account, send one chat message, and check that it landed in the new branch:

```bash
psql "$PREVIEW_URL" -X -c "select (select count(*) from workspaces) as workspaces, (select count(*) from chats) as chats"   # both at least 1
```

If the hosts match or the counts stay 0, stop and do not open more previews.

## Step 2. Preview smoke (ingest, retrieve, cite, update, delete)

Set `INGEST_ENGINE=python`, `RETRIEVAL_ENGINE=python` and `INTERNAL_SERVICE_SECRET` for Preview only. Sign in on the preview with a Clerk **development** user and read the ID of the session in the browser console: `Clerk.session.id` (it starts with `sess_`). Then, with the two secrets only in the shell (never in a file or a chat):

```bash
export CLERK_SECRET_KEY='sk_test_...'              # of the development instance, the one that Preview uses
export VERCEL_AUTOMATION_BYPASS_SECRET='...'      # if the preview is behind deployment protection
npx tsx scripts/smoke.ts --base-url https://<preview-host> --session sess_... --lifecycle --attempts 40 --wait-ms 4000
unset CLERK_SECRET_KEY VERCEL_AUTOMATION_BYPASS_SECRET
```

The script asks Clerk for a new token before each request, because a Clerk token lives for 60 seconds and the run takes longer. A copied `__session` cookie does not work: Clerk accepts it only together with the other cookies of the browser. At most 15 questions a minute are allowed; the script waits when it reaches that limit.

It walks: health, the Python auth guard, upload, ask with a citation, open the citation, upload version 2 and see the new value cited at version 2, delete, and see the citation withheld and the answers stop citing the Source. `SKIP` lines are **not** passes (the update steps skip when the deployment is not on the Python engine).

Also run the manual parts of [T02-verification.md](T02-verification.md) steps 1-10 once (Python co-deploys, bypass header, token expiry, five health calls in a row, cron still listed).

**STOP: verify.** Every smoke line says `PASS`; none says `FAIL`; if any says `SKIP`, you have decided in writing that this is acceptable. Production rows are untouched (check the row count of `files` on production did not change).

## Step 3. Prepare the rollback build (no traffic)

```bash
git worktree list                           # is rollback/1.0-compat already checked out somewhere?
git worktree add ../scribe-1.0.1 rollback/1.0-compat   # only if it is not; otherwise use the listed folder below
cd ../scribe-1.0.1 && npm ci
git log --oneline -1                        # must be baa1634
vercel link --project scribe                # a new worktree is not linked; without this, deploy may offer to create a new project
vercel deploy --prod --skip-domain          # builds a production-target deployment WITHOUT assigning the domain
```

Write the printed deployment URL next to the 2.0 one in your notes. It is harmless against the unmigrated production database and serves no traffic until promoted.

**STOP: verify.** `vercel ls` shows the new deployment as Production-target but **not** attached to `scribe-marsh.vercel.app`; the domain still serves `scribe-9wz4vw60w`.

## Step 4. Restore point

```bash
npx neonctl@latest branches create --project-id "$NEON_PROJECT" --parent <prod branch> --name "pre-scribe2-$(date +%Y%m%d)"
export T0=$(date -u +%Y-%m-%dT%H:%M:%SZ); echo "$T0"
```

**STOP: verify.** The branch exists in the Neon console; `$T0` is recorded; you are inside the history-retention window for `$T0`; it is not within 10 minutes of 00:00 or 01:00 UTC.

## Step 5. Migrate and promote, back to back

The window between migration 0008 committing and 0020 committing is the only time the running 1.0 build cannot create files, chats or traces. Keep it short: have the promote command typed and ready before you start.

```bash
# in the 2.0 checkout, on the commit you rehearsed
node scripts/neon-rehearsal/check-journal.mjs .                           # offline; must report no problems
psql "$PROD_URL" -X -f scripts/neon-rehearsal/precheck.sql | tee precheck-prod.txt   # compare with the branch rehearsal
PROD_HOST="<prod ep- host>" ALLOW_PROD=1 CONFIRM_HOST="<prod ep- host>" scripts/neon-rehearsal/apply.sh "$PROD_URL"   # PROD_URL = the DIRECT (non -pooler) URL
vercel promote <2.0 deployment url>                                       # immediately after apply.sh prints "all 19 files applied"
```

If `apply.sh` fails on a file, do **not** debug live. Files 0008-0013 failing leaves 1.0 broken: go straight to Rollback (code-only is not enough, see below). If 0013 committed and the failure is in 0014-0019, applying 0020 alone revives 1.0 (command in neon-rehearsal.md phase 12 step 3); still roll back or fix on a branch. If 0021 or 0024 failed, do **not** promote 2.0 (chat, compare and uploads need the `rate_limits` table of 0021; indexing and the source list need the column of 0024): use Rollback A, which keeps the data. If only 0022, 0023, 0025 or 0026 failed, 2.0 can still be promoted: 0022 adds two indexes that make reads faster, without 0023 a new version whose upload finishes late can replace a newer one, without 0025 indexing a large file is slow in a workspace that the table statistics do not know yet, and without 0026 storing embeddings is slower than it has to be. Fix it on a branch and apply it later.

**STOP: verify (within 2 minutes).**

```bash
psql "$PROD_URL" -X -f scripts/neon-rehearsal/postcheck.sql | tee postcheck-prod.txt   # every section meets its EXPECT line
curl -s https://scribe-marsh.vercel.app/api/health                        # "ok":true and "db":"connected"
```

then in a browser: sign in, open an existing chat, ask a question, open `/upload`. Existing chats and files must be visible (they were backfilled into each user's personal workspace). Any database error in the Vercel runtime logs: Rollback now.

## Step 6. Journal, backfill, smoke on production

```bash
PROD_HOST="<prod ep- host>" ALLOW_PROD=1 CONFIRM_HOST="<prod ep- host>" scripts/neon-rehearsal/apply.sh "$PROD_URL" --register-journal
NEON_DATABASE_URL="$PROD_URL" npx --yes tsx scripts/backfill-legacy-generations.ts --dry-run
NEON_DATABASE_URL="$PROD_URL" npx --yes tsx scripts/backfill-legacy-generations.ts
NEON_DATABASE_URL="$PROD_URL" npx --yes tsx scripts/backfill-legacy-generations.ts      # second run must report 0 files
psql "$PROD_URL" -X -f scripts/neon-rehearsal/postcheck.sql                              # section 7 now passes too
# optional: names for the comparison profiles in retrieval traces (0012 seeds the one the app serves); inserts, never changes
(cd intelligence && DATABASE_URL_OWNER="$PROD_URL" uv run python -m scribe_intel.retrieval.seed_cli)
```

**STOP: verify.** The second backfill run reports `filesSeen 0`; postcheck section 7 shows 0 `without_version` and 0 `without_active_legacy_index` for ready files. Then check the running app, which is still on the legacy engine, with an account of your own: add a small text file, ask for something that only it says, open the link in the answer, delete the file. The smoke script can do the first part without `--lifecycle`, as in step 2 but with the secret key of the production instance; there the step "open returned citation" is a `SKIP`, because the legacy engine stores no passages, and `scribe-smoke.txt` has to be deleted by hand.

## Step 7. Engines (one switch, both flags together)

Each engine writes an index only its own search reads: legacy ingestion fills `documents`, Python ingestion fills `structural-v1`. A mixed pair would mark uploads ready and never find them in chat, so the app refuses to start unless `INGEST_ENGINE` equals `RETRIEVAL_ENGINE` (and, for `python`, `INTERNAL_SERVICE_SECRET` is set). Existing Sources have no `structural-v1` index until part 3 builds it. **Between parts 2 and 3 they cannot be searched**, so use a quiet window and run the parts back to back.

Prerequisites: the golden-set review and the lexical evaluation in `benchmarks/m1-decision.md` are done (the answers change), and `VOYAGE_API_KEY` is set.

1. **Preview.** Set both flags to `python`, repeat the lifecycle smoke, then run part 3 against the preview database and note how long it takes. That is the length of the production window.
2. **Production.** Set both flags to `python` and redeploy once. From here a code-only rollback is no longer clean (limit b below).
3. **Build the new index for existing Sources, immediately.** Do not queue these jobs while the flags are still `legacy`: the legacy worker would claim them.

   ```bash
   (cd intelligence && uv run python -m scribe_ingest.upgrade --database-url "$PROD_URL" backfill --dry-run)
   (cd intelligence && uv run python -m scribe_ingest.upgrade --database-url "$PROD_URL" backfill)
   curl -fsS -X POST -H "Authorization: Bearer $CRON_SECRET" https://<host>/api/internal/ingest/tick   # starts the chain
   (cd intelligence && uv run python -m scribe_ingest.upgrade --database-url "$PROD_URL" progress)     # repeat until nothing is building
   ```

**STOP: verify.** `progress` shows no `pending`, `building` or `stalled`; Sources listed as `no_blob` or `reupload` stay unsearchable until their owner uploads the file again. Smoke passes; the Vercel logs show no `ingest step failed`; the daily sweep route answers 200.

To go back, set both flags to `legacy` together. Sources uploaded while on `python` have no `documents` rows and will not be found until re-uploaded.

## Rollback

Choose by what went wrong.

**A. 2.0 misbehaves, data is fine (code-only, keeps data).** Needs 0020 applied.

```bash
vercel promote <1.0.1 deployment url from step 3>
```

Limits: (a) 1.0 ignores `files.deleted_at`, so Sources soft-deleted under 2.0 reappear until purged; (b) Sources ingested by the Python engine have no `documents` rows, so 1.0 cannot search them (clean only while 2.0 ran with `INGEST_ENGINE=legacy`); (c) the old `scribe-9wz4vw60w` cannot accept uploads on the migrated schema, so promote it only as a last resort; (d) keep 0020 applied for as long as 1.0.1 is a rollback target.

**STOP: verify.** Sign in, create a chat, ask a question, upload a small file; the file leaves `uploading`.

**B. A migration failed or data is damaged (loses data written after `T0`).**

```bash
vercel promote scribe-9wz4vw60w
npx neonctl@latest branches restore <prod branch> "^self@$T0" --project-id "$NEON_PROJECT" --preserve-under-name "prod-before-restore"
psql "$PROD_URL" -X -f scripts/neon-rehearsal/precheck.sql     # section 4 shows no 2.0 objects again
```

If `T0` is outside the retention window, restore from the step 4 branch instead of the `^self@$T0` command:

```bash
npx neonctl@latest branches restore <prod branch> "pre-scribe2-<date>" --project-id "$NEON_PROJECT" --preserve-under-name "prod-before-restore"
```

What a restore does to the branches (Neon docs, not rehearsed on production):

- Every child branch of production moves under `prod-before-restore`, which cannot be deleted while it has children.
- The fallback command also makes production a **child** of `pre-scribe2-<date>`. Scheduled backups on production may stop, and `pre-scribe2-<date>` cannot be deleted while production depends on it. Restoring to `^self@$T0` avoids this, so prefer it while it is possible.

**STOP: verify** that sign-in, chats and files work on the old build, and tell affected users that anything written after `T0` is gone.

## After it is stable

Delete the rehearsal and preview branches you no longer need (`neonctl branches delete`), keep `pre-scribe2-<date>` until you are sure you will not roll back (once `T0` leaves the retention window it is the only way back to the old data), record the actual deployment SHA, flags, role and migration journal in the release record linked from `completion-plan.md`, and fill the results table in neon-rehearsal.md phase 11.
