import uuid
from contextlib import asynccontextmanager
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from scribe_intel import ingest_routes as routes


class Connection:
    def __init__(self):
        self.desired = None

    @asynccontextmanager
    async def transaction(self):
        previous = self.desired
        try:
            yield
        except BaseException:
            self.desired = previous
            raise

    async def execute(self, *_args):
        return SimpleNamespace(fetchone=AsyncMock(return_value=("name", "text/plain", "url", "key", None)))


async def test_mismatched_version_rolls_back_registration(monkeypatch):
    conn = Connection()
    @asynccontextmanager
    async def connection():
        yield conn

    async def register(*args, **kwargs):
        conn.desired = uuid.uuid4()
        return SimpleNamespace(id=conn.desired)

    monkeypatch.setattr(routes, "get_pool", AsyncMock(return_value=SimpleNamespace(connection=connection)))
    monkeypatch.setattr(routes, "get_settings", lambda: SimpleNamespace(dsn="test"))
    monkeypatch.setattr(routes, "embedder_from_env", lambda _: object())
    monkeypatch.setattr(routes, "ocr_client_from_env", lambda _: object())
    monkeypatch.setattr(routes, "_begin", AsyncMock())
    monkeypatch.setattr(routes, "download_private_blob", lambda *_: b"content")
    monkeypatch.setattr(routes, "register_version", register)
    with pytest.raises(HTTPException) as exc:
        await routes.ingest_source(routes.IngestSourceBody(source_id=1, version_id=uuid.uuid4()),
                                   SimpleNamespace(wid=str(uuid.uuid4()), sub="user"))
    assert exc.value.detail["error_code"] == "VERSION_MISMATCH"
    assert conn.desired is None

async def test_source_deadline_starts_before_download(monkeypatch):
    conn = Connection()
    @asynccontextmanager
    async def connection():
        yield conn

    monkeypatch.setattr(routes, "get_pool", AsyncMock(return_value=SimpleNamespace(connection=connection)))
    monkeypatch.setattr(routes, "get_settings", lambda: SimpleNamespace(dsn="test"))
    monkeypatch.setattr(routes, "embedder_from_env", lambda _: object())
    monkeypatch.setattr(routes, "ocr_client_from_env", lambda _: object())
    monkeypatch.setattr(routes, "_begin", AsyncMock())
    monkeypatch.setattr(routes, "download_private_blob", lambda *_: b"content")
    monkeypatch.setattr(routes, "register_version", AsyncMock(return_value=SimpleNamespace(id=uuid.uuid4())))
    monkeypatch.setattr(routes, "load_index_profile", AsyncMock(return_value=object()))
    ticks = iter([100.0, 150.0, 160.0])
    monkeypatch.setattr(routes, "time", SimpleNamespace(monotonic=lambda: next(ticks)))
    result = SimpleNamespace(status="ACTIVE", as_dict=lambda: {"timings_ms": {}})
    build = AsyncMock(return_value=result)
    monkeypatch.setattr(routes, "build_generation", build)
    await routes.ingest_source(routes.IngestSourceBody(source_id=1), SimpleNamespace(wid=str(uuid.uuid4()), sub="user"))
    assert build.await_args.kwargs["deadline"] == 100.0 + routes.TIME_BUDGET_S
