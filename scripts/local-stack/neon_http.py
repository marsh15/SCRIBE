"""The Neon serverless HTTP protocol in front of a plain local Postgres.

The web app reaches its database through `@neondatabase/serverless` over HTTP, which an ordinary Postgres does not speak.
This is the part of that protocol the driver uses: one query, or a batch that runs inside one transaction. Values travel
as Postgres text in both directions, so the driver's own encoding and type parsing run exactly as they do in production,
and row-level security sees the same transaction-local `set_config('app.workspace_id', ...)` that Neon would.
"""
from __future__ import annotations

import json
import threading
from typing import Any, Mapping
from urllib.parse import unquote, urlsplit

from psycopg import pq
from psycopg.conninfo import make_conninfo
from psycopg_pool import ConnectionPool

_ERROR_FIELDS = {
    "message": pq.DiagnosticField.MESSAGE_PRIMARY,
    "severity": pq.DiagnosticField.SEVERITY,
    "code": pq.DiagnosticField.SQLSTATE,
    "detail": pq.DiagnosticField.MESSAGE_DETAIL,
    "hint": pq.DiagnosticField.MESSAGE_HINT,
    "position": pq.DiagnosticField.STATEMENT_POSITION,
    "where": pq.DiagnosticField.CONTEXT,
    "schema": pq.DiagnosticField.SCHEMA_NAME,
    "table": pq.DiagnosticField.TABLE_NAME,
    "column": pq.DiagnosticField.COLUMN_NAME,
    "dataType": pq.DiagnosticField.DATATYPE_NAME,
    "constraint": pq.DiagnosticField.CONSTRAINT_NAME,
}
_ISOLATION = {"ReadUncommitted": "read uncommitted", "ReadCommitted": "read committed",
              "RepeatableRead": "repeatable read", "Serializable": "serializable"}


class QueryFailed(Exception):
    def __init__(self, fields: dict[str, str]) -> None:
        super().__init__(fields.get("message", "query failed"))
        self.fields = fields


def _parameter(value: Any) -> bytes | None:
    if value is None:
        return None
    if isinstance(value, bool):
        return b"true" if value else b"false"
    return (value if isinstance(value, str) else json.dumps(value)).encode()


def _execute(connection: pq.abc.PGconn, sql: str, params: list[Any]) -> dict[str, Any]:
    result = connection.exec_params(sql.encode(), [_parameter(p) for p in params])
    if result.status not in (pq.ExecStatus.TUPLES_OK, pq.ExecStatus.COMMAND_OK, pq.ExecStatus.EMPTY_QUERY):
        read = {name: result.error_field(field) for name, field in _ERROR_FIELDS.items()}
        raise QueryFailed({name: value.decode() for name, value in read.items() if value is not None})
    columns = range(result.nfields)

    def cell(row: int, column: int) -> str | None:
        value = result.get_value(row, column)
        return None if value is None else bytes(value).decode()

    return {
        "command": (result.command_status or b"").decode().split(" ")[0],
        "rowCount": result.command_tuples,
        "fields": [{"name": (result.fname(c) or b"").decode(), "dataTypeID": result.ftype(c)} for c in columns],
        "rows": [[cell(r, c) for c in columns] for r in range(result.ntuples)],
    }


def _begin(headers: Mapping[str, str]) -> str:
    sql = "begin"
    if level := _ISOLATION.get(headers.get("neon-batch-isolation-level", "")):
        sql += f" isolation level {level}"
    if headers.get("neon-batch-read-only") == "true":
        sql += " read only"
    if headers.get("neon-batch-deferrable") == "true":
        sql += " deferrable"
    return sql


class NeonHttp:
    """Each connection string keeps its own user and password, so the owner and the restricted runtime login stay separate."""

    def __init__(self, host: str, port: int, database: str) -> None:
        self._host, self._port, self._database = host, port, database
        self._pools: dict[str, ConnectionPool] = {}
        self._lock = threading.Lock()

    def _pool(self, connection_string: str) -> ConnectionPool:
        url = urlsplit(connection_string)
        if url.path.lstrip("/") != self._database:
            raise QueryFailed({"message": f"the local stack only serves the database {self._database}", "code": "3D000"})
        with self._lock:
            if url.netloc not in self._pools:
                conninfo = make_conninfo(host=self._host, port=self._port, dbname=self._database,
                                         user=unquote(url.username or ""), password=unquote(url.password or ""))
                self._pools[url.netloc] = ConnectionPool(conninfo, min_size=0, max_size=8, open=True,
                                                         kwargs={"autocommit": True})
            return self._pools[url.netloc]

    def run(self, headers: Mapping[str, str], body: dict[str, Any]) -> tuple[int, dict[str, Any]]:
        """HTTP status and JSON body for one driver request. A failed statement answers 400 with Postgres' own fields."""
        batch = "queries" in body
        try:
            with self._pool(headers.get("neon-connection-string", "")).connection() as conn:
                connection = conn.pgconn
                if not batch:
                    return 200, _execute(connection, body["query"], body.get("params") or [])
                _execute(connection, _begin(headers), [])
                try:
                    results = [_execute(connection, q["query"], q.get("params") or []) for q in body["queries"]]
                    _execute(connection, "commit", [])
                except QueryFailed:
                    connection.exec_(b"rollback")
                    raise
                return 200, {"results": results}
        except QueryFailed as failure:
            return 400, failure.fields

    def close(self) -> None:
        for pool in self._pools.values():
            pool.close()
