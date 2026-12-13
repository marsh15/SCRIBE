"""`scribe-eval calibrate-tau`: the tau rule on synthetic rankings (no provider, no database)."""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import pytest

from scribe_eval import calibrate as cal
from scribe_eval.commands import calibrate_tau as cmd
from scribe_eval.dataset import Case


def case(cid: str, answerable: bool = True, split: str = "dev") -> Case:
    return Case(id=cid, split=split, category="c", question="q?", answerable=answerable, reference_answer="a",
                reviewed=True)


def scores(answerable: list[float | None], unanswerable: list[float | None] = ()) -> list[cal.CaseScore]:
    return ([cal.CaseScore(f"a{i}", True, s) for i, s in enumerate(answerable)]
            + [cal.CaseScore(f"u{i}", False, s) for i, s in enumerate(unanswerable)])


def test_rule_picks_the_k_plus_1_smallest_score():
    tops = [i / 100 for i in range(1, 41)]  # 40 answerable, 0.01 .. 0.40
    # 5% of 40 = 2 allowed false abstentions: tau = 3rd smallest = 0.03; scores 0.01, 0.02 are < tau
    assert cal.tau_from_scores(tops, 0.05) == 0.03
    r = cal.calibrate(scores(tops))
    assert r.answerable_false_abstain == 2 and r.false_abstain_rate == pytest.approx(0.05)


def test_rule_holds_and_is_highest():
    tops = [0.2, 0.9, 0.5, 0.7, 0.3, 0.8, 0.6, 0.4, 0.95, 0.85] * 2  # 20 answerable, k = 1
    tau = cal.tau_from_scores(tops, 0.05)
    assert sum(t < tau for t in tops) / len(tops) <= 0.05
    assert sum(t < tau + 1e-9 for t in tops) / len(tops) > 0.05  # any higher threshold breaks it


def test_zero_tolerance_gives_the_lowest_score():
    assert cal.tau_from_scores([0.4, 0.2, 0.9], 0.0) == 0.2


def test_ties_do_not_overcount():
    # 20 answerable, k = 1; the 2nd smallest ties the smallest: nothing is strictly below 0.5
    tops = [0.5, 0.5, 0.6, 0.7] + [0.8] * 16
    assert cal.tau_from_scores(tops, 0.05) == 0.5
    assert cal.calibrate(scores(tops)).answerable_false_abstain == 0


def test_tied_run_longer_than_the_allowance_stays_at_the_tie():
    tops = [0.3] * 5 + [0.9] * 15  # k = 1, 5 tied at 0.3
    assert cal.tau_from_scores(tops, 0.05) == 0.3  # < 0.3 abstains on none; > 0.3 would abstain on 5


def test_empty_rankings_count_as_abstaining():
    tops = [None, 0.6, 0.7, 0.8] + [0.9] * 16  # 20 answerable, k = 1: the empty ranking uses the allowance
    assert cal.tau_from_scores(tops, 0.05) == 0.6
    r = cal.calibrate(scores(tops))
    assert r.answerable_false_abstain == 1 and r.tau == 0.6


def test_too_many_empty_rankings_has_no_finite_tau():
    with pytest.raises(cal.CalibrationError, match="no finite tau"):
        cal.tau_from_scores([None, None, 0.5, 0.6] + [0.9] * 16, 0.05)


def test_no_answerable_cases_is_an_error():
    with pytest.raises(cal.CalibrationError, match="no answerable"):
        cal.tau_from_scores([], 0.05)


def test_all_unanswerable_split_is_an_error():
    with pytest.raises(cal.CalibrationError, match="no answerable"):
        cal.calibrate(scores([], [0.4, 0.5]))


@pytest.mark.parametrize("bad", [-0.1, 1.0, 1.5])
def test_max_false_abstain_must_be_a_fraction_below_one(bad):
    with pytest.raises(cal.CalibrationError):
        cal.tau_from_scores([0.5], bad)


