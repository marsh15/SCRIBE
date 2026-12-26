from __future__ import annotations

import base64
import json
from pathlib import Path

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from scribe_ingest import IngestError, canonical_text, parse
from scribe_ingest.text import decode_with_encoding, encoding_warnings

TXT = "text/plain"


def test_paragraphs_preserve_text_exactly():
    src = "First line of para one\nsecond line  \n\n\n\nPara two.\r\n\r\n   \nPara three"
    doc = parse(src.encode(), TXT)
    assert [b.text for b in doc.blocks] == ["First line of para one\nsecond line", "Para two.", "Para three"]
    assert all(b.page is None and b.type == "paragraph" for b in doc.blocks)


def test_setext_headings():
    doc = parse(b"Title\n=====\n\nSection\n-------\n\nbody text\n", TXT)
    assert [(b.type, b.text, b.heading_path) for b in doc.blocks] == [
        ("heading", "Title", ["Title"]),
        ("heading", "Section", ["Title", "Section"]),
        ("paragraph", "body text", ["Title", "Section"]),
    ]


def test_caps_and_colon_headings_are_conservative():
    doc = parse(b"INTRODUCTION\n\nSome body text.\n\nSteps:\n\nDo it.\n\nNote: this is not a heading\n\nOK\n\nTHIS IS A SENTENCE.\n", TXT)
    kinds = [(b.type, b.text) for b in doc.blocks]
    assert ("heading", "INTRODUCTION") in kinds
    assert ("heading", "Steps:") in kinds
    assert ("paragraph", "Note: this is not a heading") in kinds
    assert ("paragraph", "OK") in kinds  # too few letters
    assert ("paragraph", "THIS IS A SENTENCE.") in kinds  # trailing period


def test_trailing_colon_without_following_text_is_not_heading():
    doc = parse(b"Body.\n\nDangling:", TXT)
    assert [b.type for b in doc.blocks] == ["paragraph", "paragraph"]


def test_encodings():
    assert parse("﻿héllo".encode("utf-8"), TXT).blocks[0].text == "héllo"
    assert parse(b"caf\xe9", TXT).blocks[0].text == "café"


def test_empty_text():
    for src in [b"", b"\n\n  \n"]:
        with pytest.raises(IngestError) as e:
            parse(src, TXT)
        assert e.value.code == "EMPTY_EXTRACTION"


@settings(max_examples=300, deadline=None)
@given(st.lists(st.sampled_from(["", "", "TITLE", "=====", "-----", "Note:", "word word", "x"]) | st.text(max_size=30), max_size=40))
def test_spans_always_valid(lines):
    try:
        doc = parse("\n".join(lines).encode(), TXT)
    except IngestError as e:
        assert e.code == "EMPTY_EXTRACTION"
        return
    text = canonical_text(doc)
    prev_end = 0
    for i, b in enumerate(doc.blocks):
        assert text[b.char_start : b.char_end] == b.text
        assert b.char_start >= prev_end
        if i:
            assert b.char_start == prev_end + 2
        prev_end = b.char_end
    assert prev_end == len(text)


@pytest.mark.parametrize("encoding", ["utf-16-le", "utf-16-be"])
def test_utf16_with_a_byte_order_mark_is_decoded(encoding):
    """Notepad's "Unicode" and Excel's "Unicode Text". Read as latin-1 they became mojibake that no question could match."""
    data = "\ufeffLe café coûte 5 €".encode(encoding)
    assert parse(data, TXT).text == "Le café coûte 5 €"
    csv = parse("\ufeffcity,fee\nZürich,5 €\n".encode(encoding), "text/csv")
    assert csv.meta["header"][0] == "city" and "Zürich" in csv.text


def test_windows_1252_punctuation_is_readable():
    """Read as Latin-1, the euro sign, curly quotes and dashes of a file saved on Windows became invisible control characters."""
    source = "The customer’s limit is €500 – no “exceptions”…"
    doc = parse(source.encode("cp1252"), TXT)
    assert doc.text == source and doc.warnings == []
    # one stray byte does not send the whole file back to the wrong encoding
    assert parse(source.encode("cp1252") + b"\x81", TXT).text.startswith(source)


