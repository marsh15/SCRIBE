# M1 decision: the default retrieval profile and the answerability threshold

Decision date: 2026-12-13, confirmed on clean reranked runs 2026-12-15. Decided by the owner. Written from the run records under `benchmarks/runs/m1-decision/` and `benchmarks/runs/m1-decision-clean/` (both git-ignored), made by the commands in section 7.

**Read this first.**
- These are **dev and validation** results on the reviewed golden set (`golden-v1`, all 198 cases reviewed). The **test split was not touched** and these numbers are **not held-out**. Dev was used to calibrate the threshold; validation was used to apply the default-selection rule.
- **Small n.** 72 answerable dev cases, 36 answerable validation cases (4 per category), 8 unanswerable dev cases, 2 unanswerable validation cases. Most differences below are inside their 95% intervals.
- **Clean re-run (2026-12-15).** The first reranked runs (2026-12-12) had the reranker unavailable on about half of the rows (Voyage free-tier rate limiting). Both reranked profiles were re-run on dev and validation until every row was reranked (0 `rerank_unavailable` rows in 80 dev and 38 validation rows per profile). Successful rerank responses are cached, so the re-run passes only re-sent the failures. The reranked rows in section 2 are from the clean runs; the non-reranked profiles are unchanged from 2026-12-12 (they never call the reranker). Section 4 keeps the record of the degraded runs.

## 1. Rule used to choose the default

From `docs/scribe2/archive/HUMAN_TODO.md` step 4: if `hybrid-rrf-rerank-v2` is not at least as good as `hybrid-rrf-rerank` on validation, switch the default back to `hybrid-rrf-rerank`. The owner also prefers quality over latency (2026-12-13), so the roughly 7 second p50 of the reranked profiles does not count against them.

## 2. Results

Answerable cases only; 95% bootstrap intervals over cases. Every number is copied from `scribe-eval score` output (run records in `benchmarks/runs/m1-decision{,-clean}/{dev,validation}/`) and from the `.meta.json` sidecars of the rankings.

Latency: the non-reranked profiles' p50 / p95 are from their 2026-12-12 runs. The clean reranked runs are **not** a latency measurement: their final pass served every rerank call from the response cache (stage `rerank` of a few ms). The only reranking latency observed is from the rows of the 2026-12-12 runs where the reranker did run: p50 about 1.1 to 2.4 s per query (section 4). Reranking latency is therefore not measured cleanly; see section 6.

### Dev (72 answerable cases)

| Profile | n | Recall@5 (95% CI) | MRR (95% CI) | nDCG@10 | Recall@1 | latency p50 / p95 ms | rows without reranker |
|---|---|---|---|---|---|---|---|
| dense-only | 72 | 0.993 [0.979, 1.000] | 0.924 [0.877, 0.965] | 0.911 | 0.757 | 28 / 60 | not a reranked profile |
| hybrid-rrf | 72 | 0.993 [0.979, 1.000] | 0.924 [0.877, 0.965] | 0.911 | 0.757 | 33 / 58 | not a reranked profile |
| hybrid-rrf-v2 | 72 | 0.931 [0.875, 0.979] | 0.880 [0.816, 0.937] | 0.862 | 0.708 | 34 / 59 | not a reranked profile |
| **hybrid-rrf-rerank** | 72 | **1.000** [1.000, 1.000] | **0.979** [0.951, 1.000] | 0.960 | 0.847 | see above | 0 of 80 |
| hybrid-rrf-rerank-v2 | 72 | 0.993 [0.979, 1.000] | 0.979 [0.951, 1.000] | 0.957 | 0.847 | see above | 0 of 80 |

### Validation (36 answerable cases)

| Profile | n | Recall@5 (95% CI) | MRR (95% CI) | nDCG@10 | Recall@1 | latency p50 / p95 ms | rows without reranker |
|---|---|---|---|---|---|---|---|
| dense-only | 36 | 0.931 [0.847, 1.000] | 0.896 [0.809, 0.972] | 0.889 | 0.736 | 21 / 112 | not a reranked profile |
| hybrid-rrf | 36 | 0.958 [0.889, 1.000] | 0.934 [0.865, 0.986] | 0.919 | 0.792 | 49 / 247 | not a reranked profile |
| hybrid-rrf-v2 | 36 | 0.931 [0.847, 0.986] | 0.822 [0.718, 0.914] | 0.825 | 0.653 | 63 / 191 | not a reranked profile |
| **hybrid-rrf-rerank** | 36 | **1.000** [1.000, 1.000] | **0.958** [0.903, 1.000] | 0.938 | 0.792 | see above | 0 of 38 |
| hybrid-rrf-rerank-v2 | 36 | 0.986 [0.958, 1.000] | 0.958 [0.903, 1.000] | 0.933 | 0.792 | see above | 0 of 38 |

