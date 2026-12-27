"""CSV parser: the six plan edge cases plus golden-v1 evidence matching.

CSV golden quotes are RAW CSV LINES, but a row block is rendered as
`Table: <name> · Row <n> · <col>: <val> · ...`, so a raw line is never a
substring of the rendered text. `row_matches_quote` therefore accepts a quote
when the raw line's non-empty cell values appear, in order, in ONE row block's
normalized text (delimiter taken from the document meta, quoting handled by
csv). The check is strict: every cell must be present and in order. Separately
`meta["raw"]` is asserted to equal the quote exactly.
"""

from __future__ import annotations

import csv
import io
import json
import time

import pytest
from _helpers import CORPUS, GOLDEN
from scribe_eval.normalize import normalize
from scribe_ingest import IngestError, parse
from scribe_ingest.csv_rows import _is_value

MIME = "text/csv"


def row_matches_quote(block, quote: str, delimiter: str) -> bool:
    cells = next(csv.reader(io.StringIO(quote), delimiter=delimiter))
    hay = normalize(block.text)
    at = 0
    for cell in cells:
        c = normalize(cell)
        if not c:
            continue
        i = hay.find(c, at)
        if i < 0:
            return False
        at = i + len(c)
    return True


def _parse(name: str):
    return parse((CORPUS / name).read_bytes(), MIME, name=name)


def _entries():
    seen, out = set(), []
    for line in GOLDEN.read_text().splitlines():
        case = json.loads(line)
        for ev in case["evidence"]:
            if ev["doc"].endswith(".csv") and (ev["doc"], ev["quote"]) not in seen:
                seen.add((ev["doc"], ev["quote"]))
                out.append(pytest.param(ev["doc"], ev["quote"], id=f"{case['id']}-{ev['doc']}"))
    return out


ENTRIES = _entries()


def test_entries_collected():
    assert len(ENTRIES) >= 8


@pytest.mark.parametrize("doc,quote", ENTRIES)
def test_golden_quote_matches_one_row(doc, quote):
    parsed = _parse(doc)
    delim = parsed.meta["delimiter"]
    hits = [b for b in parsed.blocks if row_matches_quote(b, quote, delim)]
    assert hits, f"no row block matches {quote!r}"
    assert any(b.meta["raw"] == quote for b in hits), "meta['raw'] must be the original line"
    assert all(b.page is None and b.bbox is None and b.type == "table" for b in hits)


def test_rendered_text_does_not_contain_raw_line():
    """Documents the D17 hazard: raw-line quotes are NOT substrings of row text."""
    parsed = _parse("benefits-table.csv")
    q = "BEN-DEN-01,Dental,Employees after probation,50,600,90"
    assert not any(normalize(q) in normalize(b.text) for b in parsed.blocks)


def test_corpus_header_and_row_text():
    p = _parse("benefits-table.csv")
    assert p.meta["header"][0] == "benefit_code" and not p.meta["generated_header"]
    b = next(b for b in p.blocks if b.meta["raw"].startswith("BEN-HLT-01"))
    assert b.text == (
        "Table: benefits-table.csv · Row 1 · benefit_code: BEN-HLT-01 · benefit: Health insurance (basic)"
        " · eligibility: All employees · employer_pays_pct: 85 · waiting_period_days: 0"
    )  # empty annual_cap_eur omitted
    assert b.row_number == 1 and b.meta["line"] == 2


def test_bom_semicolon_decimal_commas():
    p = _parse("price-list-2026.csv")
    assert p.meta["delimiter"] == ";" and p.meta["encoding"] == "utf-8-sig"
    assert p.meta["header"][0] == "sku"  # BOM stripped
    b = next(b for b in p.blocks if b.meta["raw"].startswith("NW-PAL-120"))
    assert "price_eur: 14,90" in b.text


def test_no_header_and_ragged_rows():
    p = _parse("office-locations.csv")
    assert p.meta["generated_header"] is True and p.meta["ragged"] is True
    assert p.meta["header"][:3] == ["column_1", "column_2", "column_3"]
    assert len(p.meta["header"]) == 8  # widest row
    first = p.blocks[0]
    assert first.row_number == 1 and first.text.startswith("Table: office-locations.csv · Row 1 · column_1: HQ")
    lyon = next(b for b in p.blocks if b.meta["raw"].startswith("D-LYS"))
    assert "column_8: 6 loading doors" in lyon.text and not lyon.meta["ragged"]  # full width
    milan = next(b for b in p.blocks if b.meta["raw"].startswith("D-MIL"))
    assert milan.meta["ragged"] and milan.text.endswith("column_5: Giulia Ferrara")


