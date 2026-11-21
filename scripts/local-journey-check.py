"""Local journey check: seeded Source -> retrieve -> open the citation -> verify, then a second workspace is denied.

Runs the real FastAPI app in-process against a DISPOSABLE local database, with the fake embedder and fake reranker and with no
provider keys (it removes GOOGLE_GENERATIVE_AI_API_KEY and VOYAGE_API_KEY from its own environment). It is the closest local
stand-in for the browser journey, which needs real Clerk, Vercel Blob and Gemini credentials (docs/scribe2/local-journey.md).
It proves plumbing and isolation, not retrieval quality.

    scripts/apply-migrations.sh "$URL"      # URL's database name must contain 'test'; this DROPS schema public
    SCRIBE_ALLOW_FAKE_EMBEDDINGS=1 uv run --project intelligence python scripts/demo-seed/demo_seed.py \\
        --database-url "$URL" --user-id user_journey_a --only api-spec.md --embedder fake --apply
    uv run --project intelligence python scripts/local-journey-check.py "$URL"

Exit status 0 only if every assertion holds. The verifier is expected to report `no_provider` and the claim `UNVERIFIED`.
"""
from __future__ import annotations

import asyncio
import os
import sys
import time
import uuid
from urllib.parse import urlparse

import httpx
import jwt
import psycopg

USER_A = "user_journey_a"
USER_B = "user_journey_b"
SECRET = "local-journey-secret-0123456789-0123456789"
PROFILE = "hybrid-rrf-rerank-v2"
QUERY = "authentication token header"


def database_name(url: str) -> str:
    return urlparse(url).path.lstrip("/")


def token(workspace_id: str, user: str, scope: str) -> dict[str, str]:
    now = int(time.time())
    claims = {"sub": user, "wid": workspace_id, "scope": scope, "aud": "scribe-intel", "iat": now, "exp": now + 60}
    return {"authorization": "Bearer " + jwt.encode(claims, SECRET, algorithm="HS256")}


def check(ok: bool, what: str) -> None:
    print(("PASS  " if ok else "FAIL  ") + what)
    if not ok:
        raise SystemExit(1)


async def run(dsn: str) -> None:
    os.environ.update(DATABASE_URL=dsn, INTERNAL_SERVICE_SECRET=SECRET, SCRIBE_EMBEDDER="fake", SCRIBE_ALLOW_FAKE_EMBEDDINGS="1",
                      SCRIBE_RERANKER="fake", SCRIBE_ALLOW_FAKE_RERANKER="1")
    for key in ("GOOGLE_GENERATIVE_AI_API_KEY", "VOYAGE_API_KEY"):
        os.environ.pop(key, None)
    from scribe_intel import db
    from scribe_intel.app import create_app
    from scribe_intel.config import get_settings

    get_settings.cache_clear()
    workspace_b = str(uuid.uuid4())
    with psycopg.connect(dsn, autocommit=True) as conn:
        row = conn.execute("select w.id::text, f.id, f.status from files f join workspaces w on w.id = f.workspace_id "
                           "where f.user_id = %s order by f.id limit 1", (USER_A,)).fetchone()
        check(row is not None, f"{USER_A} has a seeded Source (run demo_seed.py first)")
        workspace_a, source_id, status = row
        check(status == "ready", f"the Source reached a visible ready state (status={status})")
        conn.execute("insert into workspaces(id, kind, owner_user_id) values (%s, 'personal', %s)", (workspace_b, USER_B))
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=create_app()), base_url="http://local") as client:
            found = await client.post("/retrieve", json={"query": QUERY, "profile": PROFILE, "source_ids": [source_id]},
                                      headers=token(workspace_a, USER_A, "retrieve"))
            check(found.status_code == 200 and bool(found.json()["evidence"]["items"]), "workspace A retrieves evidence from its Source")
            evidence = found.json()["evidence"]
            item = evidence["items"][0]

            opened = await client.post("/evidence/open", json={"item_id": item["id"]}, headers=token(workspace_a, USER_A, "evidence_read"))
            check(opened.status_code == 200 and bool(opened.json().get("quote")), "workspace A opens the citation and gets the stored quote")

            foreign = await client.post("/evidence/open", json={"item_id": item["id"]}, headers=token(workspace_b, USER_B, "evidence_read"))
            unknown = await client.post("/evidence/open", json={"item_id": str(uuid.uuid4())}, headers=token(workspace_b, USER_B, "evidence_read"))
            check(foreign.status_code == unknown.status_code == 404 and foreign.json() == unknown.json(),
                  "workspace B opening A's citation looks exactly like an unknown id (404, same body)")
            check(item["id"] not in foreign.text and (opened.json()["quote"] or "?") not in foreign.text, "the 404 body leaks nothing from the quote")

            stolen = await client.post("/retrieve", json={"query": QUERY, "profile": PROFILE, "source_ids": [source_id]},
                                       headers=token(workspace_b, USER_B, "retrieve"))
            check(stolen.status_code == 200 and not stolen.json()["evidence"]["items"], "workspace B retrieving A's source id gets no evidence")

            bundle = {"bundle_id": evidence["bundle_id"], "items": [
                {"label": i["label"], "item_id": i["id"], "source_version_id": i["source_version_id"]} for i in evidence["items"]]}
            verdict = await client.post("/verify", json={"bundles": [bundle], "claims": [
                {"index": 0, "text": f"The API authenticates with a token [{item['label']}]."}]}, headers=token(workspace_a, USER_A, "verify"))
            body = verdict.json()
            check(verdict.status_code == 200 and body["claims"][0]["status"] == "UNVERIFIED",
                  f"without a verifier model the claim is UNVERIFIED, never VERIFIED (status={body['claims'][0]['status']})")
            check(body["verifier"]["state"] == "no_provider", f"the verifier says why (state={body['verifier']['state']})")
    finally:
        await db.close_pool()
        get_settings.cache_clear()
        with psycopg.connect(dsn, autocommit=True) as conn:
            # what a retrieval by workspace B may have written, in dependency order (same order as the test helper purge_workspaces)
            for table in ("retrieval_traces", "retrieval_candidates", "evidence_items", "evidence_bundles", "rag_traces", "claim_verifications"):
                conn.execute(f"delete from {table} where workspace_id = %s", (workspace_b,))
            conn.execute("delete from workspaces where id = %s", (workspace_b,))


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    dsn = sys.argv[1]
    if "test" not in database_name(dsn) or urlparse(dsn).hostname not in ("localhost", "127.0.0.1", "::1"):
        print("refusing: the database must be local and its name must contain 'test'")
        return 2
    asyncio.run(run(dsn))
    print("OK: seeded Source -> retrieve -> citation -> verify, and a second workspace is denied (fake providers, no keys)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
