"""DOCX parser: golden-v1 evidence, heading paths, tables, order, merges, errors."""

from __future__ import annotations

import io
import json

import docx
import pytest
from _helpers import CORPUS, GOLDEN
from scribe_eval.normalize import normalize
from scribe_ingest import IngestError, parse

MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _doc(name: str):
    return parse((CORPUS / name).read_bytes(), MIME)


def _entries():
    seen, out = set(), []
    for line in GOLDEN.read_text().splitlines():
        case = json.loads(line)
        for ev in case["evidence"]:
            key = (ev["doc"], ev["quote"])
            if ev["doc"].endswith(".docx") and key not in seen:
                seen.add(key)
                out.append(pytest.param(*key, id=f"{case['id']}-{ev['doc']}"))
    return out


ENTRIES = _entries()


def test_entries_collected():
    assert len(ENTRIES) >= 25


@pytest.mark.parametrize("doc,quote", ENTRIES)
def test_quote_lands_in_one_block(doc, quote):
    parsed = _doc(doc)
    q = normalize(quote)
    hits = [b for b in parsed.blocks if not b.furniture and q in normalize(b.text)]
    assert hits, f"quote not in any single block of {doc}: {quote!r}"
    assert all(b.page is None and b.bbox is None for b in parsed.blocks)


def _build(fn) -> bytes:
    d = docx.Document()
    fn(d)
    buf = io.BytesIO()
    d.save(buf)
    return buf.getvalue()


def test_msa_heading_paths():
    p = _doc("master-services-agreement.docx")
    by_text = {b.text: b for b in p.blocks}
    h = by_text["2.2 Rates"]
    assert h.type == "heading" and h.heading_path == ["Master Services Agreement", "2. Services", "2.2 Rates"]
    late = next(b for b in p.blocks if b.text.startswith("Late payments accrue"))
    assert late.heading_path == ["Master Services Agreement", "4. Fees and payment", "4.2 Late payment"]
    # level pop: an H2 after an H3 drops the H3
    assert by_text["3. Delivery"].heading_path == ["Master Services Agreement", "3. Delivery"]


def test_msa_table_header_and_order():
    p = _doc("master-services-agreement.docx")
    i = next(i for i, b in enumerate(p.blocks) if b.type == "table")
    t = p.blocks[i]
    lines = t.text.split("\n")
    assert lines[0].startswith("| ") and lines[0].endswith(" |")
    assert t.meta["header"] == [c.strip() for c in lines[0][2:-2].split(" | ")]
    assert len(t.meta["rows"]) == len(lines) - 1
    assert "| Fuel surcharge | percent of freight | 6.5% |" in t.text
    # between the intro paragraph and the next heading
    assert p.blocks[i - 1].text.startswith("The rates below apply")
    assert p.blocks[i + 1].text == "3. Delivery"
    assert t.heading_path[-1] == "2.2 Rates"


def test_document_order_synthetic():
    def fn(d):
        d.add_paragraph("before")
        t = d.add_table(rows=2, cols=2)
        t.cell(0, 0).text, t.cell(0, 1).text = "h1", "h2"
        t.cell(1, 0).text, t.cell(1, 1).text = "a", "b"
        d.add_paragraph("after")

    p = parse(_build(fn), MIME)
    assert [b.type for b in p.blocks] == ["paragraph", "table", "paragraph"]
    assert p.blocks[1].text == "| h1 | h2 |\n| a | b |"
    assert p.blocks[1].meta["header"] == ["h1", "h2"] and p.blocks[1].meta["rows"] == [["a", "b"]]


def test_merged_cells_not_duplicated():
    def fn(d):
        t = d.add_table(rows=3, cols=3)
        t.cell(0, 0).merge(t.cell(0, 2)).text = "Title"
        for c, v in enumerate(["x", "y", "z"]):
            t.cell(1, c).text = v
        t.cell(2, 0).merge(t.cell(2, 1)).text = "wide"
        t.cell(2, 2).text = "end"

    p = parse(_build(fn), MIME)
    t = p.blocks[0]
    assert t.text.count("Title") == 1 and t.text.count("wide") == 1
    assert t.text.split("\n")[1] == "| x | y | z |"
    assert t.text.split("\n")[2] == "| wide |  | end |"


def test_vertical_merge_not_duplicated():
    def fn(d):
        t = d.add_table(rows=3, cols=2)
        t.cell(0, 0).text, t.cell(0, 1).text = "k", "v"
        t.cell(1, 0).merge(t.cell(2, 0)).text = "group"
        t.cell(1, 1).text, t.cell(2, 1).text = "1", "2"

    t = parse(_build(fn), MIME).blocks[0]
    assert t.text.count("group") == 1


