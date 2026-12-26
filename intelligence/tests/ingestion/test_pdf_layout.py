"""PDF pages whose text is not simply "one line below the other": columns, rotated text, stamps, forms, scans.

A PDF stores where each character is drawn, not what belongs together. Every case here used to lose or mix up text."""

from __future__ import annotations

import time

import pytest
from _pdfbuild import build_pdf, page_stream
from scribe_ingest import parse
from scribe_ingest.ocr import MAX_OCR_PAGES

PDF = "application/pdf"


def _parse(*pages: str, **kwargs):
    return parse(build_pdf(list(pages), **kwargs), PDF, allow_ocr_pending=True)


def _texts(doc, **where):
    return [b.text for b in doc.blocks if all(getattr(b, k) == v for k, v in where.items())]


def _column(x: float, top: float, lines: list[str], step: float = 13):
    return [(x, top + i * step, 10, t) for i, t in enumerate(lines)]


LEFT = ["Forklift operators must complete a refresher", "course every eighteen months. Supervisors are",
        "responsible for keeping the certificates in the", "personnel system.", "",
        "Refrigerated containers need two temperature", "checks a day, and any difference of more than",
        "two degrees is reported at once."]
RIGHT = ["Temporary contractors are exempt from the", "course during their first ten working days if a",
         "qualified supervisor is with them.", "", "The approved training budget is 42,500 euros",
         "for the calendar year. Unspent amounts cannot", "be moved to the next year without approval by",
         "the finance director."]
LEFT_TEXT = ["Forklift operators must complete a refresher course every eighteen months. Supervisors are responsible for keeping the "
             "certificates in the personnel system.",
             "Refrigerated containers need two temperature checks a day, and any difference of more than two degrees is reported at once."]
RIGHT_TEXT = ["Temporary contractors are exempt from the course during their first ten working days if a qualified supervisor is with them.",
              "The approved training budget is 42,500 euros for the calendar year. Unspent amounts cannot be moved to the next year "
              "without approval by the finance director."]


@pytest.mark.parametrize("offset", [0, 2, 5])  # lines at the same height, nearly the same height, and in between
def test_two_columns_are_read_one_after_the_other(offset):
    doc = _parse(page_stream([(60, 80, 18, "Safety study"), *_column(60, 120, LEFT), *_column(310, 120 + offset, RIGHT)]))
    assert _texts(doc) == ["Safety study", *LEFT_TEXT, *RIGHT_TEXT]
    # each passage can still be highlighted: its box stays inside its own column
    assert all(b.bbox[2] < 300 for b in doc.blocks[1:3]) and all(b.bbox[0] > 300 for b in doc.blocks[3:])


def test_a_full_width_paragraph_between_columns_keeps_its_place():
    wide = "This paragraph runs across both columns and belongs between the text above and the text below it."
    page = page_stream([*_column(60, 100, LEFT), *_column(310, 100, RIGHT), (60, 240, 10, wide),
                        *_column(60, 280, [t.replace("Forklift", "Crane") for t in LEFT]), *_column(310, 280, RIGHT)])
    texts = _texts(_parse(page))
    assert texts == [*LEFT_TEXT, *RIGHT_TEXT, wide, LEFT_TEXT[0].replace("Forklift", "Crane"), LEFT_TEXT[1], *RIGHT_TEXT]


def test_three_columns():
    columns = [["The first column tells how", "goods are received and who", "signs for them at the gate."],
               ["The second column is about", "storage, and names the area", "that is kept dry all year."],
               ["The third column explains", "returns, which are accepted", "until the end of the month."]]
    page = page_stream([t for i, lines in enumerate(columns) for t in _column(50 + 170 * i, 200, lines)])
    assert _texts(_parse(page)) == [" ".join(lines) for lines in columns]