def test_round_down_never_raises_tau_and_keeps_the_rule():
    assert cal.round_down(0.91299999) == 0.912
    assert cal.round_down(0.9129) == 0.912
    assert cal.round_down(0.912) == 0.912
    assert cal.round_down(0.0004) == 0.0
    tops = [0.5129, 0.6, 0.7, 0.8] + [0.9] * 16
    r = cal.calibrate(scores(tops))
    assert r.tau == 0.6 and r.tau_applied == 0.6
    tops = [0.1, 0.51299, 0.7, 0.8] + [0.9] * 16
    r = cal.calibrate(scores(tops))
    assert r.tau == 0.51299 and r.tau_applied == 0.512 <= r.tau
    assert r.false_abstain_rate <= 0.05


def test_unanswerable_rate_is_reported_not_tuned():
    r = cal.calibrate(scores([0.5] * 20, [0.1, 0.2, 0.5, 0.9, None]))
    # tau = 0.5 (nothing strictly below): unanswerable 0.1, 0.2, None abstain, 0.5 and 0.9 do not (score >= tau answers)
    assert r.tau_applied == 0.5
    assert (r.unanswerable_correct_abstain, r.n_unanswerable) == (3, 5)
    assert r.correct_abstain_rate == pytest.approx(0.6)


def test_fixed_tau_evaluation_uses_exactly_that_tau():
    s = scores([0.4, 0.6, 0.8, None], [0.3, 0.7])
    r = cal.evaluate(s, 0.5)
    assert r.max_false_abstain is None
    assert (r.answerable_false_abstain, r.n_answerable) == (2, 4)  # 0.4 and the empty ranking
    assert (r.unanswerable_correct_abstain, r.n_unanswerable) == (1, 2)


def test_top_score_is_the_first_scored_item_and_empty_means_none():
    assert cal.top_score_of(None) is None
    assert cal.top_score_of({"ranking": []}) is None
    assert cal.top_score_of({"ranking": [{"score": None}, {"score": 0.4}, {"score": 0.9}]}) == 0.4
    with pytest.raises(cal.CalibrationError):
        cal.top_score_of({"case_id": "x", "ranking": [{"score": float("nan")}]})


def test_missing_rows_abstain_and_foreign_rows_are_refused():
    cs = [case("a1"), case("a2"), case("u1", answerable=False)]
    got = cal.case_scores(cs, {"a1": {"case_id": "a1", "ranking": [{"score": 0.7}]}})
    assert [(g.case_id, g.top_score) for g in got] == [("a1", 0.7), ("a2", None), ("u1", None)]
    with pytest.raises(cal.CalibrationError, match="not in this split"):
        cal.case_scores(cs, {"a1": {"ranking": []}, "zzz": {"ranking": []}})
    with pytest.raises(cal.CalibrationError, match="none of this split"):
        cal.case_scores(cs, {})


# ------------------------------------------------------------------ the command

def write_dataset(tmp: Path, cases: list[Case]) -> Path:
    d = tmp / "ds"
    d.mkdir()
    (d / "cases.jsonl").write_text("\n".join(c.model_dump_json() for c in cases) + "\n", encoding="utf-8")
    return d


def write_rankings(path: Path, rows: dict[str, list[float]], *, profile: str = "hybrid-rrf-rerank",
                   degraded: set[str] = frozenset()) -> Path:
    lines = []
    for cid, ss in rows.items():
        lines.append(json.dumps({"case_id": cid, "ranking": [{"chunk_id": str(i), "score": s} for i, s in enumerate(ss)],
                                 "degraded": ["rerank_unavailable"] if cid in degraded else [],
                                 "meta": {"profile": profile}}))
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return path


def ns(**kw) -> argparse.Namespace:
    base = dict(rankings="r.jsonl", dataset="", split="dev", max_false_abstain=0.05, tau=None, exclude_degraded=False)
    base.update(kw)
    return argparse.Namespace(**base)


def dev_cases(n_ans: int = 20, n_unans: int = 2) -> list[Case]:
    return ([case(f"a{i:02d}") for i in range(n_ans)] + [case(f"u{i}", answerable=False) for i in range(n_unans)]
            + [case("t1", split="test"), case("v1", split="validation")])


def test_command_calibrates_on_dev_and_prints_the_required_numbers(tmp_path, capsys):
    ds = write_dataset(tmp_path, dev_cases())
    rows = {f"a{i:02d}": [0.5 + i / 100] for i in range(20)}  # 0.50 .. 0.69; k = 1 -> tau = 0.51
    rows.update({"u0": [0.2], "u1": [0.6]})
    rk = write_rankings(tmp_path / "r.jsonl", rows)
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds))) == 0
    out = capsys.readouterr().out
    assert cal.RULE in out
    assert "tau (rounded down to 3 decimals, the value to configure): 0.51" in out
    assert "answerable cases: 20   unanswerable cases: 2" in out
    assert "answerable false-abstention rate: 1/20 = 5.0%" in out
    assert "unanswerable correct-abstention rate: 1/2 = 50.0%" in out


