"""A private Vercel Blob store on local disk.

It implements what Scribe uses: client uploads with a signed token (single and multipart), the signed
`blob.upload-completed` callback, private downloads with a bearer token, metadata and delete. A client token is checked
the way Vercel documents it (signature, expiry, exact pathname, allowed content type, maximum size), so a mistake in the
token the app issues fails here too instead of passing silently.
"""
from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import time
import uuid
from datetime import datetime, timezone
from email.utils import format_datetime
from pathlib import Path
from typing import Any
from urllib.parse import quote, unquote, urlsplit

import httpx
from fastapi import APIRouter, BackgroundTasks, Request
from fastapi.responses import JSONResponse, Response

CALLBACK_ATTEMPTS = 3


class BlobError(Exception):
    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


def _sign(payload: str, secret: str) -> str:
    return hmac.new(secret.encode(), payload.encode(), hashlib.sha256).hexdigest()


class BlobStore:
    def __init__(self, root: Path, token: str) -> None:
        self._token = token
        self._store = token.split("_")[3]
        self._root = root / self._store
        self._root.mkdir(parents=True, exist_ok=True)
        self._uploads: dict[str, dict[int, bytes]] = {}

    # ---------------------------------------------------------------- files: named by hash, so no pathname can escape

    def _files(self, pathname: str) -> tuple[Path, Path]:
        name = hashlib.sha256(pathname.encode()).hexdigest()
        return self._root / f"{name}.bin", self._root / f"{name}.json"

    def _describe(self, pathname: str) -> dict[str, Any]:
        url = f"https://{self._store}.private.blob.vercel-storage.com/{quote(pathname)}"
        name = pathname.rsplit("/", 1)[-1]
        return {"url": url, "downloadUrl": f"{url}?download=1", "pathname": pathname,
                "contentDisposition": f'inline; filename="{quote(name)}"'}

    def _write(self, pathname: str, body: bytes, content_type: str) -> dict[str, Any]:
        data, meta = self._files(pathname)
        stored = {"pathname": pathname, "contentType": content_type, "size": len(body),
                  "etag": f'"{hashlib.md5(body, usedforsecurity=False).hexdigest()}"',
                  "uploadedAt": datetime.now(timezone.utc).isoformat()}
        data.write_bytes(body)
        meta.write_text(json.dumps(stored))
        return {**self._describe(pathname), "contentType": content_type, "etag": stored["etag"]}

    def _read_meta(self, pathname: str) -> dict[str, Any]:
        meta = self._files(pathname)[1]
        if not meta.exists():
            raise BlobError(404, "not_found", "The requested blob does not exist")
        return json.loads(meta.read_text())

    def pathname_of(self, url_or_pathname: str) -> str:
        if url_or_pathname.startswith("https://"):
            return unquote(urlsplit(url_or_pathname).path.lstrip("/"))
        return url_or_pathname

    # ---------------------------------------------------------------- tokens

    def _authorize(self, request: Request, pathname: str | None = None, content_type: str = "", size: int = 0) -> dict[str, Any]:
        """{} for the read-write token, the signed payload for a client token. Anything else is refused."""
        token = request.headers.get("authorization", "").removeprefix("Bearer ")
        if hmac.compare_digest(token, self._token):
            return {}
        parts = token.split("_", 4)
        if pathname is None or len(parts) != 5 or parts[:3] != ["vercel", "blob", "client"] or parts[3] != self._store:
            raise BlobError(403, "forbidden", "Access denied, please provide a valid token for this resource")
        signature, _, payload = base64.b64decode(parts[4]).decode().partition(".")
        if not hmac.compare_digest(signature, _sign(payload, self._token)):
            raise BlobError(403, "forbidden", "Access denied, please provide a valid token for this resource")
        claims = json.loads(base64.b64decode(payload))
        if claims["validUntil"] < time.time() * 1000:
            raise BlobError(400, "client_token_expired", "Token expired")
        if claims["pathname"] != pathname:
            raise BlobError(400, "client_token_pathname_mismatch", '"pathname" does not match the token payload')
        allowed = claims.get("allowedContentTypes")
        if allowed and content_type not in allowed:
            raise BlobError(400, "content_type_not_allowed", f'"contentType" {content_type} is not allowed')
        limit = claims.get("maximumSizeInBytes")
        if limit is not None and size > limit:
            raise BlobError(400, "file_too_large", f"the file length cannot be greater than {limit} bytes")
        return claims

    async def _finish(self, request: Request, tasks: BackgroundTasks, pathname: str, body: bytes) -> dict[str, Any]:
        content_type = request.headers.get("x-content-type", "application/octet-stream")
        claims = self._authorize(request, pathname, content_type, len(body))
        if not claims and request.headers.get("x-add-random-suffix") == "1":
            stem, dot, extension = pathname.rpartition(".")
            pathname = f"{stem}-{uuid.uuid4().hex}{dot}{extension}" if dot else f"{pathname}-{uuid.uuid4().hex}"
        blob = await asyncio.to_thread(self._write, pathname, body, content_type)
        if callback := claims.get("onUploadCompleted"):
            tasks.add_task(self._notify, callback["callbackUrl"], blob, callback.get("tokenPayload"))
        return blob

    async def _notify(self, url: str, blob: dict[str, Any], token_payload: str | None) -> None:
        """The webhook that moves a Source out of `uploading`. Vercel retries a failed one, so this does as well."""
        event = {"type": "blob.upload-completed", "payload": {"blob": blob, "tokenPayload": token_payload}}
        body = json.dumps(event, separators=(",", ":"), ensure_ascii=False)
        headers = {"content-type": "application/json", "x-vercel-signature": _sign(body, self._token)}
        async with httpx.AsyncClient(timeout=30) as client:
            for attempt in range(CALLBACK_ATTEMPTS):
                try:
                    if (await client.post(url, content=body.encode(), headers=headers)).is_success:
                        return
                except httpx.HTTPError:
                    pass
                await asyncio.sleep(2**attempt)
        print(f"[local-stack] upload callback to {url} failed {CALLBACK_ATTEMPTS} times", flush=True)

    # ---------------------------------------------------------------- HTTP

    def router(self) -> APIRouter:
        router = APIRouter()

        @router.put("/vercel/api/blob")
        @router.put("/vercel/api/blob/")
        async def put(request: Request, pathname: str, tasks: BackgroundTasks) -> dict[str, Any]:
            return await self._finish(request, tasks, pathname, await request.body())

        @router.get("/vercel/api/blob")
        @router.get("/vercel/api/blob/")
        async def head(request: Request, url: str) -> dict[str, Any]:
            self._authorize(request)
            meta = self._read_meta(self.pathname_of(url))
            return {**self._describe(meta["pathname"]), "cacheControl": "public, max-age=2592000",
                    **{key: meta[key] for key in ("size", "contentType", "uploadedAt", "etag")}}

        @router.post("/vercel/api/blob/mpu")
        async def multipart(request: Request, pathname: str, tasks: BackgroundTasks) -> dict[str, Any]:
            action = request.headers.get("x-mpu-action")
            if action == "create":
                self._authorize(request, pathname, request.headers.get("x-content-type", "application/octet-stream"))
                upload_id = uuid.uuid4().hex
                self._uploads[upload_id] = {}
                return {"uploadId": upload_id, "key": pathname}
            parts = self._uploads.get(request.headers.get("x-mpu-upload-id", ""))
            if parts is None:
                raise BlobError(404, "not_found", "The multipart upload does not exist")
            if action == "upload":
                self._authorize(request, pathname, request.headers.get("x-content-type", "application/octet-stream"))
                body = await request.body()
                parts[int(request.headers["x-mpu-part-number"])] = body
                return {"etag": hashlib.md5(body, usedforsecurity=False).hexdigest()}
            wanted = [part["partNumber"] for part in await request.json()]
            if sorted(wanted) != sorted(parts):
                raise BlobError(400, "bad_request", "The completed parts do not match the uploaded parts")
            blob = await self._finish(request, tasks, pathname, b"".join(parts[number] for number in sorted(parts)))
            del self._uploads[request.headers["x-mpu-upload-id"]]
            return blob

        @router.post("/vercel/api/blob/delete")
        async def delete(request: Request) -> JSONResponse:
            self._authorize(request)
            for url in (await request.json())["urls"]:
                for file in self._files(self.pathname_of(url)):
                    file.unlink(missing_ok=True)
            return JSONResponse(None)

        @router.get("/blob-store/{host}/{pathname:path}")
        async def download(request: Request, host: str, pathname: str) -> Response:
            if host != f"{self._store}.private.blob.vercel-storage.com":
                raise BlobError(404, "store_not_found", "This store does not exist")
            self._authorize(request)
            meta = self._read_meta(pathname)
            headers = {"etag": meta["etag"], "cache-control": "private, no-cache",
                       "last-modified": format_datetime(datetime.fromisoformat(meta["uploadedAt"]), usegmt=True)}
            if request.headers.get("if-none-match") == meta["etag"]:
                return Response(status_code=304, headers=headers)
            body = await asyncio.to_thread(self._files(pathname)[0].read_bytes)
            return Response(body, media_type=meta["contentType"], headers=headers)

        return router