On dev, `hybrid-rrf` is identical to `dense-only`: with the `and` lexical mode most dev questions get no lexical candidates, so the fusion returns the dense order (the finding in `m1-prelim.md` section 6). On validation the two differ slightly.

### Paired comparisons (B minus A, same case ids, 10,000-resample bootstrap; `*` = interval excludes 0)

| Comparison | Split | Recall@5 | MRR | nDCG@10 |
|---|---|---|---|---|
| rerank-v2 minus rerank | dev | -0.0069 [-0.0208, +0.0000] | +0.0000 [+0.0000, +0.0000] | -0.0037 [-0.0110, +0.0000] |
| rerank-v2 minus rerank | validation | -0.0139 [-0.0417, +0.0000] | +0.0000 [+0.0000, +0.0000] | -0.0053 [-0.0158, +0.0000] |
| rerank minus hybrid-rrf | dev | +0.0069 [+0.0000, +0.0208] | +0.0556 [+0.0162, +0.0995] * | +0.0497 [+0.0230, +0.0795] * |
| rerank minus hybrid-rrf | validation | +0.0417 [+0.0000, +0.1111] | +0.0243 [-0.0278, +0.0938] | +0.0195 [-0.0217, +0.0698] |
| rerank minus dense-only | dev | +0.0069 [+0.0000, +0.0208] | +0.0556 [+0.0162, +0.0995] * | +0.0497 [+0.0230, +0.0795] * |
| rerank minus dense-only | validation | +0.0694 [+0.0000, +0.1528] | +0.0625 [+0.0104, +0.1319] * | +0.0487 [+0.0091, +0.0997] * |

With the reranker applied to every row, the two reranked profiles rank the first relevant chunk identically (Recall@1 and MRR differences are exactly 0 on both splits); `-v2` differs only on Recall@5, on one case per split (dev `cd-17`, validation `nr-07`: 0.5 instead of 1.0). Reranking measurably improves the order over the non-reranked profiles on dev (MRR +0.056, interval excludes 0) and over `dense-only` on validation.

## 3. Decision

`hybrid-rrf-rerank` is the default. By the section 1 rule, `hybrid-rrf-rerank-v2` is not at least as good on validation: its MRR is equal and its Recall@5 is lower (0.986 vs 1.000). Dev points the same way. The rule is met on the clean runs as it was on the degraded ones, but the margin is one case per split, so the two profiles are practically equivalent once the reranker runs; the real difference is the reranker, not the lexical mode.

