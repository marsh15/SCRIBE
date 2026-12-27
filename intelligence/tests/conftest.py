import os
import time
from urllib.parse import urlsplit, urlunsplit

import jwt
import pytest

SECRET = "test-secret-test-secret-test-secret-32b"
os.environ["INTERNAL_SERVICE_SECRET"] = SECRET
# The app reads DATABASE_URL; tests that need a real DB opt in via DATABASE_URL_TEST.
os.environ.pop("NEON_DATABASE_URL", None)
os.environ.pop("DATABASE_URL", None)
os.environ.pop("VOYAGE_API_KEY", None)  # no test may ever reach Voyage live

# --- pytest-xdist (`pytest -n 3`) -------------------------------------------------------------
# The tests commit rows and check that no foreign jobs exist, so two processes cannot share a database. The controller
# copies DATABASE_URL_TEST once per worker before that worker starts, and drops the copies at the end. Postgres refuses
# to copy a database that is in use, so a second run against the same database stops with an error. Without -n, nothing
# here runs. pyproject.toml sets `--dist loadfile`: one file changes server-wide roles, so it must stay in one worker.
_worker_databases: list[str] = []


def _worker_url(url: str, worker: str, run: str) -> str:
    parts = urlsplit(url)
    return urlunsplit(parts._replace(path=f"{parts.path}_{run[:8]}_{worker}"))


def _database(url: str) -> str:
    return urlsplit(url).path.lstrip("/")


def _maintenance_connection(url: str):
    import psycopg

    return psycopg.connect(urlunsplit(urlsplit(url)._replace(path="/postgres")), autocommit=True)


@pytest.hookimpl(optionalhook=True)
def pytest_configure_node(node) -> None:
    """Controller only: runs before each worker process starts."""
    source = os.environ.get("DATABASE_URL_TEST")
    if not source:
        return
    from psycopg import errors, sql

    name = _database(_worker_url(source, node.workerinput["workerid"], node.workerinput["testrunuid"]))
    copy = sql.SQL("create database {} template {}").format(sql.Identifier(name), sql.Identifier(_database(source)))
    with _maintenance_connection(source) as admin:
        try:
            admin.execute(copy)
        except errors.ObjectInUse:
            raise pytest.UsageError(
                f"-n needs database {_database(source)!r} to itself while it is copied, but another session is connected. "
                "Close it (another test run, psql, a dev server) or run without -n."
            ) from None
    _worker_databases.append(name)


def pytest_unconfigure() -> None:
    if not _worker_databases:
        return
    from psycopg import sql

    with _maintenance_connection(os.environ["DATABASE_URL_TEST"]) as admin:
        while _worker_databases:
            admin.execute(sql.SQL("drop database if exists {} with (force)").format(sql.Identifier(_worker_databases.pop())))


if "PYTEST_XDIST_WORKER" in os.environ:
    for _name in ("DATABASE_URL_TEST", "APP_DATABASE_URL_TEST"):
        if os.environ.get(_name):
            os.environ[_name] = _worker_url(
                os.environ[_name], os.environ["PYTEST_XDIST_WORKER"], os.environ["PYTEST_XDIST_TESTRUNUID"]
            )

DATABASE_URL_TEST = os.environ.get("DATABASE_URL_TEST")
# The Python app under test normally connects with the same superuser URL as the fixtures. scripts/test-python-rls.py sets
# APP_DATABASE_URL_TEST to a real non-owner login (scribe_app membership, NOBYPASSRLS) so the SAME tests exercise the
# service under the database's row-level security; fixtures keep seeding and checking with DATABASE_URL_TEST.
APP_DATABASE_URL_TEST = os.environ.get("APP_DATABASE_URL_TEST") or DATABASE_URL_TEST
needs_db = pytest.mark.skipif(
    not DATABASE_URL_TEST,
    reason="DATABASE_URL_TEST not set (run `docker compose up -d db` and export "
    "DATABASE_URL_TEST=postgresql://scribe:scribe@localhost:54329/scribe)",
)


def make_token(
    *,
    secret: str = SECRET,
    aud: str | None = "scribe-intel",
    exp_in: int = 60,
    scope: str | None = "health",
    drop: tuple[str, ...] = (),
) -> str:
    now = int(time.time())
    claims = {
        "sub": "user_1",
        "wid": "ws_1",
        "scope": scope,
        "aud": aud,
        "iat": now,
        "exp": now + exp_in,
    }
    for key in drop:
        claims.pop(key, None)
    claims = {k: v for k, v in claims.items() if v is not None}
    return jwt.encode(claims, secret, algorithm="HS256")


# --- committed-data hygiene -------------------------------------------------------------------
# Many DB tests commit real rows (workspaces, files, chunks, embeddings, retrieval traces) through
# autocommit connections or the app's own pool. Left behind, they grow the shared test DB until the
# HNSW approximate-NN result drifts from the exact result (test_dense). These autouse fixtures delete
# every workspace created during a module (and everything scoped to it) when the module ends, and
# anything still left (the cross-module corpus cache) when the session ends. Seeded profile tables,
# extensions and schema are never touched.
import sys  # noqa: E402
from pathlib import Path  # noqa: E402

sys.path.insert(0, str(Path(__file__).resolve().parent / "integration"))


@pytest.fixture(scope="session", autouse=True)
def _purge_session_workspaces():
    if not DATABASE_URL_TEST:
        yield
        return
    from _db import purge_workspaces, workspace_ids

    before = workspace_ids(DATABASE_URL_TEST)
    yield
    purge_workspaces(DATABASE_URL_TEST, workspace_ids(DATABASE_URL_TEST) - before)


@pytest.fixture(scope="module", autouse=True)
def _purge_module_workspaces():
    if not DATABASE_URL_TEST:
        yield
        return
    from _db import PROTECTED_WORKSPACES, purge_workspaces, workspace_ids

    before = workspace_ids(DATABASE_URL_TEST)
    yield
    purge_workspaces(DATABASE_URL_TEST, workspace_ids(DATABASE_URL_TEST) - before - PROTECTED_WORKSPACES)
