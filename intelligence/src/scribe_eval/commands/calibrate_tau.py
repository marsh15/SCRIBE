"""calibrate-tau subcommand (offline; reads a rankings JSONL and the dataset, nothing else)."""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from .. import calibrate as cal

HELP_RULE = cal.RULE


def _pct(x: float) -> str:
    return "n/a" if x != x else f"{100 * x:.1f}%"


def _calibrate(args: argparse.Namespace) -> int:
    from ..dataset import load_cases
    from ..review.require import refusal_message, unreviewed_ids
    from ..scoring import ScoreError, load_rankings

    if args.split == "test":
        print("ERROR: --split test is refused (INV-12): the test split is never used to choose a threshold. "
              "Calibrate on dev; report on validation with --tau.", file=sys.stderr)
        return 2
    try:
        cases = [c for c in load_cases(Path(args.dataset) / "cases.jsonl") if c.split == args.split]
        if not cases:
            raise cal.CalibrationError(f"no cases in split {args.split!r} of {args.dataset}")
        unreviewed = unreviewed_ids(cases)
        if unreviewed:
            print(refusal_message(unreviewed, len(cases), f"calibrate tau on split '{args.split}'"), file=sys.stderr)
            return 2
        rankings = load_rankings(Path(args.rankings))
        _check_profile(rankings)
        scores = cal.case_scores(cases, rankings)
        degraded = [s.case_id for s in scores if s.degraded]
        if degraded and not args.exclude_degraded:
            raise cal.CalibrationError(
                f"{len(degraded)} of {len(scores)} rows in {args.rankings} were produced with the reranker "
                f"unavailable (degraded), so their scores are fusion/retriever scores, not rerank scores, and the "
                f"gate never compares those with tau. Re-run run-profile, or pass --exclude-degraded to drop those "
                f"cases explicitly (the result then describes only the remaining cases).")
        if degraded:
            scores = [s for s in scores if not s.degraded]
        if args.tau is None:
            result = cal.calibrate(scores, args.max_false_abstain)
        else:
            result = cal.evaluate(scores, float(args.tau))
    except (cal.CalibrationError, ScoreError, ValueError, OSError) as exc:
        print(f"ERROR: {exc}", file=sys.stderr)
        return 2
    _print(args, result, excluded=len(degraded))
    return 0


def _check_profile(rankings: dict) -> None:
    from scribe_intel.retrieval.profiles import BY_NAME

    names = {(r.get("meta") or {}).get("profile") for r in rankings.values()} - {None}
    for name in sorted(names):
        prof = BY_NAME.get(name)
        if prof is None:
            raise cal.CalibrationError(f"rankings were made by unknown profile {name!r}")
        if not prof.config.rerank:
            raise cal.CalibrationError(f"profile {name!r} does not rerank: its scores are not reranker relevance "
                                       "scores, so they cannot calibrate the gate threshold")


def _print(args: argparse.Namespace, r: cal.Calibration, excluded: int) -> None:
    mode = "calibrate" if args.tau is None else "evaluate fixed tau (no tuning)"
    print(f"calibrate-tau [{mode}] split={args.split} rankings={args.rankings}")
    print(f"rule: {cal.RULE}")
    if args.tau is None:
        print(f"max-false-abstain: {r.max_false_abstain}")
        print(f"tau (unrounded): {r.tau!r}")
    if args.tau is None:
        print(f"tau (rounded down to {cal.DECIMALS} decimals, the value to configure): {r.tau_applied}")
    else:
        print(f"tau (fixed, as given): {r.tau_applied}")
    if excluded:
        print(f"WARNING: {excluded} degraded case(s) excluded (--exclude-degraded); not the full split")
    print(f"answerable cases: {r.n_answerable}   unanswerable cases: {r.n_unanswerable}")
    print(f"answerable false-abstention rate: {r.answerable_false_abstain}/{r.n_answerable} = {_pct(r.false_abstain_rate)}")
    print(f"unanswerable correct-abstention rate: {r.unanswerable_correct_abstain}/{r.n_unanswerable} = {_pct(r.correct_abstain_rate)}")
    if r.n_unanswerable < 10 or r.n_answerable < 30:
        print("NOTE: small sample; treat these rates as indicative only")


def register(sub: argparse._SubParsersAction) -> None:
    ct = sub.add_parser(
        "calibrate-tau", help="offline: choose the answerability-gate threshold tau from a reranked run's rankings",
        description=("Choose or evaluate the gate threshold tau from a run-profile rankings JSONL of a RERANKING "
                     "profile. Offline and deterministic. RULE: " + cal.RULE),
        epilog=("Calibrate on the dev split; evaluate the chosen value on validation with --tau (never re-tune "
                "there). The test split is refused. The unanswerable cases only report the correct-abstention "
                "rate; they do not move tau."))
    ct.add_argument("--rankings", required=True, help="rankings JSONL of a reranking profile (run-profile output)")
    ct.add_argument("--dataset", default="benchmarks/datasets/golden-v1")
    ct.add_argument("--split", required=True, choices=["dev", "validation", "test"], help="dev or validation; test is refused")
    ct.add_argument("--max-false-abstain", type=float, default=cal.DEFAULT_MAX_FALSE_ABSTAIN,
                    help="largest allowed fraction of answerable cases that abstain (default 0.05)")
    ct.add_argument("--tau", type=float, default=None,
                    help="evaluate this fixed tau on the split instead of calibrating (report only, no tuning)")
    ct.add_argument("--exclude-degraded", action="store_true",
                    help="drop cases whose rerank was unavailable instead of refusing the file (result is then partial)")
    ct.set_defaults(func=_calibrate)