def test_excel_on_windows_saves_windows_1252():
    p = parse("id,city,fee\n1,Z\xfcrich,5 €\n".encode("cp1252"), MIME)
    assert p.meta["encoding"] == "cp1252" and p.warnings == []
    assert "city: Z\xfcrich · fee: 5 €" in p.blocks[0].text


def test_quoted_newline_and_default_name():
    p = parse(b'id,note\n1,"line one\nline two"\n2,plain\n', MIME)
    assert len(p.blocks) == 2
    assert p.blocks[0].text == "Table: table · Row 1 · id: 1 · note: line one line two"
    assert p.blocks[0].meta["raw"] == '1,"line one\nline two"'
    assert [(b.meta["line"], b.meta["lines"]) for b in p.blocks] == [(2, 2), (4, 1)]


def test_leading_bom_and_crlf():
    p = parse(b"\xef\xbb\xbfa,b\r\n1,2\r\n3,4\r\n", MIME)
    assert p.meta["header"] == ["a", "b"] and len(p.blocks) == 2
    assert p.blocks[1].meta["raw"] == "3,4"


def test_tab_and_pipe_delimiters():
    assert parse(b"a\tb\n1\t2\n", MIME).meta["delimiter"] == "\t"
    assert parse(b"a|b\n1|2\n", MIME).meta["delimiter"] == "|"


def test_rows_longer_than_header_get_generated_names():
    p = parse(b"a,b\n1,2,3\n4,5\n", MIME)
    assert p.meta["ragged"] and "column_3: 3" in p.blocks[0].text


def test_truncation_at_5000_rows():
    body = "id,v\n" + "".join(f"{i},x{i}\n" for i in range(1, 5002))
    p = parse(body.encode(), MIME)
    assert len(p.blocks) == 5000
    assert p.blocks[-1].row_number == 5000
    assert p.meta["truncated"] is True and p.meta["truncated_rows"] == 1
    assert p.warnings == ["CSV_ROWS_TRUNCATED:1"]
    exact = parse(("id,v\n" + "".join(f"{i},x\n" for i in range(5000))).encode(), MIME)
    assert not exact.meta["truncated"] and exact.warnings == []


def test_empty_and_header_only():
    for data in (b"", b"\xef\xbb\xbf", b"\n\n  \n", b"a,b,c\n"):
        if data == b"a,b,c\n":
            # a single row is data with a generated header, not an error
            assert parse(data, MIME).meta["generated_header"] is True
            continue
        with pytest.raises(IngestError) as e:
            parse(data, MIME)
        assert e.value.code == "EMPTY_EXTRACTION"


def test_other_mimes_unaffected_by_name():
    assert parse(b"hello world\n", "text/plain", name="x.txt").blocks


def test_canonical_offsets():
    p = parse(b"a,b\n1,2\n3,4\n", MIME)
    for b in p.blocks:
        assert p.text[b.char_start : b.char_end] == b.text


# ---------------------------------------------------------------- header rows as real exports write them


def _header(body: str):
    p = parse(body.encode(), MIME, name="f.csv")
    return p.meta["generated_header"], p.meta["header"], [b.text for b in p.blocks]


@pytest.mark.parametrize(
    "first, second, names",
    [
        ("Region,FY2023,FY2024", "North,120,140", ["Region", "FY2023", "FY2024"]),
        ("Region,2023,2024", "North,120,140", ["Region", "2023", "2024"]),
        ("Region,Jan 2024,2024-02", "North,120,140", ["Region", "Jan 2024", "2024-02"]),
        (",name,price", "0,Bolt,4.10", ["column_1", "name", "price"]),
        ("Employee,,Start date", "Asha,,2024-02-01", ["Employee", "column_2", "Start date"]),
        ("Question,Score,Comment,Score,Comment", "Safety,4,good,5,better",
         ["Question", "Score", "Comment", "Score (2)", "Comment (2)"]),
        ("Timestamp,How satisfied are you with the overall onboarding experience at the company?", "2026-01-02 10:04,Very",
         ["Timestamp", "How satisfied are you with the overall onboarding experience at the company?"]),
    ],
)
def test_ordinary_headers_are_recognised(first, second, names):
    """These fell back to column_1, column_2, ... so no question about "FY2024" or "price" could match its value."""
    generated, header, texts = _header(f"{first}\n{second}\n")
    assert (generated, header) == (False, names)
    assert len(texts) == 1 and texts[0].startswith("Table: f.csv · Row 1 · ")


