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


def test_page_headers_and_footers_are_kept_but_not_searched():
    def fn(d):
        d.add_heading("Top", 1)
        d.add_paragraph("first", style="List Bullet")
        d.add_paragraph("second", style="List Number")
        d.add_paragraph("")
        d.add_paragraph("plain")
        d.sections[0].header.paragraphs[0].text = "HEADER TEXT"
        d.sections[0].footer.paragraphs[0].text = "FOOTER TEXT"

    p = parse(_build(fn), MIME)
    assert [b.type for b in p.chunkable_blocks] == ["heading", "list_item", "list_item", "paragraph"]
    assert p.blocks[1].heading_path == ["Top"]
    # the same rule as for PDF: visible under "Structure", outside the text that is searched and quoted
    assert [b.text for b in p.blocks if b.furniture] == ["HEADER TEXT", "FOOTER TEXT"]
    assert "HEADER TEXT" not in p.text and "FOOTER TEXT" not in p.text


def test_canonical_offsets_corpus():
    p = _doc("travel-guidelines.docx")
    for b in p.chunkable_blocks:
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


def _box(*content: str) -> str:
    """A text box as Word stores it: inside a run of the paragraph it is anchored to."""
    return f"<w:r {_W_NS}><w:pict><w:txbxContent>{''.join(content)}</w:txbxContent></w:pict></w:r>"


def _p(text: str, style: str = "") -> str:
    return f"<w:p>{f'<w:pPr><w:pStyle w:val={style!r}/></w:pPr>' if style else ''}<w:r><w:t>{text}</w:t></w:r></w:p>"


def test_the_text_of_a_box_is_read_after_the_paragraph_that_holds_it():
    """It was put into the middle of that paragraph, and its own paragraphs were joined: "The fee isTotal due£ 500 per month"."""
    def fn(d):
        d.add_heading("Fees", 1)
        around = d.add_paragraph("The fee is ")
        _append_xml(around, _box(_p("Note", "Heading2"), _p("Total due"), _p("£ 500")))
        around.add_run("paid per month.")
        d.add_paragraph("It rises in May.")
        _append_xml(d.add_paragraph(), _box(_p("Draft")))  # the paragraph itself is empty, as on a cover page
        cells = "".join(f"<w:tr><w:tc>{_p(a)}</w:tc><w:tc>{_p(b)}</w:tc></w:tr>" for a, b in (("Depot", "Limit"), ("Hull", "900")))
        _append_xml(d.add_paragraph("See the box."), _box(f"<w:tbl>{cells}</w:tbl>"))
        cell = d.add_table(rows=1, cols=1).cell(0, 0).paragraphs[0]
        cell.add_run("Cell")
        _append_xml(cell, _box(_p("Beside the cell")))

    assert [(b.type, b.text, b.heading_path) for b in parse(_build(fn), MIME).blocks] == [
        ("heading", "Fees", ["Fees"]),
        ("paragraph", "The fee is paid per month.", ["Fees"]),
        ("heading", "Note", ["Fees", "Note"]), ("paragraph", "Total due", ["Fees", "Note"]), ("paragraph", "£ 500", ["Fees", "Note"]),
        ("paragraph", "It rises in May.", ["Fees"]),  # a title inside a box is not the title of what follows the box
        ("paragraph", "Draft", ["Fees"]),
        ("paragraph", "See the box.", ["Fees"]), ("table", "| Depot | Limit |\n| Hull | 900 |", ["Fees"]),
        ("table", "| Cell |", ["Fees"]), ("paragraph", "Beside the cell", ["Fees"])]


def test_a_box_in_the_page_header_stays_in_the_header():
    def fn(d):
        d.add_paragraph("Body")
        _append_xml(d.sections[0].header.paragraphs[0], _box(_p("Acme Ltd"), _p("Confidential")))

    assert [(b.text, b.furniture) for b in parse(_build(fn), MIME).blocks] == [("Body", False), ("Acme Ltd Confidential", True)]


