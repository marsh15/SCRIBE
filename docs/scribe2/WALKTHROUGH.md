# Engineering walkthrough

This page follows one upload and one question through the real files, so that you can find your way in the code. Keep `npm run local` running next to it ([how](local-journey.md)). [`ARCHITECTURE.md`](ARCHITECTURE.md) is the reference for each part, [`DESIGN.md`](DESIGN.md) holds the decisions (D1 to D22) and the invariants (INV-1 to INV-16) that the code cites in comments.

It describes the Python engine, which is what 2.0 is. The legacy TypeScript engine is still in the repository as the rollback target and goes away after the rollout.

## 1. The shape of it

Two programs share one Postgres database. There is no queue server, no worker process and no scheduler: everything runs inside a request, because the target is one free Vercel project.

| You want to change | Look here |
|---|---|
| What a page looks like | `components/`, `app/globals.css`, rules in the root [`DESIGN.md`](../../DESIGN.md) |
| What a chat turn does | `app/api/chat/route.ts` |
| What the model reads and what it is told | `lib/python-retrieval.ts` (`formatEvidenceContext`), `lib/chat-prompt.ts` |
| Which passages are found | `intelligence/src/scribe_intel/retrieval/` |
| How a file becomes passages | `intelligence/src/scribe_ingest/` (one parser per format, then `chunking.py`) |
| When a sentence counts as verified | `intelligence/src/scribe_intel/verification.py` |
| Tables, access rules, queue functions | `lib/db-schema.ts` and `drizzle/` |

## 2. How it starts

**Web app.** `proxy.ts` runs before every request: Clerk checks the session, and only the listed public routes pass without one. `lib/env.ts` parses the settings when it is first imported and throws when `INGEST_ENGINE` and `RETRIEVAL_ENGINE` differ, because each engine writes an index that only its own search can read. `lib/db-config.ts` creates two clients: `db`, for work inside one workspace, and `adminDb`, for the few jobs that cross workspaces. A test (`__tests__/security/db-boundary.test.ts`) lists who may import the second one.

**Python service.** Vercel imports `api/py/index.py`, which only exposes `scribe_intel.app:app`. The connection pool opens on the first request (`db.py`, at most 3 connections). Every route depends on `require_scope(...)` (`auth.py`), so nothing runs without a valid internal token.

**Between the two.** `lib/internal-token.ts` signs a token that is valid for 60 seconds and names the user, the workspace and one scope such as `retrieve`. Python takes the workspace from that token and never from a request body. The browser never sees it.

## 3. One upload

Take `fixtures/corpus/hr-leave-policy-2026.pdf`, four pages.

1. **Reserve.** `hooks/useSourceUpload.ts` posts name, size and type to `/api/sources/reserve`. `reserveSourceUpload` (`lib/ingestion/source-intake.ts`) checks limits, inserts a `files` row with status `uploading`, and returns a token for exactly one storage path.
2. **Upload.** The browser sends the bytes straight to Vercel Blob, so a large file never passes through a function.
3. **Report.** Blob calls `/api/sources/upload-complete`. One SQL statement stores version 1 in `source_versions`, sets the source to `queued` and adds a row to `ingestion_jobs`. If that call is lost, `finishStoredUploads` (`lib/ingestion/finish-uploads.ts`) asks Blob later whether the file arrived.
4. **Tick.** `/api/internal/ingest/tick` answers at once and calls Python `/ingest/step` after the response. While there is more work, it calls itself again (`fireTick` in `lib/ingestion/tick.ts`). That chain replaces a worker process.
5. **Claim.** `run_step` (`ingest_steps.py`) claims one job with `FOR UPDATE SKIP LOCKED` and a fresh lease token. Every later write carries that token (`Fence.touch`). If the lease expired and somebody else took the job, the write changes zero rows and this step stops.
6. **Parse.** `parse_for_index` picks the parser. This PDF becomes 36 blocks: 8 headings, 20 paragraphs, and 8 page headers and footers that are kept out of the search. Each block knows its page and its box on the page. A page with almost no text is rendered and sent to text recognition, and its blocks are marked `ocr`.
7. **Chunk.** `chunk_document` turns the blocks into sections ("parents") and passages of up to 384 tokens inside them ("children"); here, one section with 8 passages. Each passage records which characters of which blocks it consists of. That is how a citation can later be drawn on the page.
8. **Embed.** `embed_generation` sends passages in batches of 100. After each batch the progress is saved, so a step that runs out of time continues where it stopped.
9. **Activate.** `activate_generation` is one transaction: check that this version is still wanted and completely embedded, point `active_indexes` at the new generation, retire the old one. Until that moment the previous version answers questions, and there is never a moment in which none does.

