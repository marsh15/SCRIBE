"""The queue of the Python engine: one leased step (T18), the sweep of expired leases, and the purge of deleted Sources (T20).
Scope `ingest_step`. No request names a workspace or a Source: both come from the claimed row (INV-15)."""

from __future__ import annotations

import os

from fastapi import APIRouter, Depends, HTTPException

from scribe_ingest.embedding import FakeEmbedderRefused, embedder_from_env
from scribe_ingest.ocr import OcrClientRefused, ocr_client_from_env

from .auth import Principal, require_scope
from .config import env_number, get_settings
from .db import get_pool

router = APIRouter()
STEP_BUDGET_S = env_number("INGEST_STEP_BUDGET_S", 240)


def _fail(status: int, code: str, message: str, retryable: bool) -> HTTPException:
    return HTTPException(status_code=status, detail={"error_code": code, "message": message, "retryable": retryable})


@router.post("/ingest/step")
async def ingest_step(principal: Principal = Depends(require_scope("ingest_step"))) -> dict:
    """Claim ONE job (any workspace; the workspace comes from the claimed row, never the request) and run it
    for up to STEP_BUDGET_S. Always 200 with an outcome; the caller re-fires while `more` is true."""
    from .ingest_steps import run_step

    settings = get_settings()
    try:
        embedder = embedder_from_env(settings.dsn)
    except FakeEmbedderRefused as exc:
        raise _fail(500, "FAKE_EMBEDDER_REFUSED", str(exc), False) from None
    try:
        ocr = ocr_client_from_env(settings.dsn)
    except OcrClientRefused as exc:
        raise _fail(500, "FAKE_OCR_REFUSED", str(exc), False) from None
    try:
        pool = await get_pool()
        async with pool.connection() as conn:
            return await run_step(conn, embedder, budget_s=STEP_BUDGET_S, ocr=ocr,
                                  blob_token=os.environ.get("BLOB_READ_WRITE_TOKEN", ""))
    except RuntimeError:
        raise _fail(503, "DATABASE_UNAVAILABLE", "database unavailable", True) from None


@router.post("/ingest/sweep")
async def ingest_sweep(principal: Principal = Depends(require_scope("ingest_step"))) -> dict:
    from .ingest_steps import more_work, sweep

    try:
        pool = await get_pool()
        async with pool.connection() as conn:
            requeued = await sweep(conn)
            return {"swept": len(requeued), "job_ids": requeued, "more": await more_work(conn)}
    except RuntimeError:
        raise _fail(503, "DATABASE_UNAVAILABLE", "database unavailable", True) from None


# ---------------------------------------------------------------- T20: purge of soft-deleted Sources

PURGE_GRACE_SECONDS = int(env_number("PURGE_GRACE_SECONDS", 24 * 3600))
PURGE_BUDGET_S = env_number("PURGE_BUDGET_S", 45)


@router.post("/ingest/purge")
async def ingest_purge(principal: Principal = Depends(require_scope("ingest_step"))) -> dict:
    """Purge soft-deleted Sources past the grace period: blobs of every version, then all rows (INV-14).
    Called by the daily sweep. Failures are recorded on the Source (purge_error_code / purge_last_error) and retried
    with backoff; the response always lists what happened."""
    from scribe_ingest.purge import blob_store_from_env, purge_pending

    try:
        pool = await get_pool()
        async with pool.connection() as conn:
            return await purge_pending(conn, blob_store_from_env(), older_than_seconds=PURGE_GRACE_SECONDS,
                                       budget_s=PURGE_BUDGET_S)
    except RuntimeError:
        raise _fail(503, "DATABASE_UNAVAILABLE", "database unavailable", True) from None
