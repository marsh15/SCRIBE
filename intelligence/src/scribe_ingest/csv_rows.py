"""CSV parser (stdlib `csv`; named csv_rows to avoid shadowing the stdlib module).

Each data row is ONE `table` block:

    Table: <name> · Row <n> · <col>: <val> · <col>: <val>

* `row_number` is the 1-based number of the DATA row among non-blank records
  (the header, when present, is not counted). `meta["line"]` is the 1-based
  physical line where the record starts, `meta["lines"]` how many it takes, and
  `meta["raw"]` is the original record text exactly as in the file (including
  quoted newlines).
* Empty cells are omitted from the row text. Decimal commas stay as written.
* A quote that opens a cell and is never closed is part of the text. Otherwise
  that cell takes in the rows below it, up to the next quote or the end of the file.
* `name` (keyword) is the file name shown in the row text; callers pass it via
  `parse(data, mime, name=...)`. Default "table".
* Encoding: see `text.py`.
* Delimiter: csv.Sniffer plus a consistency check, fallback order , ; TAB |.
* Header: the first row is a header when at least one data row follows and either
  all its cells are non-empty, non-numeric, label-like (no 3+ digit runs) and
  unique, or it could be a header (blank cells, repeated or long names, years and
  months as in "FY2024") and some column below a name holds only numbers or dates.
  (csv.Sniffer.has_header is not used: unreliable.) Otherwise names
  column_1..column_n are generated (`generated_header=True`). A blank name is
  generated too, and a repeated one is numbered ("Score (2)").
* Title rows: up to MAX_TITLE_ROWS mostly empty rows above such a header ("Sales
  report", "Generated 2026-04-01") become blocks of their own without a row number.
* Rows beyond MAX_ROWS (5,000, DESIGN D21) are not indexed; the document gets
  `meta["truncated"]`, `meta["truncated_rows"]` and
  `warnings=["CSV_ROWS_TRUNCATED:<n>"]`.
"""

from __future__ import annotations

import csv
import io
import re
from collections import Counter
from typing import Iterator

from .errors import IngestError
from .model import Block, ParsedDocument, assemble
from .text import decode_with_encoding, encoding_warnings

MAX_ROWS = 5000
MAX_TITLE_ROWS = 10
CANDIDATE_DELIMITERS = [",", ";", "\t", "|"]
_NUMERIC = re.compile(r"^[+-]?(?=[.,\s]*\d)[\d.,\s]+%?$")
_DIGIT_RUN = re.compile(r"\d{3,}")
_CURRENCY = re.compile(r"^(?:[$€£₹]|[A-Z]{3}\b)|(?:[$€£₹]|\b[A-Z]{3})$")
_DATE_OR_TIME = re.compile(r"^\d{1,4}([-/.])\d{1,2}\1\d{1,4}(?:[T ]\d{1,2}:\d{2}.*)?$|^\d{1,2}:\d{2}(?::\d{2})?$")
_YEAR = re.compile(r"(?<!\d)(?:19|20)\d{2}(?!\d)")
_PERIOD = re.compile(r"^(?:\d{1,2}[-/.])?(?:19|20)\d{2}(?:[-/.]\d{1,2})?$")  # 2024, 2024-02, 02/2024, 2023/24
_EXCEL_HINT = re.compile(r"^sep=.$")  # Excel's own first line; it names the delimiter

# The default limit of 131,072 characters per cell rejected the whole file. The size of an upload is limited already.
csv.field_size_limit(2**31 - 1)


def _records(text: str, delimiter: str, limit: int | None = None) -> list[list[str]]:
    out: list[list[str]] = []
    for row in csv.reader(io.StringIO(text, newline=""), delimiter=delimiter):
        if any(c.strip() for c in row):
            out.append(row)
        if limit and len(out) >= limit:
            break
    return out


def _score(text: str, delimiter: str) -> tuple[float, int]:
    rows = _records(text, delimiter, 60)
    if not rows:
        return (0.0, 0)
    counts = Counter(len(r) for r in rows)
    modal, freq = max(counts.items(), key=lambda kv: (kv[1], kv[0]))
    if modal < 2:
        return (0.0, 0)
    return (freq / len(rows), modal)


def _sniff_delimiter(text: str) -> str:
    sample = text[:32768]
    scores = {d: _score(sample, d) for d in CANDIDATE_DELIMITERS}
    best = max(CANDIDATE_DELIMITERS, key=lambda d: scores[d])  # ties -> earlier in fallback order
    if scores[best] == (0.0, 0):
        return ","
    try:
        sniffed = csv.Sniffer().sniff(sample, delimiters="".join(CANDIDATE_DELIMITERS)).delimiter
        if scores.get(sniffed) == scores[best]:
            return sniffed
    except csv.Error:
        pass
    return best


def _is_label(cell: str) -> bool:
    c = cell.strip()
    return bool(c) and not _NUMERIC.match(c) and not _DIGIT_RUN.search(c) and len(c) <= 60


def _is_value(cell: str) -> bool:
    """A number, an amount, a date or a time: something a column holds, not the name of a column."""
    return bool(_NUMERIC.match(_CURRENCY.sub("", cell).strip()) or _DATE_OR_TIME.match(cell))


def _could_be_label(cell: str) -> bool:
    if not cell or _PERIOD.match(cell):
        return True
    return not _is_value(cell) and not _DIGIT_RUN.search(_YEAR.sub("", cell)) and len(cell) <= 300


def _names_values(first: list[str], following: list[list[str]]) -> bool:
    """Some column has a name on top and only values below it."""
    for i, name in enumerate(first):
        below = [r[i] for r in following if i < len(r) and r[i]]
        if not name or not below or not all(map(_is_value, below)):
            continue
        if not _is_value(name) or (_PERIOD.match(name) and not any(map(_PERIOD.match, below))):
            return True
    return False