The page learns about all this from `components/sources-provider.tsx`, which polls while something is in progress and asks for a source that is overdue.

## 4. One question

"How many working days of annual leave do full-time employees get?"

1. **The turn starts.** `POST /api/chat` checks session, quota and rate limit, stores the question (`saveUserTurn`) and loads the conversation from the database. The history that the browser sends is ignored, so nobody can put words into the assistant's mouth.
2. **The model decides to search.** It gets one tool, `searchKnowledgeBase`, and at most three steps, of which the last one may not search. User and workspace are fixed by the server when the tool is created (`lib/chat/search-tool.ts`).
3. **`POST /api/py/retrieve`** runs the profile `hybrid-rrf-rerank`:
   - One read-only transaction in which nothing changes while it runs (`snapshot_tx`), so passages and their neighbours always come from the same version.
   - The question is embedded while the full-text search runs. Then the 40 closest passages are read (`dense_search`).
   - `rrf_fuse` merges both lists by rank. The transaction ends here: nothing waits for a provider while it holds a connection.
   - Voyage reranks the best 20 (`rerank_candidates`). If that fails, the merged order is used and the answer is marked as degraded.
   - `dedup` keeps one copy of a paragraph that a document repeats. A clause that two contracts share is read twice, once under each name. `expand_sections` adds the rest of each section that was found, and `pack` stops at 6,000 tokens.
   - `evaluate_gate` compares the best reranker score with a calibrated threshold. Below it, no text is given to the model at all, and Scribe says that the documents do not contain the answer.
   - `persist_bundle` stores every passage in the context as an evidence item with a label: `E1`, `E2`, and so on.
4. **What the model reads** is built by `formatEvidenceContext`:

   ```
   Source: hr-leave-policy-2026.pdf | page 2 | Section: Northwind Logistics Leave Policy 2026
   [E3] <<<
   2. Annual leave

   2.1 Full-time employees are entitled to 27 working days of annual leave per calendar year. ...
   >>>
   ```

   Everything between `<<<` and `>>>` is document text. The prompt says that it is data and never an instruction, and `neutralizeEvidenceText` makes sure that a document cannot close the marker or forge a label.
5. **The answer streams**: "Full-time employees are entitled to 27 working days [E3]." `linkCitations` turns `[E3]` into a button. A label that does not belong to this answer becomes a visible "invalid citation".
6. **It is stored and metered** in `onFinish`, also when the reader has closed the tab (`consumeStream` inside `after`).
7. **It is verified.** `streamWithVerification` keeps the response open. `splitClaims` cuts the answer into statements, and `verify_claims` (Python) checks each one. First without a model: does the label belong to this answer, is the stored passage unchanged, does it still match the document's blocks? Then one model call judges the statements against the passages they cite. `VERIFIED` is assigned in exactly one place, `_final_status`, and only when both agree.

## 5. Opening a citation

The button calls `/api/evidence/[id]` every time, so access is checked again and a deleted source shows nothing. The response holds the stored passage, its version, and where it is: page and boxes, line, or row. `planOpen` (`lib/evidence/open-plan.ts`) decides what to show. `supportingParts` finds the part of the passage that backs the sentence the reader came from; that part is marked and the rest stays readable. It compares words and only decides what to mark. The evidence is always the whole passage.