def test_command_refuses_the_test_split(tmp_path, capsys):
    ds = write_dataset(tmp_path, dev_cases())
    rk = write_rankings(tmp_path / "r.jsonl", {"t1": [0.9]})
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds), split="test")) == 2
    assert "--split test is refused" in capsys.readouterr().err


def test_command_evaluates_a_fixed_tau_on_validation(tmp_path, capsys):
    cs = [case(f"v{i}", split="validation") for i in range(4)] + [case("vu", answerable=False, split="validation")]
    ds = write_dataset(tmp_path, cs)
    rk = write_rankings(tmp_path / "r.jsonl", {"v0": [0.9], "v1": [0.4], "v2": [0.8], "v3": [0.7], "vu": [0.3]})
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds), split="validation", tau=0.5)) == 0
    out = capsys.readouterr().out
    assert "evaluate fixed tau (no tuning)" in out
    assert "tau (fixed, as given): 0.5" in out
    assert "answerable false-abstention rate: 1/4 = 25.0%" in out
    assert "unanswerable correct-abstention rate: 1/1 = 100.0%" in out


def test_command_refuses_degraded_rows_unless_excluded_explicitly(tmp_path, capsys):
    ds = write_dataset(tmp_path, dev_cases())
    rows = {f"a{i:02d}": [0.5 + i / 100] for i in range(20)}
    rows.update({"u0": [0.2], "u1": [0.6]})
    rk = write_rankings(tmp_path / "r.jsonl", rows, degraded={"a00", "u1"})
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds))) == 2
    assert "reranker unavailable" in capsys.readouterr().err
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds), exclude_degraded=True)) == 0
    out = capsys.readouterr().out
    assert "2 degraded case(s) excluded" in out and "answerable cases: 19" in out


def test_command_refuses_a_non_reranking_profile(tmp_path, capsys):
    ds = write_dataset(tmp_path, dev_cases())
    rk = write_rankings(tmp_path / "r.jsonl", {"a00": [0.03]}, profile="hybrid-rrf")
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds))) == 2
    assert "does not rerank" in capsys.readouterr().err


def test_command_refuses_unreviewed_cases(tmp_path, capsys):
    cs = dev_cases()
    cs[0] = Case(id="a00", split="dev", category="c", question="q?", answerable=True, reference_answer="a", reviewed=False)
    ds = write_dataset(tmp_path, cs)
    rk = write_rankings(tmp_path / "r.jsonl", {"a00": [0.9]})
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds))) == 2
    assert "not human-reviewed" in capsys.readouterr().err


def test_command_all_unanswerable_split_is_a_clean_error(tmp_path, capsys):
    ds = write_dataset(tmp_path, [case("u0", answerable=False), case("u1", answerable=False)])
    rk = write_rankings(tmp_path / "r.jsonl", {"u0": [0.2], "u1": [0.3]})
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds))) == 2
    assert "no answerable" in capsys.readouterr().err


def test_degradation_flags_other_than_rerank_unavailable_keep_the_row(tmp_path, capsys):
    # an ANN fallback or missing parent expansion leaves genuine rerank scores, so the row must not be refused or dropped
    ds = write_dataset(tmp_path, dev_cases())
    rows = {f"a{i:02d}": [0.5 + i / 100] for i in range(20)}
    rows.update({"u0": [0.2], "u1": [0.6]})
    rk = write_rankings(tmp_path / "r.jsonl", rows)
    lines = [json.loads(l) for l in rk.read_text().splitlines()]
    for rec in lines:
        rec["degraded"] = ["ann_iterative_scan_unavailable", "parent_expansion_unavailable"]
    rk.write_text("\n".join(json.dumps(r) for r in lines) + "\n", encoding="utf-8")
    assert cmd._calibrate(ns(rankings=str(rk), dataset=str(ds))) == 0
    assert "answerable cases: 20" in capsys.readouterr().out