def test_a_paragraph_styled_as_a_heading_is_a_paragraph():
    long = "The project team met the client and agreed the plan. " * 10

    def fn(d):
        d.add_heading("Minutes", 1)
        d.add_heading(long, 2)
        d.add_paragraph("body")

    assert [(b.type, b.heading_path) for b in parse(_build(fn), MIME).blocks] == [
        ("heading", ["Minutes"]), ("paragraph", ["Minutes"]), ("paragraph", ["Minutes"])]


# ---------------------------------------------------------------- what Word draws but does not store as text


def _xml(xml: str):
    from docx.oxml import parse_xml

    return parse_xml(xml)


def _levels(*levels: tuple[str, str], extra: str = "") -> str:
    return "".join(
        f'<w:lvl w:ilvl="{i}"><w:start w:val="1"/><w:numFmt w:val="{fmt}"/>{extra if i else ""}<w:lvlText w:val="{text}"/></w:lvl>'
        for i, (fmt, text) in enumerate(levels)
    )


def _define_list(d, number: int, levels: str = "", *, same_as: int | None = None, restart_at: int | None = None) -> None:
    numbering = d.part.numbering_part._element
    if same_as is None:
        numbering.insert(0, _xml(f'<w:abstractNum {_W_NS} w:abstractNumId="{number}">{levels}</w:abstractNum>'))
    override = "" if restart_at is None else f'<w:lvlOverride w:ilvl="0"><w:startOverride w:val="{restart_at}"/></w:lvlOverride>'
    numbering.append(_xml(f'<w:num {_W_NS} w:numId="{number}"><w:abstractNumId w:val="{same_as or number}"/>{override}</w:num>'))


def _numbered(paragraph, number: int, level: int = 0):
    ppr = paragraph._p.get_or_add_pPr()
    ppr.append(_xml(f'<w:numPr {_W_NS}><w:ilvl w:val="{level}"/><w:numId w:val="{number}"/></w:numPr>'))
    return paragraph


LEGAL = _levels(("decimal", "%1."), ("decimal", "%1.%2"), ("lowerLetter", "(%3)"), ("lowerRoman", "(%4)"))


def test_clause_numbers_are_part_of_the_text():
    """Word computes "2.1" when it draws the page. Without it "what does clause 2.1 say?" had no answer."""

    def fn(d):
        _define_list(d, 90, LEGAL)
        for level, text in [(0, "Fees"), (1, "Monthly fee"), (1, "Late fee"), (2, "after 30 days"), (2, "after 60 days"),
                            (3, "with notice"), (0, "Term"), (1, "One year"), (2, "renewable")]:
            _numbered(d.add_paragraph(text), 90, level)

    p = parse(_build(fn), MIME)
    assert [b.text for b in p.blocks] == [
        "1. Fees", "1.1 Monthly fee", "1.2 Late fee", "(a) after 30 days", "(b) after 60 days", "(i) with notice",
        "2. Term", "2.1 One year", "(a) renewable"]
    assert {b.type for b in p.blocks} == {"list_item"}


def test_numbers_that_come_from_the_style_and_numbered_headings():
    def fn(d):
        _define_list(d, 91, LEGAL.replace('<w:lvl w:ilvl="1">', '<w:lvl w:ilvl="1"><w:pStyle w:val="Heading2"/>'))
        for style, level in (("Heading 1", '<w:ilvl w:val="0"/>'), ("Heading 2", "")):  # Word leaves the level of a style out
            d.styles[style].element.get_or_add_pPr().append(_xml(f'<w:numPr {_W_NS}>{level}<w:numId w:val="91"/></w:numPr>'))
        d.add_heading("Payment", 1)
        d.add_heading("Invoices", 2)
        d.add_paragraph("Paid within 30 days.")
        unnumbered = d.add_heading("Annex", 1)
        _numbered(unnumbered, 0)  # list 0 switches the number of the style off

    p = parse(_build(fn), MIME)
    assert [b.text for b in p.blocks] == ["1. Payment", "1.1 Invoices", "Paid within 30 days.", "Annex"]
    assert p.blocks[2].heading_path == ["1. Payment", "1.1 Invoices"]