What changed in the code: `EVIDENCE_PROFILE` in `lib/python-retrieval.ts` and `DEFAULT_PROFILE` in `intelligence/src/scribe_eval/gate.py` name `hybrid-rrf-rerank` (PR #44); the Python `DEFAULT_PROFILE` in `profiles.py` already was this profile. `hybrid-rrf-rerank-v2` and the other `*-v2` profiles stay defined and usable (retrieval lab, `run-profile`, direct `/retrieve` calls). No profile configuration changed, so no stored config hash changed.

## 4. Record: the degraded 2026-12-12 runs

The first reranked runs had the reranker unavailable (`rerank_unavailable`) for 39 of 80 dev rows and 20 of 38 validation rows of `hybrid-rrf-rerank`, and 42 and 19 rows of `hybrid-rrf-rerank-v2`. Degraded rows spent about 7 to 8 s in retries before falling back to the fused order, which inflated the reranked profiles' latency to a p50 of about 7 s. On those mixed runs `hybrid-rrf-rerank-v2` looked clearly worse on validation (MRR 0.875 vs 0.944), because its fallback order (`or_rank` fusion, `hybrid-rrf-v2` MRR 0.822) is weaker; the clean runs above show the gap disappears when the reranker runs. Those rankings are kept in `benchmarks/runs/rankings-{dev,validation}/degraded-2026-12-12/` (git-ignored).

The only reranking latency observed is from rows of those runs where the reranker ran (median of `latency_ms`, free-tier key):

| Split | Profile | reranked rows | p50 ms | p95 ms |
|---|---|---|---|---|
| dev | hybrid-rrf-rerank | 41 | 1667 | 9060 |
| dev | hybrid-rrf-rerank-v2 | 38 | 1111 | 8584 |
| validation | hybrid-rrf-rerank | 18 | 2112 | 9627 |
| validation | hybrid-rrf-rerank-v2 | 19 | 2392 | 8577 |

The p95 still includes rows that succeeded only after a rate-limited retry, so it is an upper bound.

## 5. Threshold `tau` for the answerability gate

The gate compares the reranker's top relevance score with `tau` (`evidence_bundle.evaluate_gate`: below `tau` is INSUFFICIENT_EVIDENCE). In a reranked profile's rankings the per-item `score` is that reranker score (`run_profile.py` stores `rerank_score` when present; the first item has the highest).

**Rule** (also in `scribe-eval calibrate-tau --help` and `intelligence/src/scribe_eval/calibrate.py`):

> tau = the highest threshold such that the fraction of answerable cases whose top score is < tau is <= max-false-abstain; cases with no ranking count as abstaining.

`max-false-abstain` defaults to 0.05. With N answerable cases and k = floor(0.05 N) allowed false abstentions, tau is the (k+1)-th smallest answerable top score. The configured value is tau rounded down to 3 decimals, which cannot add false abstentions. Unanswerable cases do not move tau; they only give the correct-abstention rate. The command is offline, refuses the test split, refuses unreviewed cases, and refuses a rankings file with rows where the reranker did not run.

Result on the clean `benchmarks/runs/rankings-dev/hybrid-rrf-rerank.jsonl` (no rows excluded):

| | Dev (calibrated here) | Validation (tau applied, not re-tuned) |
|---|---|---|
| tau (unrounded) | 0.6540088057518005 | not applicable |
| tau applied (rounded down) | 0.654 | 0.654 |
| answerable cases scored | 72 | 36 |
| answerable false-abstention rate | 3/72 = 4.2% | 2/36 = 5.6% |
| unanswerable cases scored | 8 | 2 |
| unanswerable correct-abstention rate | 6/8 = 75.0% | 2/2 = 100% |

**Status: APPLIED (2026-12-15).** `hybrid-rrf-rerank` has `GateConfig(tau=0.654, tau_calibrated=True)` in `intelligence/src/scribe_intel/retrieval/profiles.py`; every other profile keeps the uncalibrated placeholder. `GateConfig` is outside `ProfileConfig`, so no stored profile hash changed and no migration is needed. The two dev unanswerable cases that pass the gate have top scores up to 0.742 (from `scribe-eval score`: "unanswerable max top score"), above tau: the gate catches most, not all, unanswerable questions. With 8 and 2 unanswerable cases these rates are indicative only. Re-calibrate whenever the reranker model, the corpus or the profile's candidate settings change.

## 6. What this decision does not claim

- No test-split result and no held-out number (that is `final.md`, scored once).
- No improvement over Scribe 1.0 here (the 1.0 comparison is `baseline-1.0.md`, preliminary until `final.md`).
- No clean reranking latency figure (section 2 and 4); the 1 to 2 s p50 is from a free-tier key.
- No strong claim about abstention quality: 10 unanswerable cases in total across dev and validation.

## 7. Reproduction

From the repository root, with the rankings in `benchmarks/runs/rankings-{dev,validation}/` (made by `run-profile`; not committed). Re-making the reranked rankings needs `VOYAGE_API_KEY` and `GOOGLE_GENERATIVE_AI_API_KEY`; repeat the `run-profile` command until `calibrate-tau` stops refusing the dev file (each pass re-sends only the calls that failed):

```bash
for s in dev validation; do
  uv run --project intelligence scribe-eval run-profile --split $s \
    --database-url postgresql://scribe:scribe@localhost:54329/scribe_eval_test \
    --profiles hybrid-rrf-rerank,hybrid-rrf-rerank-v2 --out benchmarks/runs/rankings-$s
done
for s in dev validation; do for p in hybrid-rrf-rerank hybrid-rrf-rerank-v2; do
  uv run --project intelligence scribe-eval score --split $s --rankings benchmarks/runs/rankings-$s/$p.jsonl \
    --profile $p --corpus fixtures/corpus --out benchmarks/runs/m1-decision-clean/$s
done; done
uv run --project intelligence scribe-eval compare <run dir of A> <run dir of B>   # B minus A
uv run --project intelligence scribe-eval calibrate-tau --rankings benchmarks/runs/rankings-dev/hybrid-rrf-rerank.jsonl --split dev
uv run --project intelligence scribe-eval calibrate-tau --rankings benchmarks/runs/rankings-validation/hybrid-rrf-rerank.jsonl --split validation --tau 0.654
```

The non-reranked rows of section 2 are scored the same way into `benchmarks/runs/m1-decision/`. The latency table in section 4 is the median of `latency_ms` over the degraded-run rows with `degraded` false (a throwaway one-liner, not part of the repository).