def test_rows_of_a_table_without_lines_stay_together():
    rows = [("", "2025", "2024"), ("Revenue", "1,204", "1,117"), ("Cost of sales", "(702)", "(655)"), ("Net profit", "502", "462")]
    money = page_stream([(x, 100 + 20 * i, 10, t) for i, row in enumerate(rows) for x, t in zip((60, 330, 430), row) if t])
    assert "Cost of sales (702) (655)" in _texts(_parse(money))
    answers = [("Annual leave entitlement per year", "Twenty-five days for full-time staff"),
               ("Notice of sick leave to the manager", "Before nine on the first day of absence"),
               ("Carrying over unused annual leave", "Five days until the end of March"),
               ("Parental leave for both parents", "Sixteen weeks with full payment")]
    table = page_stream([(x, 100 + 20 * i, 10, t) for i, row in enumerate(answers) for x, t in zip((60, 310), row)])
    assert _texts(_parse(table)) == [" ".join(row) for row in answers]


def test_two_boxes_side_by_side_below_other_text():
    above = [(60, 80, 14, "Order"), *((x, 110 + 20 * i, 10, t) for i, row in enumerate([("Pallets", "120"), ("Crates", "16"), ("Drums", "4")])
                                      for x, t in zip((60, 330), row))]
    bill = ["Bill to Asha Traders in 14 Mill Road, Leeds.", "Contact Ravi on extension 4120 for delivery", "changes."]
    ship = ["Ship to Dock 9 on Harbour Way in Hull.", "Deliveries are accepted from 06:00 until", "14:00 on working days."]
    page = page_stream([*above, *_column(60, 200, bill), *_column(330, 200, ship), (60, 280, 10, "Thank you for your order.")])
    assert _texts(_parse(page)) == ["Order", "Pallets 120", "Crates 16", "Drums 4", " ".join(bill), " ".join(ship), "Thank you for your order."]


def test_a_table_without_lines_whose_cells_have_several_lines_is_read_row_by_row():
    """Contracts in two languages look like this. Read line by line, every line was half of one language and half of the other."""
    clauses = [(["The supplier delivers the goods within", "ten days of the order."], ["Der Lieferant liefert die Ware innerhalb", "von zehn Tagen nach der Bestellung."]),
               (["The buyer pays the invoice within thirty", "days. Interest is due after that."], ["Der Käufer zahlt die Rechnung innerhalb", "von dreißig Tagen. Danach fallen Zinsen", "an."]),
               (["This agreement ends after two years."], ["Dieser Vertrag endet nach zwei Jahren."]),
               (["Changes are only valid if both sides", "agree to them in writing."], ["Änderungen sind nur gültig, wenn beide", "Seiten schriftlich zustimmen."])]
    texts, top = [], 100
    for english, german in clauses:
        texts += _column(60, top, english) + _column(310, top, german)
        top += 13 * max(len(english), len(german)) + 14
    assert _texts(_parse(page_stream(texts))) == [
        *(" ".join(cell) for clause in clauses[:2] for cell in clause),
        "This agreement ends after two years. Dieser Vertrag endet nach zwei Jahren.",
        *(" ".join(cell) for cell in clauses[3])]


def test_a_left_column_that_is_longer_than_the_right_one():
    extra = ["The remaining part of the left column goes on", "after the right column has ended, with a last", "sentence about the safety of the staff."]
    page = page_stream([*_column(60, 100, [*LEFT, "", *extra]), *_column(310, 100, RIGHT)])
    assert _texts(_parse(page)) == [*LEFT_TEXT, " ".join(extra), *RIGHT_TEXT]


def test_a_table_drawn_with_pipes_is_one_table():
    rows = ["| Ref | Check                                  | Evidence        | Result |"] + [
        f"| C-{i:02d} | {check:38s} | document review | Pass   |" for i, check in enumerate((
            "Is the delegate named in the register?", "Were exceptions logged with a reason?", "Is the price list entered on the day?",
            "Was the last review within 9 months?", "Does each quote carry a reference?"))]
    chars = "\n".join(f"BT /F3 8 Tf 60 {740 - 12 * i} Td ({row}) Tj ET" for i, row in enumerate(rows))
    courier = b"<< /Type /Font /Subtype /Type1 /BaseFont /Courier /Encoding /WinAnsiEncoding >>"
    pdf = build_pdf([chars], objects=[courier]).replace(b"/Font << /F1", b"/Font << /F3 8 0 R /F1")
    [table] = parse(pdf, PDF).blocks
    assert table.type == "table" and table.text.split("\n") == [" ".join(row.split()) for row in rows]


