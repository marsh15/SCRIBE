"""One local process that stands in for every hosted provider and also serves the real Python service at /api/py.

Started by run.mjs. It listens on 127.0.0.1 only, talks to one local Postgres database, and never leaves this machine: the
real service's own calls to Google, Voyage and Vercel Blob are routed back to the stand-ins below by the same table the
web app uses (provider-routes.json), and any other host is refused.

/control lets an end-to-end test make a provider fail, slow down or return a scripted answer.
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, AsyncIterator, Iterator

import httpx
import psycopg
import uvicorn
from fastapi import FastAPI, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import models  # noqa: E402
from blob_store import BlobError, BlobStore  # noqa: E402
from neon_http import NeonHttp  # noqa: E402

ROUTES: dict[str, str] = json.loads((HERE / "provider-routes.json").read_text())
LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}


def route_provider_calls(port: int) -> None:
    """The Python half of network-hook.cjs: send this process' own provider calls to the stand-ins, refuse the rest."""
    def target(url: httpx.URL) -> httpx.URL:
        if url.host in LOCAL_HOSTS:
            return url
        wildcard = next((key for key in ROUTES if key.startswith("*.") and url.host.endswith(key[1:])), "")
        prefix = ROUTES.get(url.host) or ROUTES.get(wildcard, "").replace("{host}", url.host)
        if not prefix:
            raise httpx.ConnectError(f"The local stack blocked a request to {url.host}")
        path = url.raw_path.decode()
        return httpx.URL(f"http://127.0.0.1:{port}{prefix}{path}")

    send_sync, send_async = httpx.HTTPTransport.handle_request, httpx.AsyncHTTPTransport.handle_async_request

    def handle(self: httpx.HTTPTransport, request: httpx.Request) -> httpx.Response:
        request.url = target(request.url)
        return send_sync(self, request)

    async def handle_async(self: httpx.AsyncHTTPTransport, request: httpx.Request) -> httpx.Response:
        request.url = target(request.url)
        return await send_async(self, request)

    httpx.HTTPTransport.handle_request = handle  # type: ignore[method-assign]
    httpx.AsyncHTTPTransport.handle_async_request = handle_async  # type: ignore[method-assign]


class Controls:
    """What a test asked for. Everything is used up as it is consumed, and `reset` clears the rest."""

    def __init__(self) -> None:
        self.reset()

    def reset(self) -> None:
        self.faults: list[dict[str, Any]] = []
        self.answers: list[str] = []
        self.ocr_pages: list[str] = []
        self.token_delay_ms = 0
        self.calls: dict[str, int] = {}

    def take_fault(self, path: str) -> dict[str, Any] | None:
        for fault in self.faults:
            if fault["path"] in path and fault["times"] > 0:
                fault["times"] -= 1
                return fault
        return None