def test_lists_and_headers_footers_ignored():
    def fn(d):
        d.add_heading("Top", 1)
        d.add_paragraph("first", style="List Bullet")
        d.add_paragraph("second", style="List Number")
        d.add_paragraph("")
        d.add_paragraph("plain")
        d.sections[0].header.paragraphs[0].text = "HEADER TEXT"
        d.sections[0].footer.paragraphs[0].text = "FOOTER TEXT"

    p = parse(_build(fn), MIME)
    assert [b.type for b in p.blocks] == ["heading", "list_item", "list_item", "paragraph"]
    assert p.blocks[1].heading_path == ["Top"]
    assert "HEADER TEXT" not in p.text and "FOOTER TEXT" not in p.text


def test_canonical_offsets_corpus():
    p = _doc("travel-guidelines.docx")
    for b in p.blocks:
        assert p.text[b.char_start : b.char_end] == b.text


@pytest.mark.parametrize(
    "data",
    [b"not a zip at all", b"PK\x03\x04garbage", b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1" + b"\0" * 100],
)
def test_corrupt_or_encrypted(data):
    with pytest.raises(IngestError) as e:
        parse(data, MIME)
    assert e.value.code == "INVALID_DOCUMENT"


def test_zip_that_is_not_docx():
    import zipfile

    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as z:
        z.writestr("hello.txt", "hi")
    with pytest.raises(IngestError) as e:
        parse(buf.getvalue(), MIME)
    assert e.value.code == "INVALID_DOCUMENT"


def test_no_text_is_empty_extraction():
    with pytest.raises(IngestError) as e:
        parse(_build(lambda d: d.add_paragraph("   ")), MIME)
    assert e.value.code == "EMPTY_EXTRACTION"


_W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'


def _append_xml(paragraph, xml: str) -> None:
    from docx.oxml import parse_xml

    paragraph._p.append(parse_xml(xml))


def test_non_breaking_hyphen_is_kept():
    """Word writes Ctrl+Shift+Hyphen as its own element. Dropping it turned the range 10-20 into 1020."""

    def fn(d):
        _append_xml(
            d.add_paragraph(),
            f"<w:r {_W_NS}><w:t>Range 10</w:t><w:noBreakHyphen/><w:t>20 degrees, co</w:t><w:softHyphen/><w:t>operate</w:t></w:r>",
        )

    assert parse(_build(fn), MIME).text == "Range 10-20 degrees, cooperate"


def test_cells_and_rows_inside_content_controls_keep_their_column():
    """A form field wraps its cell (or row) in w:sdt. Skipping it moved every later value under the wrong header."""
    from docx.oxml import parse_xml
    from docx.oxml.ns import qn

    def wrap(el):
        sdt = parse_xml(f"<w:sdt {_W_NS}><w:sdtContent/></w:sdt>")
        el.addprevious(sdt)
        sdt[0].append(el)

    def fn(d):
        t = d.add_table(rows=3, cols=3)
        for r, vals in enumerate([("Item", "Limit", "Deposit"), ("Rent", "500", "900"), ("Gas", "20", "40")]):
            for c, v in enumerate(vals):
                t.cell(r, c).text = v
        wrap(t.rows[1]._tr.findall(qn("w:tc"))[1])
        wrap(t.rows[2]._tr)

    [table] = [b for b in parse(_build(fn), MIME).blocks if b.type == "table"]
    assert table.meta["rows"] == [["Rent", "500", "900"], ["Gas", "20", "40"]]


def test_text_stored_twice_in_the_file_is_read_once():
    """A text box carries a legacy copy (mc:Fallback), and a tracked move keeps the old position (w:moveFrom)."""
    mc = 'xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"'
    box = "<w:txbxContent><w:p><w:r><w:t>Boxed</w:t></w:r></w:p></w:txbxContent>"

    def fn(d):
        _append_xml(
            d.add_paragraph("Fee"),
            f"<w:r {_W_NS} {mc}><mc:AlternateContent><mc:Choice Requires='wps'>{box}</mc:Choice>"
            f"<mc:Fallback>{box}</mc:Fallback></mc:AlternateContent></w:r>",
        )
        moved = d.add_paragraph("Clause ")
        _append_xml(moved, f"<w:moveFrom {_W_NS} w:id='1' w:author='a'><w:r><w:t>old</w:t></w:r></w:moveFrom>")
        _append_xml(moved, f"<w:moveTo {_W_NS} w:id='2' w:author='a'><w:r><w:t>new</w:t></w:r></w:moveTo>")
        cell = d.add_table(rows=1, cols=1).cell(0, 0).paragraphs[0]
        cell.add_run("Cell ")
        _append_xml(cell, f"<w:r {_W_NS}><w:pict>{box}</w:pict></w:r>")
        inner = "<w:txbxContent><w:tbl><w:tr><w:tc><w:p><w:r><w:t>Nested</w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:txbxContent>"
        _append_xml(cell, f"<w:r {_W_NS}><w:pict>{inner}</w:pict></w:r>")

    text = parse(_build(fn), MIME).text
    assert text.count("Boxed") == 2  # once in the paragraph, once in the cell
    assert text.count("Nested") == 1
    assert "Clause new" in text and "old" not in text