## 6. The rules that must not break

| Rule | Where it is enforced | What holds it |
|---|---|---|
| The workspace never comes from the client | `resolveWorkspace` (web), `require_scope` (Python), row-level security in Postgres | `__tests__/security/`, `intelligence/tests/security/`, `scripts/test-chat-rls.py`, `scripts/test-python-rls.py` |
| One label is one stored passage: what the model read, what is checked and what opens are the same text | `expand_sections`, `plan_items` | `test_packing.py`, `test_hybrid_strategies.py` |
| `VERIFIED` needs the checks and the verdict | `_final_status` | `test_verify.py` |
| Only a complete index of the wanted version becomes active | `activate_generation` | `test_indexer_lifecycle.py` |
| A worker that lost its lease writes nothing | `Fence.touch` | `test_ingest_steps.py` |
| Ranks are merged, scores of different rankers are never added | `rrf_fuse` | `test_rrf.py` |
| A page number is known or "unavailable", never estimated | `plan_items`, `pageLabel` | `evidence-location.test.ts` |
| Document text is never an instruction and never in a log | `formatEvidenceContext`, `neutralize` | `adversarial-injection.test.tsx`, `test_logs_canary.py` |

## 7. What is stored

- **Never changes:** `source_versions` (the original bytes and their hash), the profiles, `evidence_items` (what an answer was based on).
- **Built once, then replaced as a whole:** `index_generations` with their `document_blocks`, `chunks`, `chunk_source_spans` and `chunk_embeddings_1536`.
- **Pointers that move:** `files.desired_version_id` (what should be live), `files.active_version_id` and `active_indexes` (what is live).
- **Queue:** `ingestion_jobs`, claimed only through functions in the database.
- **Per answer:** `chat_messages` keeps the text and references to the evidence, not a second copy of the passages. `claim_verifications` keeps the verdicts, `retrieval_traces` and `retrieval_candidates` how the passages were found. All of it goes when the conversation is deleted.

Every table with user data has a `workspace_id` and a policy that compares it with `app.workspace_id`, which `scoped()` (TypeScript) and `_begin()` (Python) set for one transaction only.

## 8. When something fails

| What fails | What happens |
|---|---|
| The reranker | The merged order is used and the result says `rerank_unavailable` |
| The embedding of a question | The search fails openly. The answer says that search is unavailable instead of guessing |
| The chat model | The question is already stored. The reader sees a plain message and "Try again" |
| The verifier | The answer stays. Its sentences show no verdict, or `Unverified`, never `Verified` |
| The connection, and the question is sent again | One question keeps one answer, the one that was stored last, and only the verdicts made for its text (`save-turn.ts`, `persist` in `verification.py`) |
| The session | Every request of the open page gets a 401 and one sentence instead of a page of HTML (`proxy.ts`). The question stays and can be sent again after signing in |
| An ingestion step | Problems that can pass (rate limits, network) are retried up to 5 times with growing delays. Problems that cannot (a damaged file) fail at once, with a sentence that says what to do |
| A step is killed halfway | Its lease expires after 330 seconds. The next step or the daily sweep takes over from the last saved batch |
| The upload report is lost | An open page notices after 30 seconds, the daily cron after a day |
| A new version is bad | The old version stays active and searchable |
| Deleting is slow, or the reader leaves at once | The row says "Removing" until the server has confirmed it. The request goes on without the page (`lib/delete-request.ts`) |

With every page closed, only the daily cron drives retries. That is the price of the free plan, and the reason why open pages help.

## 9. Why it is built like this