def create_app(database_url: str, blob_token: str, data: Path, clerk: dict[str, Any], app_url: str) -> FastAPI:
    from scribe_intel.app import create_app as create_python_service
    from scribe_intel.db import close_pool

    postgres = httpx.URL(database_url)
    neon = NeonHttp(postgres.host, postgres.port or 5432, postgres.path.lstrip("/"))
    controls = Controls()

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        yield
        neon.close()
        await close_pool()

    app = FastAPI(title="Scribe local stack", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.middleware("http")
    async def only_the_app(request: Request, call_next):  # type: ignore[no-untyped-def]
        """Any website that is open in the same browser can send requests here too. The browser names it in the origin."""
        if request.headers.get("origin", app_url) != app_url:
            return JSONResponse({"error": "The local stack answers only its own app."}, status_code=403)
        return await call_next(request)

    @app.middleware("http")
    async def faults(request: Request, call_next):  # type: ignore[no-untyped-def]
        path = request.url.path
        controls.calls[path] = controls.calls.get(path, 0) + 1
        fault = None if path.startswith("/control") else controls.take_fault(path)
        if fault:
            await asyncio.sleep(fault.get("delay_ms", 0) / 1000)
            if fault.get("status"):
                return JSONResponse({"error": {"code": fault["status"], "message": fault.get("message", "injected by a test")}},
                                    status_code=fault["status"])
        return await call_next(request)

    # The browser uploads straight to the blob store and loads the sign-in script from here, both cross-origin.
    app.add_middleware(CORSMiddleware, allow_origins=[app_url], allow_methods=["*"], allow_headers=["*"])

    @app.exception_handler(BlobError)
    async def blob_error(_: Request, error: BlobError) -> JSONResponse:
        return JSONResponse({"error": {"code": error.code, "message": error.message}}, status_code=error.status)

    @app.get("/healthz")
    async def health() -> dict[str, bool]:
        return {"ok": True}

    @app.post("/neon/sql")
    async def sql(request: Request) -> JSONResponse:
        status, body = await run_in_threadpool(neon.run, request.headers, await request.json())
        return JSONResponse(body, status_code=status)

    app.include_router(BlobStore(data / "blobs", blob_token).router())

    # ---------------------------------------------------------------- models

    @app.post("/voyage/v1/rerank")
    async def rerank(request: Request) -> dict[str, Any]:
        body = await request.json()
        ranked = models.rerank(body["query"], body["documents"])[: body.get("top_k") or None]
        return {"object": "list", "data": ranked, "model": body["model"], "usage": {"total_tokens": 0}}

    @app.post("/gemini/v1beta/models/{call}")
    async def gemini(request: Request, call: str) -> Any:
        body = await request.json()
        method = call.partition(":")[2]
        if method == "batchEmbedContents":
            return {"embeddings": [{"values": _embed(item)} for item in body["requests"]]}
        if method == "embedContent":
            return {"embedding": {"values": _embed(body)}}
        if method == "streamGenerateContent":
            parts, scripted = models.chat_reply(body, controls.answers[0] if controls.answers else None)
            if scripted:
                controls.answers.pop(0)
            return StreamingResponse(_stream(body, parts, controls), media_type="text/event-stream")
        parts = body["contents"][-1]["parts"]
        if any("inline_data" in part for part in parts):  # a scanned page: this machine has no text recognition
            text = controls.ocr_pages.pop(0) if controls.ocr_pages else ""
        else:
            text = json.dumps(models.verify("".join(part.get("text", "") for part in parts)))
        reply = [{"text": text}]
        return {"candidates": [{"content": {"role": "model", "parts": reply}, "finishReason": "STOP", "index": 0}],
                "usageMetadata": models.usage(body, reply)}

    # ---------------------------------------------------------------- sign-in (Clerk stand-in)

    @app.get("/clerk/clerk.browser.js")
    async def clerk_script() -> FileResponse:
        return FileResponse(HERE / "clerk-browser.js", media_type="text/javascript", headers={"cache-control": "no-store"})

    @app.get("/clerk/sessions")
    async def clerk_sessions() -> list[dict[str, Any]]:
        return clerk["sessions"]

    @app.get("/clerk/backend/v1/jwks")
    async def clerk_signing_keys() -> dict[str, Any]:
        return {"keys": clerk["keys"]}

    # ---------------------------------------------------------------- test controls

    @app.post("/control/reset")
    async def reset() -> dict[str, bool]:
        controls.reset()
        return {"ok": True}

    @app.post("/control/forget")
    async def forget() -> dict[str, bool]:
        """Delete every source, conversation and request count, so that a test starts like a new account."""
        def empty_tables() -> None:
            with psycopg.connect(database_url, autocommit=True) as conn:
                conn.execute("truncate files, chats, rate_limits, usage_events cascade")

        await run_in_threadpool(empty_tables)
        return {"ok": True}

    @app.post("/control/fault")
    async def add_fault(request: Request) -> dict[str, bool]:
        """{path, status?, times?, delay_ms?, message?}: the next `times` requests whose path contains `path` fail or wait."""
        controls.faults.append({"times": 1, **await request.json()})
        return {"ok": True}

    @app.post("/control/script")
    async def script(request: Request) -> dict[str, bool]:
        """{answers?, ocr_pages?, token_delay_ms?}: exact model answers, page transcriptions, and the streaming speed."""
        body = await request.json()
        controls.answers += body.get("answers", [])
        controls.ocr_pages += body.get("ocr_pages", [])
        controls.token_delay_ms = body.get("token_delay_ms", controls.token_delay_ms)
        return {"ok": True}

    @app.get("/control/calls")
    async def calls() -> dict[str, int]:
        return controls.calls

    app.mount("/", create_python_service())
    return app


def _embed(request: dict[str, Any]) -> list[float]:
    text = "".join(part.get("text", "") for part in request["content"]["parts"])
    return models.embed(text, request.get("outputDimensionality") or 3072)


async def _stream(body: dict[str, Any], parts: list[dict[str, Any]], controls: Controls) -> AsyncIterator[str]:
    events: Iterator[str] = models.stream_events(body, parts)
    for event in events:
        yield event
        await asyncio.sleep(controls.token_delay_ms / 1000)


def main() -> None:
    port, database_url = int(os.environ["LOCAL_STACK_PORT"]), os.environ["LOCAL_STACK_DATABASE_URL"]
    url = httpx.URL(database_url)
    if url.host not in LOCAL_HOSTS or not any(word in url.path for word in ("local", "test")):
        raise SystemExit("refusing: the local stack needs a database on localhost whose name contains 'local' or 'test'")
    route_provider_calls(port)
    app = create_app(database_url, os.environ["BLOB_READ_WRITE_TOKEN"], Path(os.environ["LOCAL_STACK_DATA"]),
                     json.loads(os.environ["LOCAL_STACK_CLERK"]), os.environ["LOCAL_STACK_APP_URL"])
    # Next keeps its connections open for 5 idle seconds, which is uvicorn's limit too. A request in that moment met a closed connection.
    uvicorn.run(app, host="127.0.0.1", port=port, log_level="warning", timeout_keep_alive=60)


if __name__ == "__main__":
    main()