def test_words_divided_at_the_end_of_a_line_are_put_together():
    divided = ["The investi-", "gation found that the ventila-", "tion of the ware-", "house was not enough. The ventilation is",
               "now checked by a third-", "party inspector, and every third-party", "report goes to the co-",
               "ordinator of the site."]
    [text] = _texts(_parse(page_stream(_column(60, 100, divided))))
    assert text.startswith("The investigation found that the ventilation of the warehouse was not enough.")
    assert "by a third-party inspector" in text
    # without such division elsewhere in the document the hyphen belongs to the word
    [text] = _texts(_parse(page_stream(_column(60, 100, ["Payment is due after a follow-", "up letter was sent to the buyer."]))))
    assert "a follow-up letter" in text


def test_a_hyphen_that_stands_for_a_later_word_stays():
    """"pre-" at the end of a line and "and post-closing" on the next one became "preand post-closing"."""
    lines = ["The seller prepares the pre-", "and post-closing accounts. Leases run for one-", "to three-year terms, short-",
             "or long-term, and the fee is the same."]
    joined = "The seller prepares the pre- and post-closing accounts. Leases run for one- to three-year terms, short- or long-term, and"
    [text] = _texts(_parse(page_stream(_column(60, 100, lines))))
    assert text.startswith(joined)
    # also where the document divides words at the end of a line, and a word that really ends in "to" or "or" is put together
    divided = ["The investi-", "gation of the ventila-", "tion and all parts there-", "to found the col-", "or of the ware-",
               "house wrong. The investigation is closed and the color is fixed."]
    texts = " ".join(_texts(_parse(page_stream(_column(60, 100, [*lines, *divided])))))
    assert texts.startswith(joined)
    assert "The investigation of the ventilation and all parts thereto found the color of the warehouse wrong." in texts


def test_a_line_without_spaces_is_read_at_once():
    start = time.process_time()
    parse(build_pdf([page_stream([(60, 100, 1, "a" * 12_000), (60, 110, 1, "a" * 12_000)])]), PDF)
    assert time.process_time() - start < 8  # laying out 24,000 characters takes three seconds of it


def test_a_character_the_database_cannot_store_is_dropped_from_tables_too():
    """A font can say that a character stands for NUL. In the cells of a table it stopped the file from being saved, every time."""
    cmap = (b"/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /X def /CMapType 2 def\n1 begincodespacerange <00> <FF> "
            b"endcodespacerange\n2 beginbfchar <41> <0041> <01> <0000> endbfchar\nendcmap end end")
    font = b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding /ToUnicode {1} >>"
    grid = [(100, y, 400, y) for y in (200, 220, 240)] + [(x, 200, x, 240) for x in (100, 250, 400)]
    cells = "\n".join(f"BT /F3 10 Tf {x} {842 - y} Td (A\\001A) Tj ET" for x in (105, 255) for y in (215, 235))
    pdf = build_pdf([page_stream([], grid) + "\n" + cells], objects=[font, b"<< /Length %d >>\nstream\n" % len(cmap) + cmap + b"\nendstream"])
    [table] = parse(pdf.replace(b"/Font << /F1", b"/Font << /F3 8 0 R /F1"), PDF).blocks
    assert table.text == "| AA | AA |\n| AA | AA |" and table.meta["header"] == ["AA", "AA"] and table.meta["rows"] == [["AA", "AA"]]


def test_text_beside_the_cells_of_a_ruled_table_is_kept():
    """Everything inside the outer edges of a table was dropped unless it was in a cell: an invoice lost its payment terms."""
    lines = [(100, 200, 400, 200), (100, 220, 400, 220), (100, 240, 250, 240), (100, 260, 250, 260),
             (100, 200, 100, 260), (250, 200, 250, 260), (400, 200, 400, 220)]
    texts = [(105, 215, 10, "Item"), (255, 215, 10, "Remark"), (105, 235, 10, "Bolt"), (105, 255, 10, "Nut"),
             (270, 245, 10, "Prices valid until 30 June"), (60, 300, 10, "Paragraph below the table.")]
    doc = _parse(page_stream(texts, lines))
    assert sorted(b.type for b in doc.blocks) == ["paragraph", "paragraph", "table"]
    assert "Prices valid until 30 June" in _texts(doc) and doc.text.count("Bolt") == 1


