"""Offline calibration of the answerability gate threshold `tau` from a run-profile rankings file.

No provider, database or network call: the input is a rankings JSONL written by `scribe-eval run-profile` and the
cases of ONE split of a dataset. `tau` is compared (evidence_bundle.evaluate_gate) with the reranker's top relevance
score, so only rankings made by a reranking profile, with the reranker actually applied, can be used.

THE RULE (this exact wording is repeated in the command help and in docs/scribe2/benchmarks/m1-decision.md):

    tau = the highest threshold such that the fraction of answerable cases whose top score is < tau is
    <= max-false-abstain; cases with no ranking count as abstaining.

Top score of a case = the score of the first ranked item that has one (the same definition as `metrics.top_score`
and the regression gate; for a reranked ranking that is the highest rerank score). A case with no ranking (no
rankings row, an empty ranking, or no item with a score) abstains at every tau.

Consequences worth knowing: with N answerable cases and k = floor(max_false_abstain * N) allowed false abstentions,
tau is the (k+1)-th smallest answerable top score. Rounding tau DOWN keeps the rule true (a lower threshold abstains
on no more cases), which is why `round_down` exists and why the applied value is the rounded-down one.

The unanswerable cases are only REPORTED (correct-abstention rate); they never move tau.
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from decimal import ROUND_FLOOR, Decimal
from typing import Any, Iterable, Sequence

from scribe_intel.retrieval.rerank import DEGRADED_RERANK

from .dataset import Case

RULE = ("tau = the highest threshold such that the fraction of answerable cases whose top score is < tau is "
        "<= max-false-abstain; cases with no ranking count as abstaining.")
DEFAULT_MAX_FALSE_ABSTAIN = 0.05
DECIMALS = 3


class CalibrationError(Exception):
    pass


@dataclass(frozen=True)
class CaseScore:
    case_id: str
    answerable: bool
    top_score: float | None  # None = no ranking / no scored item: abstains at every tau
    degraded: bool = False  # the reranker was not applied to this row, so its scores are not rerank scores


@dataclass(frozen=True)
class Calibration:
    tau: float  # unrounded, from the rule (None-score cases excluded by the rule never raise it above a real score)
    tau_applied: float  # the value the rates are computed at: `tau` rounded DOWN to DECIMALS places when calibrating
    n_answerable: int
    n_unanswerable: int
    max_false_abstain: float | None  # None when evaluating a fixed tau
    answerable_false_abstain: int
    unanswerable_correct_abstain: int

    @property
    def false_abstain_rate(self) -> float:
        return self.answerable_false_abstain / self.n_answerable if self.n_answerable else math.nan

    @property
    def correct_abstain_rate(self) -> float:
        return self.unanswerable_correct_abstain / self.n_unanswerable if self.n_unanswerable else math.nan


def round_down(x: float, decimals: int = DECIMALS) -> float:
    """Round toward minus infinity to `decimals` places (decimal arithmetic on the float's repr, no binary drift)."""
    q = Decimal(1).scaleb(-decimals)
    return float(Decimal(repr(float(x))).quantize(q, rounding=ROUND_FLOOR))


def abstains(top_score: float | None, tau: float) -> bool:
    """The gate's decision: no score at all, or a score below tau (evidence_bundle.evaluate_gate; `>=` answers)."""
    return top_score is None or top_score < tau


def top_score_of(record: dict[str, Any] | None) -> float | None:
    """Score of the first ranked item that has one; None for a missing row or an empty/unscored ranking."""
    if not record:
        return None
    for item in record.get("ranking") or []:
        s = item.get("score") if isinstance(item, dict) else None
        if s is None:
            continue
        if isinstance(s, bool) or not isinstance(s, (int, float)) or not math.isfinite(float(s)):
            raise CalibrationError(f"case {record.get('case_id')!r}: non-numeric or non-finite score {s!r}")
        return float(s)
    return None


def case_scores(cases: Iterable[Case], rankings: dict[str, dict[str, Any]]) -> list[CaseScore]:
    cases = list(cases)
    ids = {c.id for c in cases}
    extra = sorted(set(rankings) - ids)
    if extra:
        raise CalibrationError(
            f"the rankings contain {len(extra)} case id(s) that are not in this split (e.g. {extra[:3]}); "
            "wrong --split or wrong --dataset")
    if not any(c.id in rankings for c in cases):
        raise CalibrationError("the rankings contain none of this split's cases; wrong --split or wrong --dataset")
    out = []
    for c in cases:
        rec = rankings.get(c.id)
        out.append(CaseScore(c.id, c.answerable, top_score_of(rec), degraded=_rerank_missing(rec)))
    return out


def tau_from_scores(answerable_tops: Sequence[float | None], max_false_abstain: float) -> float:
    """The rule, unrounded. Raises CalibrationError when no finite threshold satisfies it."""
    if not 0.0 <= max_false_abstain < 1.0:
        raise CalibrationError("--max-false-abstain must be >= 0 and < 1")
    n = len(answerable_tops)
    if n == 0:
        raise CalibrationError("no answerable cases in the split: nothing to calibrate against")
    allowed = math.floor(max_false_abstain * n + 1e-9)  # k; < n because max_false_abstain < 1
    ordered = sorted(-math.inf if s is None else s for s in answerable_tops)
    tau = ordered[allowed]  # count(top < tau) <= k  <=>  tau <= the (k+1)-th smallest score
    if tau == -math.inf:
        missing = sum(1 for s in answerable_tops if s is None)
        raise CalibrationError(
            f"{missing} of {n} answerable cases have no ranking, more than the {allowed} false abstentions allowed "
            f"at --max-false-abstain {max_false_abstain}: no finite tau satisfies the rule")
    return tau


def evaluate(scores: Sequence[CaseScore], tau: float, max_false_abstain: float | None = None, *,
             rounded: bool = False) -> Calibration:
    """Rates at `tau`, or at `tau` rounded down when `rounded` (the calibrated, to-be-configured value)."""
    applied = round_down(tau) if rounded else float(tau)
    ans = [s for s in scores if s.answerable]
    una = [s for s in scores if not s.answerable]
    return Calibration(
        tau=tau, tau_applied=applied, n_answerable=len(ans), n_unanswerable=len(una),
        max_false_abstain=max_false_abstain,
        answerable_false_abstain=sum(1 for s in ans if abstains(s.top_score, applied)),
        unanswerable_correct_abstain=sum(1 for s in una if abstains(s.top_score, applied)))


def calibrate(scores: Sequence[CaseScore], max_false_abstain: float = DEFAULT_MAX_FALSE_ABSTAIN) -> Calibration:
    tau = tau_from_scores([s.top_score for s in scores if s.answerable], max_false_abstain)
    cal = evaluate(scores, tau, max_false_abstain, rounded=True)
    # the rule must still hold at the rounded-down value actually applied
    if cal.false_abstain_rate > max_false_abstain + 1e-9:  # pragma: no cover - rounding down cannot raise the rate
        raise CalibrationError("internal error: the rounded-down tau violates the rule")
    return cal


def _rerank_missing(rec: dict[str, Any] | None) -> bool:
    """True only when the reranker was not applied to this row. Other degradation flags (an ANN fallback to exact
    search, parent expansion unavailable) leave the rerank scores valid, so they must not exclude the row."""
    return bool(rec) and DEGRADED_RERANK in (rec.get("degraded") or [])