def test_lists_continue_restart_and_skip_like_in_word():
    def fn(d):
        _define_list(d, 92, _levels(("upperRoman", "Article %1")))
        _define_list(d, 93, same_as=92)  # another list on the same definition continues
        _define_list(d, 94, same_as=92, restart_at=1)  # "Restart at 1"
        _define_list(d, 95, _levels(("bullet", "\uf0b7")))
        _numbered(d.add_paragraph("a"), 92)
        _numbered(d.add_paragraph(""), 92)  # an empty item still has a number
        _numbered(d.add_paragraph("b"), 93)
        _numbered(d.add_paragraph("c"), 94)
        _numbered(d.add_paragraph("d"), 94)
        _numbered(d.add_paragraph("point"), 95)
        _numbered(d.add_paragraph("unknown list"), 999)

    p = parse(_build(fn), MIME)
    assert [b.text for b in p.blocks] == ["Article I a", "Article III b", "Article I c", "Article II d", "point", "unknown list"]


def test_a_numbered_column_of_a_table_keeps_its_numbers():
    def fn(d):
        _define_list(d, 96, _levels(("decimal", "%1")))
        t = d.add_table(rows=3, cols=2)
        t.cell(0, 0).text, t.cell(0, 1).text = "No.", "Item"
        for r, name in ((1, "Pallet"), (2, "Crate")):
            _numbered(t.cell(r, 0).paragraphs[0], 96)
            t.cell(r, 1).text = name

    [table] = parse(_build(fn), MIME).blocks
    assert table.text == "| No. | Item |\n| 1 | Pallet |\n| 2 | Crate |"


def _add_notes(d, kind: str, notes: dict[int, str]) -> None:
    from docx.opc.packuri import PackURI
    from docx.opc.part import Part

    body = "".join(f'<w:{kind} w:id="{i}"><w:p><w:r><w:{kind}Ref/></w:r><w:r><w:t xml:space="preserve"> {t}</w:t></w:r></w:p></w:{kind}>' for i, t in notes.items())
    xml = f'<w:{kind}s {_W_NS}><w:{kind} w:type="separator" w:id="0"><w:p><w:r><w:separator/></w:r></w:p></w:{kind}>{body}</w:{kind}s>'
    part = Part(PackURI(f"/word/{kind}s.xml"), f"application/vnd.openxmlformats-officedocument.wordprocessingml.{kind}s+xml", xml.encode(), d.part.package)
    d.part.relate_to(part, f"http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}s")


def test_footnotes_and_endnotes_follow_the_text_they_belong_to():
    """"The liability cap is EUR 500,000" was all Scribe knew; the exception in the footnote was dropped without a word."""

    def fn(d):
        _add_notes(d, "footnote", {2: "The cap does not apply to data loss.", 3: "Net of tax."})
        _add_notes(d, "endnote", {5: "See the 2025 agreement."})
        p = d.add_paragraph("The liability cap is EUR 500,000")
        _append_xml(p, f'<w:r {_W_NS}><w:footnoteReference w:id="2"/></w:r>')
        p.add_run(" per year.")
        _append_xml(p, f'<w:r {_W_NS}><w:endnoteReference w:id="5"/></w:r>')
        t = d.add_table(rows=2, cols=2)
        t.cell(0, 0).text, t.cell(0, 1).text, t.cell(1, 0).text, t.cell(1, 1).text = "Fee", "Amount", "Setup", "900"
        _append_xml(t.cell(1, 1).paragraphs[0], f'<w:r {_W_NS}><w:footnoteReference w:id="3"/></w:r>')
        d.add_paragraph("End.")

    assert [b.text for b in parse(_build(fn), MIME).blocks] == [
        "The liability cap is EUR 500,000[1] per year.[i]",
        "[1] The cap does not apply to data loss.",
        "[i] See the 2025 agreement.",
        "| Fee | Amount |\n| Setup | 900[2] |",
        "[2] Net of tax.",
        "End.",
    ]