def _sideways(lines: list[str], x: float = 200, y: float = 200, step: float = 14) -> str:
    """Text that runs from the bottom to the top of the page."""
    return "\n".join(f"BT /F1 10 Tf 0 1 -1 0 {x + i * step} {y} Tm ({t}) Tj ET" for i, t in enumerate(lines))


TABLE = ["Depot and its limit for one pallet", "Leeds 1,200 kg", "Hull 900 kg"]


def test_a_page_with_sideways_text():
    doc = _parse(_sideways(TABLE))
    assert " ".join(_texts(doc)) == " ".join(TABLE)
    x0, top, x1, bottom = doc.blocks[0].bbox  # where the page really shows it: an upright box, 200 points above the bottom edge
    assert x1 - x0 < bottom - top and bottom == pytest.approx(842 - 200, abs=2) and doc.blocks[0].page_size == (595, 842)


@pytest.mark.parametrize("rotate", [90, 180, 270])
def test_sideways_text_on_a_page_that_is_rotated_itself(rotate):
    assert " ".join(_texts(_parse(_sideways(TABLE), page_extra={1: f"/Rotate {rotate}"}))) == " ".join(TABLE)


def test_a_sideways_table_with_lines_keeps_its_rows():
    # a 3 x 2 table drawn sideways: its rows run upwards
    lines = [(x, 842 - 150, x, 842 - 450) for x in (190, 210, 230, 250)] + [(190, 842 - y, 250, 842 - y) for y in (150, 300, 450)]
    cells = [("Depot", "Limit"), ("Leeds", "1,200"), ("Hull", "900")]
    text = "\n".join(f"BT /F1 10 Tf 0 1 -1 0 {204 + 20 * r} {155 + 150 * c} Tm ({t}) Tj ET" for r, row in enumerate(cells) for c, t in enumerate(row))
    [table] = _parse(page_stream([], lines) + "\n" + text).blocks
    assert table.type == "table" and table.text == "| Depot | Limit |\n| Leeds | 1,200 |\n| Hull | 900 |"
    assert table.bbox == pytest.approx((190, 842 - 450, 250, 842 - 150), abs=1)


def test_a_sideways_note_does_not_disturb_the_text():
    body = ["The supplier delivers the goods to the depot", "named in the order within five working days."]
    doc = _parse(page_stream(_column(60, 100, body)) + "\n" + _sideways(["Archive copy 17"], x=40, y=300))
    assert _texts(doc) == [" ".join(body), "Archive copy 17"]


def test_a_diagonal_stamp_does_not_corrupt_the_words_below_it():
    """The letters of DRAFT landed inside words: "the gooFds", "arrivalA"."""
    body = ["The supplier shall deliver the goods to the depot named", "in the order, and the customer shall inspect them within",
            "five working days of arrival and report any damage."]
    s = 0.7071
    stamp = f"BT /F1 60 Tf {s} {s} {-s} {s} 150 600 Tm (DRAFT) Tj ET"
    doc = _parse(page_stream(_column(60, 100, body)) + "\n" + stamp)
    assert doc.text == " ".join(body)
    assert _texts(doc, furniture=True) == ["DRAFT"]


def test_text_printed_twice_to_look_bold_is_read_once():
    twice = "\n".join(f"BT /F1 10 Tf {60 + dx} 700 Td (Total due 652.12) Tj ET" for dx in (0, 0.3))
    assert _texts(_parse(twice)) == ["Total due 652.12"]


