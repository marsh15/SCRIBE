# M1 decision: the default retrieval profile and the answerability threshold

Decision date: 2026-12-13. Decided by the owner. Written from the run records under `benchmarks/runs/m1-decision/` (git-ignored) made by the commands in section 7.

**Read this first.**
- These are **dev and validation** results on the reviewed golden set (`golden-v1`, all 198 cases reviewed). The **test split was not touched** and these numbers are **not held-out**. Dev was used to calibrate the threshold; validation was used to apply the default-selection rule.
- **Small n.** 72 answerable dev cases, 36 answerable validation cases (4 per category), 8 unanswerable dev cases, 2 unanswerable validation cases. Most differences below are inside their 95% intervals.
- **About half of the reranked rows are degraded.** In the runs behind this decision the reranker was unavailable (`rerank_unavailable`) for 39 of 80 dev rows and 20 of 38 validation rows of `hybrid-rrf-rerank`, and for 42 and 19 rows of `hybrid-rrf-rerank-v2`. Those rows hold the fused (pre-rerank) order and fusion/retriever scores. So the "rerank" numbers below measure a mix of reranked and unreranked rankings, and the latency of the reranked profiles includes the failed attempts. The cause was not investigated (the stage timing of degraded rows is about 7 to 8 seconds, which looks like retries; rate limiting is a guess). See section 4.

## 1. Rule used to choose the default

From `docs/scribe2/archive/HUMAN_TODO.md` step 4: if `hybrid-rrf-rerank-v2` is not at least as good as `hybrid-rrf-rerank` on validation, switch the default back to `hybrid-rrf-rerank`. The owner also prefers quality over latency (2026-12-13), so the roughly 7 second p50 of the reranked profiles does not count against them.

## 2. Results

Answerable cases only; 95% bootstrap intervals over cases. Every number is copied from `scribe-eval score` output (run records in `benchmarks/runs/m1-decision/{dev,validation}/`) and from the `.meta.json` sidecars of the rankings (latency, for all cases of the split, degraded rows included).

### Dev (72 answerable cases)

| Profile | n | Recall@5 (95% CI) | MRR (95% CI) | nDCG@10 | Recall@1 | latency p50 / p95 ms | degraded rows |
|---|---|---|---|---|---|---|---|
| dense-only | 72 | 0.993 [0.979, 1.000] | 0.924 [0.877, 0.965] | 0.911 | 0.757 | 28 / 60 | 0 of 80 |
| hybrid-rrf | 72 | 0.993 [0.979, 1.000] | 0.924 [0.877, 0.965] | 0.911 | 0.757 | 33 / 58 | 0 of 80 |
| hybrid-rrf-v2 | 72 | 0.931 [0.875, 0.979] | 0.880 [0.816, 0.937] | 0.862 | 0.708 | 34 / 59 | 0 of 80 |
| hybrid-rrf-rerank | 72 | 1.000 [1.000, 1.000] | 0.942 [0.903, 0.979] | 0.929 | 0.785 | 7208 / 9265 | 39 of 80 |
| hybrid-rrf-rerank-v2 | 72 | 0.972 [0.938, 1.000] | 0.937 [0.890, 0.974] | 0.921 | 0.778 | 6978 / 8836 | 42 of 80 |

### Validation (36 answerable cases)

| Profile | n | Recall@5 (95% CI) | MRR (95% CI) | nDCG@10 | Recall@1 | latency p50 / p95 ms | degraded rows |
|---|---|---|---|---|---|---|---|
| dense-only | 36 | 0.931 [0.847, 1.000] | 0.896 [0.809, 0.972] | 0.889 | 0.736 | 21 / 112 | 0 of 38 |
| hybrid-rrf | 36 | 0.958 [0.889, 1.000] | 0.934 [0.865, 0.986] | 0.919 | 0.792 | 49 / 247 | 0 of 38 |
| hybrid-rrf-v2 | 36 | 0.931 [0.847, 0.986] | 0.822 [0.718, 0.914] | 0.825 | 0.653 | 63 / 191 | 0 of 38 |
| hybrid-rrf-rerank | 36 | 0.986 [0.958, 1.000] | 0.944 [0.889, 0.986] | 0.930 | 0.778 | 7678 / 10495 | 20 of 38 |
| hybrid-rrf-rerank-v2 | 36 | 0.931 [0.847, 0.986] | 0.875 [0.783, 0.954] | 0.863 | 0.722 | 6703 / 9196 | 19 of 38 |

