"""A new customer's workspace is planned like any other.

Postgres looks a workspace up in its table statistics. They do not know a new one until the next ANALYZE, and for a value they
do not know the planner expects ONE row. It then compares every row of one table with every row of the next: a search over 3,000
passages took 8 to 18 seconds. So the statements (queries.WORKSPACE) and the policies (migration 0025) hide the value from the
planner. Timing would make a flaky test; this one compares plans. The largest workspace of the database, which the statistics
know, and one that does not exist must get the same plan with the same estimates.

The statements are recorded from real requests, so a new one that names the workspace openly fails here.
"""
from __future__ import annotations

import re
import uuid

import psycopg
import pytest
from _t13 import seed_sync
from conftest import DATABASE_URL_TEST, needs_db
from scribe_intel.retrieval import dense
from scribe_intel.retrieval.profiles import ALL_PROFILES
from test_evidence_bundle import auth, client  # noqa: F401 - `client` is a fixture

pytestmark = needs_db
TABLES = ("files source_versions index_generations active_indexes document_blocks chunks chunk_source_spans "
          "chunk_embeddings_1536 evidence_bundles evidence_items retrieval_traces retrieval_candidates").split()
JOIN = re.compile(r"\bjoin\b", re.IGNORECASE)


@pytest.fixture(scope="module")
def seeded():
    return seed_sync(DATABASE_URL_TEST)


def plan(conn: psycopg.Connection, sql: str, params, wid: str, workspace: str) -> str:
    """The plan of a recorded statement as the runtime role sees it, for another workspace than the recorded one."""
    swap = lambda v: workspace if str(v) == wid else v  # noqa: E731
    params = {k: swap(v) for k, v in params.items()} if isinstance(params, dict) else [swap(v) for v in params or ()]
    with conn.transaction(force_rollback=True):
        conn.execute("select set_config('app.workspace_id', %s, true)", (workspace,))
        conn.execute("set local role scribe_app")
        return "\n".join(r[0] for r in conn.execute("explain " + sql, params).fetchall())


async def test_every_statement_of_a_question_gets_the_same_plan_for_every_workspace(client, seeded, monkeypatch):  # noqa: F811
    wid = seeded["wa"]
    joins: dict[str, object] = {}
    real = psycopg.AsyncCursor.execute

    async def record(self, query, params=None, **kw):
        if isinstance(query, str) and JOIN.search(query):
            joins.setdefault(query, params)
        return await real(self, query, params, **kw)

    async def post(path: str, scope: str, **body):
        r = await client.post(path, json=body, headers=auth(wid, scope))
        assert r.status_code == 200, r.text
        return r.json()

    monkeypatch.setattr(psycopg.AsyncCursor, "execute", record)
    profile = "hybrid-rrf-rerank"  # the one the product uses
    question = "What does ERR_AUTH_403 mean and how many days of annual leave are there?"
    for p in ALL_PROFILES:
        await post("/retrieve", "retrieve", query=question, profile=p.name)
    monkeypatch.setattr(dense, "AUTO_ANN_THRESHOLD", 1)  # the search of a workspace with 20,000 passages or more
    found = await post("/retrieve", "retrieve", query=question, profile=profile, source_ids=list(seeded["a_ids"].values()))
    item = found["evidence"]["items"][0]
    await post("/evidence/open", "evidence_read", item_id=item["id"])
    await post("/retrieval/trace", "retrieval_trace_read", trace_id=found["trace_id"])
    await post("/verify", "verify", claims=[{"index": 0, "text": f"It means no access [{item['label']}]."}], bundles=[
        {"bundle_id": found["evidence"]["bundle_id"], "items": [{"label": item["label"], "item_id": item["id"]}]}])
    monkeypatch.undo()

    for needed in ("chunk_embeddings_1536", "fts_en", "chunk_source_spans", "evidence_items", "retrieval_candidates"):
        assert any(needed in sql for sql in joins), needed  # the requests above did reach the statements this is about
    with psycopg.connect(DATABASE_URL_TEST, autocommit=True) as conn:
        for table in TABLES:
            conn.execute(f"analyze {table}")
        largest = conn.execute("select workspace_id::text from chunks group by 1 order by count(*) desc limit 1").fetchone()[0]
        for sql, params in joins.items():
            assert plan(conn, sql, params, wid, str(uuid.uuid4())) == plan(conn, sql, params, wid, largest), sql