def _filled(row: list[str]) -> int:
    return sum(map(bool, row))


def _header_index(records: list[list[str]]) -> int | None:
    """Index of the header row among the first records, or None when the file has none."""
    rows = [[c.strip() for c in r] for r in records[: MAX_TITLE_ROWS + 21]]
    first, following = rows[0], rows[1:21]
    if not following:
        return None
    widths = Counter(map(_filled, rows))
    width = max((w for w, n in widths.items() if n > 1), default=max(widths))
    if all(map(_is_label, first)) and len({c.lower() for c in first}) == len(first) and (len(first) > 1 or width == 1):
        return 0
    for i, row in enumerate(rows[:-1]):
        if _filled(row) * 2 > width:
            is_header = all(map(_could_be_label, row)) and _names_values(row, rows[i + 1 : i + 21])
            return i if is_header else None
        if i == MAX_TITLE_ROWS:
            break
    return None


def _column_names(header: list[str], width: int) -> list[str]:
    names: list[str] = []
    seen: Counter[str] = Counter()
    for i in range(width):
        name = " ".join(header[i].split()) if i < len(header) else ""
        name = name or f"column_{i + 1}"
        seen[name] += 1
        names.append(name if seen[name] == 1 else f"{name} ({seen[name]})")
    return names


def _is_open(record: list[str], delimiter: str) -> bool:
    """Whether a quoted cell in these lines does not end where a cell ends. Blanks may stand behind its closing quote."""
    blanks = re.compile(rf'"[ \t]+(?={re.escape(delimiter)}|[\r\n]|$)')
    try:
        list(csv.reader((blanks.sub('"', ln) for ln in record), delimiter=delimiter, strict=True))
    except csv.Error:
        return True
    return False


def _rows(lines: list[str], delimiter: str) -> Iterator[tuple[list[str], int, int]]:
    """Every record: its cells, its first and its last line. When a quote was left open, its line is read with the quote as
    text, and reading goes on with the next line."""
    first, spare = 0, 10 * len(lines)  # lines that may be read again, so that no file takes the square of its length
    while first < len(lines):
        start = first
        reader = csv.reader((lines[i] for i in range(start, len(lines))), delimiter=delimiter)
        for row in reader:
            last = start + reader.line_num - 1
            if last > first and spare > 0 and _is_open(lines[first : last + 1], delimiter):
                spare -= last - first
                yield next(csv.reader([lines[first]], delimiter=delimiter, quoting=csv.QUOTE_NONE)), first, first
                first += 1
                break
            yield row, first, last
            first = last + 1
        else:
            return


def parse_csv(data: bytes, *, name: str = "table") -> ParsedDocument:
    text, encoding = decode_with_encoding(data)
    if not text.strip():
        raise IngestError("EMPTY_EXTRACTION", "The file is empty.")
    delimiter = _sniff_delimiter(text)

    lines = list(io.StringIO(text, newline=""))
    records: list[tuple[list[str], dict[str, int | str]]] = []  # cells, and where they are in the file
    try:
        for row, start, end in _rows(lines, delimiter):
            if not any(c.strip() for c in row) or (start == 0 and _EXCEL_HINT.match(lines[0].strip())):
                continue
            raw = "".join(lines[start : end + 1]).rstrip("\r\n")
            records.append((row, {"raw": raw, "line": start + 1, "lines": end - start + 1}))
    except csv.Error as exc:
        raise IngestError("INVALID_DOCUMENT", "This CSV file could not be read.") from exc
    if not records:
        raise IngestError("EMPTY_EXTRACTION", "No readable text was found in this file.")

    at = _header_index([r[0] for r in records])
    generated = at is None
    header = [] if at is None else records[at][0]
    data_records = records if at is None else records[at + 1 :]
    width = max(len(header), *(len(r[0]) for r in data_records))
    expected = width if generated else len(header)
    ragged_any = any(len(r[0]) != expected for r in data_records)
    names = _column_names(header, width)

    blocks: list[Block] = [
        Block(
            type="table",
            text=" · ".join([f"Table: {name}", *(" ".join(c.split()) for c in cells if c.strip())]),
            meta=dict(place),
        )
        for cells, place in records[: at or 0]
    ]
    total = 0
    for cells, place in data_records:
        total += 1
        if total > MAX_ROWS:
            continue
        ragged = len(cells) != expected
        parts = [f"Table: {name}", f"Row {total}"]
        for i, val in enumerate(cells):
            v = " ".join(val.split())
            if v:
                parts.append(f"{names[i]}: {v}")
        blocks.append(
            Block(
                type="table",
                text=" · ".join(parts),
                row_number=total,
                meta={
                    **place,
                    "cells": [c.strip() for c in cells] + [""] * (width - len(cells)),
                    "ragged": ragged,
                },
            )
        )
    if not blocks:
        raise IngestError("EMPTY_EXTRACTION", "No readable text was found in this file.")

    truncated_rows = max(0, total - MAX_ROWS)
    doc = assemble(blocks, warnings=encoding_warnings(encoding))
    doc.meta = {
        "encoding": encoding,
        "delimiter": delimiter,
        "header": names,
        "generated_header": generated,
        "ragged": ragged_any,
        "rows": min(total, MAX_ROWS),
        "truncated": truncated_rows > 0,
        "truncated_rows": truncated_rows,
    }
    if truncated_rows:
        doc.warnings.append(f"CSV_ROWS_TRUNCATED:{truncated_rows}")
    return doc