def test_symbols_and_check_boxes():
    def fn(d):
        p = d.add_paragraph("Range 5 ")
        _append_xml(p, f'<w:r {_W_NS}><w:sym w:font="Symbol" w:char="F0B1"/></w:r>')
        p.add_run(" 2; volume ")
        _append_xml(p, f'<w:r {_W_NS}><w:sym w:font="Symbol" w:char="F0B3"/></w:r>')
        # typed in the Symbol font instead of inserted: the same private characters inside ordinary text
        _append_xml(p, f'<w:r {_W_NS}><w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/></w:rPr><w:t xml:space="preserve"> \uf0a3 \uf06d</w:t></w:r>')
        form = d.add_paragraph("")
        for char, text in (("F0FE", " Approved "), ("F0A8", " Rejected")):
            _append_xml(form, f'<w:r {_W_NS}><w:sym w:font="Wingdings" w:char="{char}"/><w:t xml:space="preserve">{text}</w:t></w:r>')
        old_form = d.add_paragraph("")
        for state, text in (('<w:default w:val="0"/><w:checked/>', " Yes "), ('<w:default w:val="0"/>', " No")):
            _append_xml(old_form, f'<w:r {_W_NS}><w:fldChar w:fldCharType="begin"><w:ffData><w:checkBox>{state}</w:checkBox></w:ffData></w:fldChar></w:r>')
            old_form.add_run(text)

    assert [b.text for b in parse(_build(fn), MIME).blocks] == ["Range 5 ± 2; volume ≥ ≤ μ", "☑ Approved ☐ Rejected", "☒ Yes ☐ No"]


def test_equations_are_written_on_one_line():
    m = 'xmlns:m="http://schemas.openxmlformats.org/officeDocument/2006/math"'
    r = lambda t: f"<m:r><m:t>{t}</m:t></m:r>"  # noqa: E731

    def fn(d):
        p = d.add_paragraph("Penalty = ")
        _append_xml(p, f"<m:oMath {m}><m:f><m:num>{r('rate × delay')}</m:num><m:den>{r('365')}</m:den></m:f>{r(' + ')}"
                       f"<m:sSup><m:e>{r('x')}</m:e><m:sup>{r('2')}</m:sup></m:sSup></m:oMath>")
        p.add_run(" per order.")
        q = d.add_paragraph("")
        _append_xml(q, f"<m:oMathPara {m}><m:oMath><m:rad><m:deg/><m:e>{r('a+b')}</m:e></m:rad>"
                       f"<m:nary><m:naryPr><m:chr m:val='∑'/></m:naryPr><m:sub>{r('i=1')}</m:sub><m:sup>{r('n')}</m:sup><m:e>"
                       f"<m:sSub><m:e>{r('p')}</m:e><m:sub>{r('i')}</m:sub></m:sSub></m:e></m:nary>"
                       f"<m:d><m:dPr><m:begChr m:val='['/><m:endChr m:val=']'/></m:dPr><m:e>{r('c')}</m:e></m:d></m:oMath></m:oMathPara>")

    assert [b.text for b in parse(_build(fn), MIME).blocks] == [
        "Penalty = (rate × delay)/365 + x^2 per order.", "√(a+b)∑_(i=1)^n p_i[c]"]


def test_a_style_based_on_a_heading_is_a_heading():
    from docx.enum.style import WD_STYLE_TYPE

    def fn(d):
        clause = d.styles.add_style("Clause title", WD_STYLE_TYPE.PARAGRAPH)
        clause.base_style = d.styles["Heading 2"]
        outline = d.styles.add_style("Annex title", WD_STYLE_TYPE.PARAGRAPH)
        outline.element.get_or_add_pPr().append(_xml(f'<w:outlineLvl {_W_NS} w:val="0"/>'))
        d.add_heading("Terms", 1)
        d.add_paragraph("Payment", style="Clause title")
        d.add_paragraph("Within 30 days.")
        d.add_paragraph("Annex", style="Annex title")

    assert [(b.type, b.heading_path) for b in parse(_build(fn), MIME).blocks] == [
        ("heading", ["Terms"]), ("heading", ["Terms", "Payment"]), ("paragraph", ["Terms", "Payment"]), ("heading", ["Annex"])]
