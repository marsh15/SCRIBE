"""A cleared variable is an empty string on most hosting panels. It must mean "not set", not stop the service at import."""

from __future__ import annotations

import os
import subprocess
import sys

import pytest

NUMBERS = {"INGEST_TIME_BUDGET_S": 270, "INGEST_STEP_BUDGET_S": 240, "PURGE_GRACE_SECONDS": 86400, "PURGE_BUDGET_S": 45}
CODE = ("import scribe_intel.app, scribe_intel.ingest_routes as r; "
        "print(r.TIME_BUDGET_S, r.STEP_BUDGET_S, r.PURGE_GRACE_SECONDS, r.PURGE_BUDGET_S)")


def _import_service(**env):
    return subprocess.run([sys.executable, "-c", CODE], capture_output=True, text=True, env={**os.environ, **env})


@pytest.mark.parametrize("blank", ["", "  "])
def test_blank_numbers_mean_the_default(blank):
    run = _import_service(**{name: blank for name in NUMBERS})
    assert run.returncode == 0, run.stderr[-500:]
    assert [float(v) for v in run.stdout.split()] == list(NUMBERS.values())


def test_a_wrong_number_is_named():
    run = _import_service(PURGE_GRACE_SECONDS="one day")
    assert run.returncode != 0 and "PURGE_GRACE_SECONDS" in run.stderr and "one day" in run.stderr