def test_values_typed_into_a_form_are_read():
    """The labels of a filled form were indexed and the answers were not."""
    page = page_stream([(60, 100, 10, "Full name"), (60, 130, 10, "Annual income"), (60, 160, 10, "Newsletter"), (60, 190, 10, "Notes")])
    fields = [
        b"<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Asha Rao) /Rect [160 735 300 750] >>",
        b"<< /Type /Annot /Subtype /FreeText /Contents (42,500 EUR) /Rect [160 705 300 720] >>",  # "add text" in a PDF viewer
        b"<< /Type /Annot /Subtype /Widget /FT /Btn /T (news) /V /Yes /AS /Yes /Rect [160 675 172 687] >>",
        b"<< /FT /Tx /T (notes) /V (Calls after six) /Kids [{4}] >>",  # the value belongs to the parent of the drawn field
        b"<< /Type /Annot /Subtype /Widget /Parent {3} /Rect [160 645 300 660] >>",
        b"<< /Type /Annot /Subtype /Widget /FT /Tx /T (pin) /Ff 8192 /V (4711) /Rect [160 615 300 630] >>",  # a password field
        b"<< /Type /Annot /Subtype /Widget /FT /Tx /T (empty) /Rect [160 585 300 600] >>",
    ]
    doc = _parse(page, page_extra={1: "/Annots [{0} {1} {2} {4} {5} {6}]"}, objects=fields)
    assert _texts(doc) == ["Full name Asha Rao", "Annual income 42,500 EUR", "Newsletter ☒", "Notes Calls after six"]


SCAN = "q 595 0 0 842 0 0 cm /Im0 Do Q"


def test_a_scan_with_a_stamped_line_is_still_a_scan():
    """One printed line on top of a scanned page was taken for the whole content of the page."""
    stamp = page_stream([(60, 820, 8, "Received 2026-03-14, reference 4417-A")])
    doc = _parse(SCAN + "\n" + stamp, with_image_on={1})
    assert doc.needs_ocr_pages == [1] and doc.blocks == []
    # a picture that does not fill the page, or a page with real text over it, is not a scan
    small = _parse(page_stream([(60, 100, 10, "Received 2026-03-14, reference 4417-A")], image=True), with_image_on={1})
    text = _parse(SCAN + "\n" + page_stream(_column(60, 100, LEFT + RIGHT)), with_image_on={1})
    assert small.needs_ocr_pages == text.needs_ocr_pages == []


def test_too_many_picture_pages_keep_their_text_instead_of_failing():
    slides = [SCAN + "\n" + page_stream([(60, 400, 20, f"Slide number {i} about the results of the year")]) for i in range(MAX_OCR_PAGES + 1)]
    doc = _parse(*slides, with_image_on=set(range(1, len(slides) + 1)))
    assert doc.needs_ocr_pages == [] and len(doc.blocks) == len(slides)
    assert doc.warnings == [f"PICTURE_PAGES_NOT_READ:{len(slides)}"]


def test_a_font_without_a_character_map_is_read_from_the_picture():
    """Such text came out as "(cid:36)(cid:72)..." and was indexed like that."""
    font = [b"<< /Type /Font /Subtype /Type0 /BaseFont /AAAAAA+Hidden /Encoding /Identity-H /DescendantFonts [{1}] >>",
            b"<< /Type /Font /Subtype /CIDFontType2 /BaseFont /AAAAAA+Hidden /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> /DW 500 >>"]
    codes = "".join(f"{3 + i % 80:04x}" for i in range(120))
    pages = [f"BT /F9 10 Tf 60 700 Td <{codes}> Tj ET", page_stream([(60, 100, 10, "A page with a readable font and enough text.")])]
    pdf = build_pdf(pages, objects=font).replace(b"/Font << /F1", b"/Font << /F9 10 0 R /F1")
    doc = parse(pdf, PDF, allow_ocr_pending=True)
    assert doc.needs_ocr_pages == [1] and [b.page for b in doc.blocks] == [2]


def test_body_text_on_a_page_of_small_print_is_not_a_heading():
    """On a page that is mostly a table in small print, ordinary paragraphs are "larger than the typical text"."""
    small = [(60, 300 + 9 * i, 7, f"row {i} with some small print about lighting circuits and dock levellers in area {i}") for i in range(30)]
    paragraph = ["The purpose of this register is to give health and safety advisers and their teams one",
                 "reference for the lighting circuits and dock levellers, replacing the separate lists of", "the three sites."]
    doc = _parse(page_stream([(60, 60, 16, "Register"), *_column(60, 100, paragraph), *small]))
    assert [(b.type, b.text) for b in doc.blocks[:2]] == [("heading", "Register"), ("paragraph", " ".join(paragraph))]
    assert doc.blocks[2].heading_path == ["Register"]