On dev, `hybrid-rrf` is identical to `dense-only`: with the `and` lexical mode most dev questions get no lexical candidates, so the fusion returns the dense order (the finding in `m1-prelim.md` section 6). On validation the two differ slightly.

### Paired comparisons (B minus A, same case ids, 10,000-resample bootstrap)

| Comparison | Split | Recall@5 | MRR |
|---|---|---|---|
| rerank-v2 minus rerank | validation | -0.0556 [-0.1250, +0.0000] | -0.0692 [-0.1662, +0.0185] |
| rerank-v2 minus rerank | dev | -0.0278 [-0.0625, +0.0000] | -0.0054 [-0.0417, +0.0278] |
| rerank minus hybrid-rrf | validation | +0.0278 [+0.0000, +0.0833] | +0.0104 [-0.0417, +0.0729] |
| rerank minus hybrid-rrf | dev | +0.0069 [+0.0000, +0.0208] | +0.0185 [-0.0093, +0.0509] |
| rerank minus dense-only | validation | +0.0556 [+0.0000, +0.1389] | +0.0486 [+0.0000, +0.1111] (nDCG@10 +0.0410 [+0.0056, +0.0877], the only validation interval excluding 0) |

No interval for rerank-v2 minus rerank excludes 0 on Recall@5 or MRR; on dev only precision@5 does (-0.0111 [-0.0222, -0.0028]).

## 3. Decision

`hybrid-rrf-rerank` is the default. By the section 1 rule, `hybrid-rrf-rerank-v2` is not at least as good on validation (Recall@5 0.931 vs 0.986, MRR 0.875 vs 0.944; the paired MRR difference is -0.069 with an interval that includes 0), and on dev the point estimates also favour `hybrid-rrf-rerank`. The choice is therefore consistent with the rule, but it rests on point estimates that the intervals do not separate.

What changed in the code: `EVIDENCE_PROFILE` in `lib/python-retrieval.ts` and `DEFAULT_PROFILE` in `intelligence/src/scribe_eval/gate.py` now name `hybrid-rrf-rerank`; the Python `DEFAULT_PROFILE` in `profiles.py` already was this profile. `hybrid-rrf-rerank-v2` and the other `*-v2` profiles stay defined and usable (retrieval lab, `run-profile`, direct `/retrieve` calls). No profile configuration changed, so no stored config hash changed.

## 4. Caveat: the rerank runs are partly degraded

Splitting the same answerable cases by whether the reranker ran for that row (one-off script, section 7):

| Split | Profile | Reranker applied: n, Recall@5, MRR | Reranker unavailable: n, Recall@5, MRR |
|---|---|---|---|
| dev | hybrid-rrf-rerank | 34, 1.000, 0.956 | 38, 1.000, 0.930 |
| dev | hybrid-rrf-rerank-v2 | 33, 1.000, 0.970 | 39, 0.949, 0.909 |
| validation | hybrid-rrf-rerank | 17, 1.000, 0.941 | 19, 0.974, 0.947 |
| validation | hybrid-rrf-rerank-v2 | 18, 1.000, 0.944 | 18, 0.861, 0.806 |

What this means, and does not mean:
- Where the reranker ran, the two profiles are about equal on validation (MRR 0.941 vs 0.944, n 17 and 18, different case sets). The validation gap between them comes from rows where the reranker did not run, that is, from the weaker `or_rank` fused order (`hybrid-rrf-v2` has MRR 0.822 on validation).
- So these runs do not establish that `or_rank` is worse when the reranker works, and they do not establish how much the reranker adds. They are weak evidence for the choice; the choice stands on the owner's decision and the rule.
- Latency: the p50 of about 7 seconds is dominated by degraded rows (p50 about 7.7 to 8.3 seconds on degraded rows against about 1.1 to 2.4 seconds on rows where the reranker ran). Treat the 7 second figure as an upper bound that includes failed attempts, not as the cost of reranking.
- A clean re-run of the two reranked profiles (every row reranked) would replace this section. That needs a provider key and was not done here.

## 5. Threshold `tau` for the answerability gate

The gate compares the reranker's top relevance score with `tau` (`evidence_bundle.evaluate_gate`: below `tau` is INSUFFICIENT_EVIDENCE). In a reranked profile's rankings the per-item `score` is that reranker score (`run_profile.py` stores `rerank_score` when present; the first item has the highest). That holds only for rows where the reranker ran; for degraded rows the stored score is a fusion or retriever score (for example 0.0328 for an RRF value).