ENCODINGS = json.loads((Path(__file__).parent / "fixtures" / "encodings.json").read_text())["cases"]


@pytest.mark.parametrize("case", ENCODINGS, ids=lambda c: c["name"])
def test_the_encodings_that_the_viewer_reads_too(case):
    text, encoding = decode_with_encoding(base64.b64decode(case["bytes"]))
    assert text == case["text"]
    assert encoding_warnings(encoding) == ([f"ENCODING_GUESSED:{encoding}"] if "charset" in case else [])


def test_a_stray_byte_does_not_change_the_rest_of_the_file():
    """One character pasted from an old program into a UTF-8 file turned every accent and euro sign of it into two or three others."""
    new, old = "Café Zürich costs €5 per day – “all in”.\n", "The fee of £4 was dropped.\n"
    doc = parse(new.encode() + old.encode("cp1252") + new.encode(), TXT)
    assert doc.text == (new + old + new).strip() and doc.warnings == []
    # and a file that was cut off in the middle of a character
    assert parse((new * 2).encode() + "é".encode()[:1], TXT).text.startswith((new * 2).strip())
    # Windows-1252 in which two bytes happen to be valid UTF-8 ("ß”") stays Windows-1252
    german = "Der „Spaß” kostet 5 €."
    assert parse(german.encode("cp1252"), TXT).text == german


@pytest.mark.parametrize(
    "encoding, sentence",
    [
        ("cp1251", "Срок оплаты составляет 30 дней с даты получения счета. "),
        ("shift_jis", "在庫は五十個です。配送は月曜日に行います。請求書は三十日以内に支払ってください。"),
        ("gb18030", "库存为五十件。付款期限为三十天。请在收到货物后五个工作日内检查。"),
        ("big5", "庫存為五十件。付款期限為三十天。請在收到貨物後五個工作日內檢查。"),
        ("cp1253", "Η προθεσμία πληρωμής είναι 30 ημέρες από την ημερομηνία παραλαβής. "),
    ],
)
def test_other_alphabets_are_recognised_and_flagged(encoding, sentence):
    doc = parse((sentence * 6).encode(encoding), TXT)
    assert doc.text == (sentence * 6).strip()
    assert [w.split(":")[0] for w in doc.warnings] == ["ENCODING_GUESSED"]


@pytest.mark.parametrize("encoding", ["utf-16-le", "utf-16-be"])
def test_utf16_without_a_byte_order_mark(encoding):
    assert parse("The fee is 5 € – per day".encode(encoding), TXT).text == "The fee is 5 € – per day"


def test_a_binary_file_named_txt_is_refused():
    """It was accepted, and thousands of characters of noise were embedded and searched."""
    png = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR" + bytes(range(256)) * 20
    for mime in (TXT, "text/markdown", "text/csv"):
        with pytest.raises(IngestError) as e:
            parse(png, mime)
        assert e.value.code == "INVALID_DOCUMENT" and "text" in e.value.message


def test_scripts_without_capital_letters_have_no_caps_headings():
    text = "नमस्ते दुनिया\n\n在庫は五十個です。\n\nالدفع خلال ثلاثين يوما\n\nOVERVIEW\n\nBody."
    assert [b.type for b in parse(text.encode(), TXT).blocks] == ["paragraph", "paragraph", "paragraph", "heading", "paragraph"]


def test_a_form_feed_ends_the_paragraph():
    assert [b.text for b in parse(b"End of page one.\n\x0cPage two starts.\nMore.", TXT).blocks] == ["End of page one.", "Page two starts.\nMore."]


def test_blocks_name_the_line_they_start_on():
    doc = parse(b"\r\nTITLE\r\n\r\nOne\r\ntwo\r\n\r\n\x0cThree\r\n\r\nPart\r\n----\r\n\r\nfour", TXT)
    assert [(b.text, b.meta["line"]) for b in doc.blocks] == [("TITLE", 2), ("One\ntwo", 4), ("Three", 7), ("Part", 9), ("four", 12)]