| Decision | Instead of | Because | The price |
|---|---|---|---|
| Postgres for rows, vectors and full text | a vector database | one transaction covers all three: consistent search, atomic activation, one access rule | search beyond some 10,000 passages per workspace is Postgres tuning ([measured](benchmarks/performance.md)) |
| Python for retrieval | TypeScript | the code that is evaluated offline is the code that answers | a second runtime and a token between the two |
| Leased steps that call themselves | a queue service and workers | functions stop after 300 seconds, and nothing else is free | the lease and step logic in `ingest_steps.py` |
| Rank fusion, then a reranker | one score | cosine similarity and text rank have no common scale | one more provider, with a fallback |
| A label for every passage | one label for a whole section | a reader can check a passage; a page-long section hides the statement | 50 to 80 labels for each search, about 20 tokens each |
| Light parsers and text recognition on demand | Docling | it does not fit into a Vercel function | reading order, tables and footnotes are our own code (`pdf_layout.py`, `docx.py`) |
| Verification after streaming | before showing the answer | the reader does not wait for it | verdicts appear a moment later |

The [ADRs](../adr/) have the longer versions.

## 10. Parts worth reading slowly

- **`chunking.py`**: cuts at sentence ends, repeats a table's header row in each piece, and stays linear for a 2 MB paragraph.
- **`packing.py`**: how sections are added without ever showing the same text twice, and what happens when a section does not fit.
- **`queries.py`, the comment on `WORKSPACE`**, together with migration `0025`: why a correct query can take 18 seconds in a new workspace, and why a subquery fixes it.
- **`ingest_steps.py`** with `Fence` in `indexer.py`: how several workers share a queue without ever writing twice.
- **`supporting-part.ts`**: a small heuristic that was checked against 129 labelled passages before it was used.

## 11. How to extend it

- **A new file format:** write `parse_x(data) -> ParsedDocument` in `scribe_ingest`, add a `register_parser(...)` line in its `__init__.py`, allow the type in `lib/ingestion/source-intake-policy.ts`, and add a document to `e2e/documents`. Every block needs a location, or citations cannot open.
- **A new retrieval profile:** add it to `profiles.py`. Profiles are immutable, so a changed setting is a new name. Compare it on `dev` and `validation` with `scribe-eval`, never on `test`.
- **A new API route:** add a row to `__tests__/security/route-table.ts`, or the build fails. In Python, use `require_scope` and take the workspace from the token.
- **A new query that joins tables:** write the workspace as `queries.WORKSPACE`. `test_unknown_workspace.py` fails if you do not.
- **A new migration:** a hand-written, repeatable SQL file, its entry in the journal and its rollback ([rules](../../CONTRIBUTING.md#database-changes)).
- **A change to what the model reads:** change `formatEvidenceContext`, the prompt in `lib/chat-prompt.ts` and the stand-in model in `scripts/local-stack/models.py` together.

## 12. What it does not do

- Production still runs 1.0. The migrations have not been rehearsed on Neon, and Python has not run on Vercel next to the web app.
- There is no measured result on the held-out test questions yet, and the claim verifier has only run against stand-ins.
- Search covers the active version of each source, in a personal workspace. There are no shared workspaces.
- Page headers and footers of PDF and Word files are not searchable. Changing that changes the benchmark documents, so it needs a new paid measurement.

## 13. What changed in December 2026, and why

The review of that month started by using the product as a person would, on a stack that needs no accounts. It showed problems that the unit tests could not see:

- **Citations did not survive a reload.** The chat stored what the model had read instead of the references. Every old answer showed "invalid citation".
- **The model read more than it could cite.** It got a whole section under the label of one passage, so correct sentences were marked as unsupported and citations opened the wrong lines. Now every passage has its own label.
- **Real documents lost text.** Two-column PDFs were read across the columns, text next to tables disappeared, Word clause numbers and footnotes were missing, Windows files lost their euro signs.
- **A new customer would have had a slow product.** The database planned queries for an unknown workspace as if it were empty: 6 to 18 seconds for a search that now takes 0.1.
- **Work could stop until the next day.** A crashed step or a lost upload report ended the chain of ticks.
- **There was no way to see any of this.** `npm run local` and the end-to-end tests exist so that the next change can be judged in a browser.