@pytest.mark.parametrize(
    "body",
    [
        "North,120,140\nSouth,80,95\n",  # numbers in the first row
        "2024-01-02,Asha,Leave\n2024-01-03,Ravi,Leave\n",  # dates in the first row
        "Depot A,,open\nDepot B,,closed\n",  # a blank cell and nothing that tells the first row apart
        "yes,no,yes\nno,no,yes\n",  # repeated values and nothing that tells the first row apart
        "INV-1001,paid,Asha\nINV-1002,open,Ravi\n",
        "Notes,,\nDepot A,open,Asha\nDepot B,closed,Ravi\n",  # a short row above rows that are not a table with a header
    ],
)
def test_a_first_row_of_data_is_never_taken_for_a_header(body):
    generated, header, texts = _header(body)
    assert generated and header[0] == "column_1"
    assert len(texts) == len(body.strip().split("\n"))


def test_title_rows_above_the_table_are_kept_and_do_not_hide_the_header():
    p = parse(b"Quarterly sales report,,,\nGenerated 2026-04-01,,,\n,,,\nRegion,Units,Revenue,Margin\nNorth,1200,45000,12%\n", MIME, name="q.csv")
    assert [(b.text, b.row_number, b.meta["line"]) for b in p.blocks] == [
        ("Table: q.csv · Quarterly sales report", None, 1),
        ("Table: q.csv · Generated 2026-04-01", None, 2),
        ("Table: q.csv · Row 1 · Region: North · Units: 1200 · Revenue: 45000 · Margin: 12%", 1, 5),
    ]
    assert p.meta["header"] == ["Region", "Units", "Revenue", "Margin"] and p.meta["rows"] == 1 and not p.meta["ragged"]


def test_a_very_long_cell_is_read():
    p = parse(b"id,notes\n1," + b"word " * 60_000 + b"\n", MIME)  # more than the 131,072 characters Python's csv allows
    assert p.blocks[0].text.count("word") == 60_000


@pytest.mark.parametrize("blanks", ["", " ", "  ", "\t"], ids=["nothing", "a space", "two spaces", "a tab"])
def test_blanks_behind_a_closing_quote_do_not_tear_a_cell_apart(blanks):
    middle = parse(f'id,address,fee\n1,"Main St 5\nBerlin"{blanks},10\n2,"Side St 7\nBonn"{blanks},20\n'.encode(), MIME)
    assert [b.text.split(" · ", 1)[1] for b in middle.blocks] == [
        "Row 1 · id: 1 · address: Main St 5 Berlin · fee: 10", "Row 2 · id: 2 · address: Side St 7 Bonn · fee: 20"]
    for end in ("\n", "\r\n"):  # the last cell of a line, and of the file
        last = parse(f'id,address\n1,"Main St 5\nBerlin"{blanks}{end}2,"Side St 7\nBonn"{blanks}'.encode(), MIME)
        assert [b.text.split(" · ", 1)[1] for b in last.blocks] == ["Row 1 · id: 1 · address: Main St 5 Berlin", "Row 2 · id: 2 · address: Side St 7 Bonn"]


def test_a_quote_that_is_never_closed_does_not_swallow_the_rows_below():
    """Everything up to the end of the file went into one cell, and the rows in it could not be found or cited."""
    doc = parse(b'name,city\nAnna,"Bern"\nBen,"Paris\nCy,Rome\nDi,"Oslo ""west"""\n', MIME, name="people.csv")
    assert [(b.meta["cells"], b.meta["line"], b.meta["lines"]) for b in doc.blocks] == [
        (["Anna", "Bern"], 2, 1), (["Ben", '"Paris'], 3, 1), (["Cy", "Rome"], 4, 1), (["Di", 'Oslo "west"'], 5, 1)]
    # a quoted cell with a line break, and an inch mark in the middle of a cell, are as they were
    doc = parse(b'item,note\npipe 5",ok\nbolt,"two\nlines"\n', MIME)
    assert [b.meta["cells"] for b in doc.blocks] == [['pipe 5"', "ok"], ["bolt", "two\nlines"]]


@pytest.mark.parametrize("cell", ["1" * 20_000 + "x", "a" + " " * 20_000 + "b"], ids=["digits", "spaces"])
def test_a_very_long_cell_is_read_at_once(cell):
    start = time.process_time()
    assert len(parse(f"id,value\n1,{cell}\n2,{cell}\n".encode(), MIME).blocks) == 2
    assert time.process_time() - start < 1


@pytest.mark.parametrize("cell, number", [
    ("1", True), ("-1.5", True), ("1 234,50", True), ("5 %", True), ("12%", True), ("€ 5", True), ("5 EUR", True), ("USD -5", True), (".5", True),
    ("", False), (".", False), ("%", False), ("5%%", False), ("5a", False), ("+", False), ("EUR", False), ("5-6", False)])
def test_what_counts_as_a_number(cell, number):
    assert _is_value(cell) is number