**Rule** (also in `scribe-eval calibrate-tau --help` and `intelligence/src/scribe_eval/calibrate.py`):

> tau = the highest threshold such that the fraction of answerable cases whose top score is < tau is <= max-false-abstain; cases with no ranking count as abstaining.

`max-false-abstain` defaults to 0.05. With N answerable cases and k = floor(0.05 N) allowed false abstentions, tau is the (k+1)-th smallest answerable top score. The value that is configured is tau rounded down to 3 decimals, which cannot add false abstentions. Unanswerable cases do not move tau; they only give the correct-abstention rate. The command is offline, refuses the test split, refuses unreviewed cases, and refuses a rankings file that contains degraded rows unless `--exclude-degraded` is passed.

Result on `benchmarks/runs/rankings-dev/hybrid-rrf-rerank.jsonl` (dev), with the 39 degraded rows excluded (the command refuses the file without that flag):

| | Dev (calibrated here) | Validation (tau applied, not re-tuned) |
|---|---|---|
| tau (unrounded) | 0.6465914845466614 | not applicable |
| tau applied (rounded down) | 0.646 | 0.646 |
| answerable cases scored | 34 (of 72) | 17 (of 36) |
| answerable false-abstention rate | 1/34 = 2.9% | 1/17 = 5.9% |
| unanswerable cases scored | 7 (of 8) | 1 (of 2) |
| unanswerable correct-abstention rate | 5/7 = 71.4% | 1/1 = 100% |

**Status: NOT APPLIED.** `GateConfig` on `hybrid-rrf-rerank` is still the uncalibrated placeholder (`tau=0.0`, `tau_calibrated=False`), and the UI keeps saying "gate uncalibrated". Reasons: (1) half of the cases had to be dropped, so 0.646 comes from 34 answerable and 7 unanswerable dev cases; (2) the validation check has 17 answerable and 1 unanswerable case, which cannot support any claim about abstention quality (the first false abstention already moves the rate by 6 points); (3) the dropped cases were not chosen at random by design, only by when the provider failed. Re-run the two splits with every row reranked, then run `scribe-eval calibrate-tau --split dev` without `--exclude-degraded`, set `GateConfig(tau=<value>, tau_calibrated=True)` on `hybrid-rrf-rerank` in `intelligence/src/scribe_intel/retrieval/profiles.py`, and report it on validation with `--tau`. `GateConfig` is outside `ProfileConfig`, so this changes no stored profile hash and needs no migration. The regression gate's missed-abstention rule R3 stays weak until then.

## 6. What this decision does not claim

- No test-split result and no held-out number.
- No improvement over Scribe 1.0 (the 1.0 comparison is still `baseline-1.0.md`, preliminary).
- No claim about reranking quality or reranking latency (section 4).
- No claim about abstention quality (section 5).
- The CI regression gate is still not armed; production still serves 1.0.

## 7. Reproduction

From the repository root, with the rankings in `benchmarks/runs/rankings-{dev,validation}/` (made by `run-profile`; not committed):

```bash
for s in dev validation; do for p in dense-only hybrid-rrf hybrid-rrf-v2 hybrid-rrf-rerank hybrid-rrf-rerank-v2; do
  uv run --project intelligence scribe-eval score --split $s --rankings benchmarks/runs/rankings-$s/$p.jsonl \
    --profile $p --corpus fixtures/corpus --out benchmarks/runs/m1-decision/$s
done; done
uv run --project intelligence scribe-eval compare <run dir of hybrid-rrf-rerank> <run dir of hybrid-rrf-rerank-v2>   # B minus A
uv run --project intelligence scribe-eval calibrate-tau --rankings benchmarks/runs/rankings-dev/hybrid-rrf-rerank.jsonl --split dev --exclude-degraded
uv run --project intelligence scribe-eval calibrate-tau --rankings benchmarks/runs/rankings-validation/hybrid-rrf-rerank.jsonl --split validation --tau 0.646 --exclude-degraded
```

Section 4 splits each run's `results.jsonl` by its per-case `degraded` field and averages `recall@5` and `mrr` over the answerable rows; the split is a throwaway script and is not part of the repository. Latency is the `latency` block of each `<rankings>.jsonl.meta.json`; the degraded-row latency split in section 4 is the median of `latency_ms` over the rankings rows grouped by `degraded`.
