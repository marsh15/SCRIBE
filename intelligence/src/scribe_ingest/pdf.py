"""PDF parser (pdfplumber). Pure: bytes in, ParsedDocument out. No OCR.

Design choices
--------------
* Lines come from pdfplumber (`extract_text_lines`), carrying the median font
  size and whether the font is bold. Coordinates are pdfplumber's: points,
  origin TOP-LEFT (`top`/`bottom` grow downwards). Block bbox is the union of
  its lines.
* Columns, sideways text, slanted stamps and doubled characters: `pdf_layout.py`.
  Text that runs in columns is read column by column; a block never spans two.
  Sideways text is turned upright and read after the rest of its page (a page
  that is mostly sideways is turned as a whole); its bbox is where the page
  shows it. A slanted stamp becomes a furniture block.
* Values in form fields and text added in a viewer: `pdf_fields.py`.
* A word divided at the end of a line is put together again: see `_join`.
* Headings: font size >= 1.2x the page median, or a numbered
  pattern (`1.`, `2.3`, `3.1.2 Title`, `Chapter 4. Title`) that is short
  (<= 80 chars / 12 words), has no sentence-final punctuation and stands on
  its own (bold, or a one-line paragraph). Font-size headings get levels by
  size rank across the document; numbered headings below a font heading get
  `depth1_level + depth - 1`. A heading block's heading_path includes itself and
  the path persists across pages. More than 200 characters, or a sentence of
  more than 120, is a paragraph in large print.
* Paragraphs: consecutive lines of one kind, split when the vertical gap exceeds
  0.7x the font size or the font size changes by > 12%. Never merged across pages.
* Bullets (`•`, `-`, `*` ...) become `list_item` blocks with wrapped lines folded in.
* Tables: pdfplumber ruled tables are rendered as pipe rows, header row first
  (`| h1 | h2 |` newline `| a | b |`), `meta` has `header` and `rows`. Tables drawn
  as monospaced text (consecutive lines starting with `|`) are kept verbatim as
  one table block, separator row included. Both carry a bbox. Text beside the
  cells of a ruled table, but inside its outer edges, is read as normal text.
* Furniture: a line whose digit-stripped, case-folded text repeats in the top or
  bottom 15% of the page on >= 50% of pages (and >= 3 pages) within a 12 pt
  vertical band. Furniture lines become `furniture=True` blocks, excluded from
  canonical text.
* OCR candidates go to `needs_ocr_pages`; their text is dropped so that OCR can
  replace the page. That is a page with < 25 readable characters and an image, and
  one whose font has no character map ("(cid:36)"). A picture that fills the page
  under a line or two of text (a stamped scan, a slide) is read by OCR as well, but
  only while the document stays within the OCR limit; otherwise the text is kept
  with the warning `PICTURE_PAGES_NOT_READ:<n>`.
"""

from __future__ import annotations

import io
import math
import re
import statistics
from collections import Counter
from dataclasses import dataclass, field
from typing import Any, Callable

import pdfplumber
from pdfplumber.page import Page as _PlumberPage
from pdfplumber.utils.text import extract_text

from .errors import IngestError
from .model import MAX_HEADING_CHARS, Block, ParsedDocument, assemble
from .ocr import MAX_OCR_PAGES
from .pdf_fields import field_characters
from .pdf_layout import (Box, Char, Part, box_of, characters_of, direction, parts_of, reading_order, slanted_text, text_lines, turn, turned,
                         without_copies)

MAX_PAGES = 300
OCR_CHAR_THRESHOLD = 25
STAMP_CHARS = 200  # a stamp or a slide title on top of a picture is shorter than this
HEADING_RATIO = 1.2
BAND = 0.15

_NUMBERED = re.compile(
    r"^(?:(?:chapter|section|part|article|appendix)\s+)?(\d+(?:\.\d+)*)(\.?)\s+\S", re.I
)
# Word's bullets are characters of the Symbol and Wingdings fonts, which a PDF keeps in the private area of Unicode.
_BULLET = re.compile(r"^([•▪◦●‣·\uf0b7\uf0a7\uf0d8\uf076\uf0fc]|[-*–—])\s+(?=\S)")
_UNREADABLE = re.compile(r"\(cid:\d+\)")
_UNREADABLE_BULLET = re.compile(r"^\(cid:\d+\)\s+(?=\S)")


@dataclass
class _Line:
    page: int
    text: str
    # in the frame it is read in, which is turned for sideways text
    x0: float
    top: float
    x1: float
    bottom: float
    size: float
    bold: bool
    box: Box  # where the page shows it
    frame_height: float
    region: int  # lines of different regions (columns) never belong to one paragraph
    kind: str = "body"  # body | heading | table | furniture | bullet
    para_start: bool = True


@dataclass
class _Page:
    number: int
    size: tuple[float, float]  # width and height as shown
    median: float = 0.0
    items: list[Any] = field(default_factory=list)  # _Line | Block(table), in reading order
    stamp: Block | None = None


def _invalid(msg: str) -> IngestError:
    return IngestError("INVALID_DOCUMENT", msg)


def _is_password_error(exc: BaseException | None) -> bool:
    seen = 0
    while exc is not None and seen < 6:
        if "Password" in type(exc).__name__ or "Encrypt" in type(exc).__name__:
            return True
        exc = exc.__cause__ or exc.__context__
        seen += 1
    return False


_ENCRYPTED_MSG = "This PDF is password-protected. Remove the password and upload it again."
_DAMAGED_MSG = "This PDF is damaged or not a valid PDF file."


def _lines(chars: list[Char], page: int, height: float, region: int, back: Callable[[Box], Box]) -> list[_Line]:
    lines: list[_Line] = []
    for r in text_lines(chars):
        visible = [c for c in r["chars"] if c["text"].strip()]
        text = _UNREADABLE.sub("", _UNREADABLE_BULLET.sub("• ", r["text"].strip())).strip()
        if not visible or not text:
            continue
        size = statistics.median(round(c["size"], 2) for c in visible)
        bold = sum("bold" in c["fontname"].lower() for c in visible) > len(visible) / 2
        box = (r["x0"], r["top"], r["x1"], r["bottom"])
        lines.append(_Line(page, text, *box, size, bold, back(box), height, region))
    return lines


_DIVIDED = re.compile(r"([^\W\d_]+)[-\u00ad\u2010]$")
_WORD_REST = re.compile(r"[^\W\d_]+")
_WORDS = re.compile(r"[^\W\d_]+(?:-[^\W\d_]+)*")
# What follows a hyphen that stands for the end of a later word: "pre-" / "and post-closing", "one-" / "to three-year"
_LATER_WORD = re.compile(r"(?:and|or|und|oder)(?:\s|$)|(?:to|bis)\s+[^\W\d_]+-")


def _divided(line: str) -> re.Match[str] | None:
    """The first part of a word at the end of the line. Looks at the last word only: from the start of the line it took the
    square of the length of a line without spaces."""
    return _DIVIDED.search(line, max(0, len(line) - 80))


class _Joiner:
    """Joins the lines of a paragraph. "ventila-" + "tion" is "ventilation", "third-" + "party" is "third-party", "pre-" + "and
    post-closing" is "pre- and post-closing": the other words of the document decide, and then whether this document divides
    words at all."""

    def __init__(self, lines: list[str]) -> None:
        ends = [(a[1], b[0], y) for x, y in zip(lines, lines[1:]) if (a := _divided(x)) and (b := _WORD_REST.match(y))]
        undivided = [line[: a.start()] if (a := _divided(line)) else line for line in lines]
        self._words = {w.casefold() for line in undivided for w in _WORDS.findall(line)} if ends else set()
        whole = sum((a + b).casefold() in self._words and not a[0].isupper() for a, b, _ in ends)
        divided = sum(not _LATER_WORD.match(line) for _, _, line in ends)
        self._divides = whole > 0 or divided >= 3 and divided * 25 >= len(lines)

    def __call__(self, lines: list[str]) -> str:
        out = lines[0] if lines else ""
        for line in lines[1:]:
            left, right = _divided(out), _WORD_REST.match(line)
            if not left or not right or not right[0][0].islower():
                out += " " + line
                continue
            whole, compound = (left[1] + right[0]).casefold(), f"{left[1]}-{right[0]}".casefold()
            if whole not in self._words and _LATER_WORD.match(line):
                out += " " + line
                continue
            one_word = out[-1] == "\u00ad" or whole in self._words or compound not in self._words and self._divides
            out = (out[:-1] if one_word else out) + line
        return out.replace("\u00ad", "")


def _render_table(rows: list[list[str | None]], join: _Joiner) -> tuple[str, list[str], list[list[str]]]:
    clean = [[join((c or "").split("\n")).strip() for c in row] for row in rows]
    text = "\n".join("| " + " | ".join(r) + " |" for r in clean)
    return text, clean[0], clean[1:]


def _within(chars: list[Char], box: Box) -> list[Char]:
    x0, top, x1, bottom = box
    return [c for c in chars if x0 <= (c["x0"] + c["x1"]) / 2 < x1 and top <= (c["top"] + c["bottom"]) / 2 < bottom]


def _ruled_tables(page: Any, sideways: list[tuple[Char, Char]]) -> tuple[list[tuple[Box, list[list[str | None]]]], set[int]]:
    """Tables drawn with lines, and the ids of the characters in their cells. `sideways`: characters as the page shows them,
    each with its upright copy; column titles are often set like that."""
    try:
        found = page.find_tables()
    except Exception:
        return [], set()
    tables = []
    used: set[int] = set()
    for table in found:
        try:
            rows = table.rows
        except Exception:
            continue
        if len(rows) < 2 or max(len(r.cells) for r in rows) < 2:
            continue
        box = tuple(table.bbox)
        inside, upright = _within(page.chars, box), {id(c): u for c, u in sideways}
        inside_sideways = _within([c for c, _ in sideways], box)
        cells: list[list[str | None]] = []
        for row in rows:
            in_row, sideways_in_row = _within(inside, row.bbox), _within(inside_sideways, row.bbox)
            texts: list[str | None] = []
            for cell in row.cells:
                if cell is None:
                    texts.append(None)
                    continue
                chars, turned_chars = _within(in_row, cell), _within(sideways_in_row, cell)
                used.update(map(id, chars), map(id, turned_chars))
                texts.append("\n".join(filter(None, (
                    extract_text(chars) if chars else "", *(r["text"] for r in text_lines([upright[id(c)] for c in turned_chars]))))))
            cells.append(texts)
        tables.append((box, cells))
    return tables, used


# The lookbehind keeps this linear: without it a long run of digits and commas is scanned again from every digit.
_AMOUNT_OR_DIGITS = re.compile(
    r"((?:[$€£₹]|\brs\.?|\b(?:inr|usd|eur|gbp))\s?\d[\d.,]*|(?<![\d.,])\d[\d.,]*\s?(?:[$€£₹]|(?:inr|usd|eur|gbp)\b))|\d+")


def _key(text: str) -> str:
    """Text without page numbers and dates, so a running header compares equal on every page. Amounts of money are kept:
    a "Balance: $4,210" at the bottom of each page is content, not furniture."""
    return re.sub(r"\s+", " ", _AMOUNT_OR_DIGITS.sub(lambda m: m[1] or "", text.casefold())).strip()


def _mark_furniture(pages: list[_Page]) -> None:
    n = len(pages)
    if n < 3:
        return
    groups: dict[str, list[_Line]] = {}
    for p in pages:
        for it in p.items:
            if not isinstance(it, _Line):
                continue
            if it.top < it.frame_height * BAND or it.bottom > it.frame_height * (1 - BAND):
                k = _key(it.text)
                if k:
                    groups.setdefault(k, []).append(it)
    need = max(3, math.ceil(n * 0.5))
    for lines in groups.values():
        if len({ln.page for ln in lines}) < need:
            continue
        # same band: all within 12pt vertically, measured from the top or the bottom edge
        offs = [ln.top if ln.top < ln.frame_height / 2 else ln.frame_height - ln.bottom for ln in lines]
        if max(offs) - min(offs) <= 12:
            for ln in lines:
                ln.kind = "furniture"


def _heading_numbering(text: str) -> tuple[int, str] | None:
    m = _NUMBERED.match(text)
    if not m:
        return None
    if "." not in m.group(1) and not m.group(2) and not text.lower().startswith(
        ("chapter", "section", "part", "article", "appendix")
    ):
        return None  # "30 days of ..." is not a heading
    return m.group(1).count(".") + 1, m.group(1)


def _short_title(text: str) -> bool:
    return (
        len(text) <= 80
        and len(text.split()) <= 12
        and not re.search(r"[.!?:;,]$", text)
    )


def _separate(above: _Line, below: _Line) -> bool:
    """Whether the next line starts a new paragraph, by its distance, its size or its column."""
    return (
        above.region != below.region
        or below.top - above.bottom > 0.7 * below.size
        or abs(below.size - above.size) > 0.12 * max(below.size, above.size)
    )


def _classify(page: _Page) -> None:
    """Set kind / para_start for body lines of one page, in reading order."""
    prev: _Line | None = None
    seq = [it for it in page.items if isinstance(it, _Line)]
    for idx, ln in enumerate(seq):
        if ln.kind == "furniture":
            prev = None
            continue
        ln.para_start = prev is None or _separate(prev, ln)
        prev = ln
    # second pass needs next-line paragraph starts for the "stands alone" test
    for idx, ln in enumerate(seq):
        if ln.kind == "furniture":
            continue
        text = ln.text
        next_starts = True
        for nxt in seq[idx + 1 :]:
            if nxt.kind == "furniture":
                continue
            next_starts = _separate(ln, nxt)
            break
        if text.startswith("|") and text.count("|") >= 2:
            ln.kind = "table"
        elif page.median and ln.size >= HEADING_RATIO * page.median and len(text) <= MAX_HEADING_CHARS:
            ln.kind = "heading"
        else:
            num = _heading_numbering(text)
            if (
                num
                and ln.para_start
                and _short_title(text)
                and (ln.bold or next_starts)
            ):
                ln.kind = "heading"
            elif _BULLET.match(text):
                ln.kind = "bullet"
                ln.para_start = True
    # kind transitions always start a new block
    prev = None
    for ln in seq:
        if ln.kind == "furniture":
            prev = None
            continue
        if prev is not None and prev.kind != ln.kind and (
            ln.kind in ("heading", "table") or prev.kind in ("heading", "table")
        ):
            ln.para_start = True
        prev = ln


def _bbox(lines: list[_Line]) -> Box:
    x0, top, x1, bottom = box_of(ln.box for ln in lines)
    return round(x0, 2), round(top, 2), round(x1, 2), round(bottom, 2)


def _split_pipe(line: str) -> list[str]:
    s = line.strip().strip("|")
    return [c.strip() for c in s.split("|")]


def _is_sep(cells: list[str]) -> bool:
    return bool(cells) and all(re.fullmatch(r":?-{2,}:?", c) for c in cells)


def parse_pdf(data: bytes) -> ParsedDocument:
    if b"%PDF" not in data[:1024]:
        raise _invalid("This file is not a valid PDF.")
    try:
        with pdfplumber.open(io.BytesIO(data)) as pdf:
            n_pages = len(pdf.pages)
            if n_pages > MAX_PAGES:
                raise IngestError(
                    "RESOURCE_LIMIT",
                    f"This PDF has {n_pages} pages. The limit is {MAX_PAGES} pages per file.",
                )
            return _parse_pages(pdf, n_pages)
    except IngestError:
        raise
    except Exception as exc:
        raise _invalid(_ENCRYPTED_MSG if _is_password_error(exc) else _DAMAGED_MSG) from exc


def _turned_page(pdf: Any, page: Any) -> tuple[Any, int]:
    """The page, turned if most of its text is sideways, and the angle it was turned by. Tables and columns are then found
    like on any other page."""
    angles = Counter(direction(c) for c in page.chars if c["text"].strip())
    angle, count = angles.most_common(1)[0] if angles else (0, 0)
    if not angle or 3 * count < 2 * angles.total():
        return page, 0
    rotate = (page.rotation + angle) % 360
    page.page_obj.attrs = {**page.page_obj.attrs, "Rotate": rotate}
    page.page_obj.rotate = rotate
    return _PlumberPage(pdf, page.page_obj, page.page_number, page.initial_doctop), angle


def _picture_share(page: Any) -> float:
    """Share of the page that its largest picture covers."""
    def covered(image: dict[str, Any]) -> float:
        wide = min(image["x1"], page.width) - max(image["x0"], 0)
        high = min(image["bottom"], page.height) - max(image["top"], 0)
        return max(wide, 0) * max(high, 0)

    return max(map(covered, page.images), default=0) / (float(page.width) * float(page.height) or 1)


def _read_page(pdf: Any, page: Any) -> tuple[_Page, str]:
    """The page and how it can be read: "text", "ocr", or "picture" (a little text on a picture that fills the page)."""
    number, size = page.page_number, (float(page.width), float(page.height))
    out = _Page(number, size)
    page, angle = _turned_page(pdf, page)
    width, height = float(page.width), float(page.height)

    def back(box: Box) -> Box:
        return turn(box, 360 - angle, width, height) if angle else box

    straight: dict[int | None, list[Char]] = {0: []}
    for c in without_copies(page.chars):
        straight.setdefault(direction(c), []).append(c)
    straight[0] += field_characters(page, straight[0])
    slanted = straight.pop(None, [])
    page.objects["char"] = straight.pop(0)

    visible = [c["text"] for c in page.chars if c["text"].strip()]
    unreadable = sum(t.startswith("(cid:") or t == "\ufffd" for t in visible)
    readable = len(visible) - unreadable + sum(len(chars) for chars in straight.values())
    if readable < OCR_CHAR_THRESHOLD and page.images or unreadable > max(readable, OCR_CHAR_THRESHOLD):
        return out, "ocr"

    turned_chars = {a: [(c, turned(c, a, width, height)) for c in chars] for a, chars in straight.items()}
    tables, used = _ruled_tables(page, [pair for pairs in turned_chars.values() for pair in pairs])
    body = [c for c in page.chars if id(c) not in used]
    groups = reading_order(parts_of(text_lines(body)) + [Part(*box, table=(box, rows)) for box, rows in tables], height)
    if groups is None:
        regions = [(body, tables)]
    else:
        regions = list(zip(characters_of(groups, body), ([p.table for p in g if p.table] for g in groups)))

    for region, (chars, region_tables) in enumerate(regions):
        items: list[Any] = _lines(chars, number, height, region, back)
        for box, rows in region_tables:
            block = Block(type="table", text="", page=number, bbox=tuple(round(v, 2) for v in back(box)), page_size=size,
                          meta={"rows": rows, "_top": box[1]})
            items.append(block)
        out.items += sorted(items, key=lambda it: it.top if isinstance(it, _Line) else it.meta.pop("_top"))
    for a, pairs in turned_chars.items():  # what is not in a table is a note beside the text: read it last
        frame = (height, width) if a in (90, 270) else (width, height)
        out.items += _lines([u for c, u in pairs if id(c) not in used], number, frame[1], len(regions) + a,
                            lambda box, a=a, frame=frame: back(turn(box, 360 - a, *frame)))
    sizes = [round(c["size"], 2) for chars, _ in regions for c in chars if c["text"].strip()]
    out.median = statistics.median(sizes) if sizes else 0.0
    if text := slanted_text(slanted):
        out.stamp = Block(type="paragraph", text=text, page=number, page_size=size, furniture=True,
                          bbox=tuple(round(v, 2) for v in back(box_of(slanted))))
    on_picture = len(visible) < STAMP_CHARS and _picture_share(page) >= 0.6
    return out, "picture" if on_picture else "text"


def _parse_pages(pdf: Any, n_pages: int) -> ParsedDocument:
    pages: list[_Page] = []
    how: list[str] = []
    for page_obj in pdf.pages:
        page, reading = _read_page(pdf, page_obj)
        pages.append(page)
        how.append(reading)
        page_obj.close()  # a page keeps every character it has read: hundreds of megabytes for a long document
    pictures = [i for i, reading in enumerate(how) if reading == "picture"]
    if how.count("ocr") + len(pictures) <= MAX_OCR_PAGES:
        for i in pictures:
            how[i] = "ocr"
        pictures = []
    needs_ocr = [p.number for p, reading in zip(pages, how) if reading == "ocr"]
    for p in pages:
        if p.number in needs_ocr:
            p.items, p.stamp = [], None

    all_lines = [it.text for p in pages for it in p.items if isinstance(it, _Line)]
    join = _Joiner(all_lines)
    for p in pages:
        for it in p.items:
            if isinstance(it, Block):
                it.text, header, body = _render_table(it.meta["rows"], join)
                it.meta = {"header": header, "rows": body, "source": "ruled"}
        p.items = [it for it in p.items if isinstance(it, _Line) or it.text.strip(" |\n")]

    _mark_furniture(pages)
    for pg in pages:
        _classify(pg)

    # document-wide font heading ranks
    sizes = sorted(
        {
            round(it.size * 2) / 2
            for pg in pages
            for it in pg.items
            if isinstance(it, _Line) and it.kind == "heading"
        },
        reverse=True,
    )
    rank = {s: i + 1 for i, s in enumerate(sizes)}

    blocks: list[Block] = []
    stack: list[tuple[int, str]] = []
    depth1_level = 0

    def path() -> list[str]:
        return [t for _, t in stack]

    def add_heading(level: int, title: str, lines: list[_Line], pg: _Page) -> None:
        level = max(1, min(level, 6))
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, title))
        blocks.append(
            Block(
                type="heading",
                text=title,
                heading_path=path(),
                page=pg.number,
                bbox=_bbox(lines),
                page_size=pg.size,
                meta={"level": level},
            )
        )

    for pg in pages:
        ps = pg.size
        group: list[_Line] = []
        group_kind = ""

        def flush() -> None:
            nonlocal group, group_kind, depth1_level
            if not group:
                return
            kind = group_kind
            text = join([ln.text for ln in group])
            if kind == "heading" and (len(text) > MAX_HEADING_CHARS or len(text) > 120 and text[-1] in ".;,"):
                kind = "body"
            if kind == "heading":
                first = group[0]
                num = _heading_numbering(first.text)
                size_key = round(first.size * 2) / 2
                is_font = pg.median and first.size >= HEADING_RATIO * pg.median
                if is_font:
                    level = rank.get(size_key, 1)
                    if num and num[0] == 1:
                        depth1_level = level
                elif num:
                    if depth1_level:
                        level = depth1_level + num[0] - 1
                    else:
                        level = (stack[-1][0] + 1) if stack else 1
                else:
                    level = (stack[-1][0] + 1) if stack else 1
                add_heading(level, text, group, pg)
            elif kind == "table":
                text = "\n".join(ln.text for ln in group)
                rows = [_split_pipe(ln.text) for ln in group]
                rows = [r for r in rows if not _is_sep(r)]
                blocks.append(
                    Block(
                        type="table",
                        text=text,
                        heading_path=path(),
                        page=pg.number,
                        bbox=_bbox(group),
                        page_size=ps,
                        meta={
                            "header": rows[0] if rows else [],
                            "rows": rows[1:],
                            "source": "text",
                        },
                    )
                )
            else:
                btype = "list_item" if kind == "bullet" else "paragraph"
                if kind == "bullet":
                    text = _BULLET.sub("", text, count=1)
                blocks.append(
                    Block(
                        type=btype,  # type: ignore[arg-type]
                        text=text,
                        heading_path=path(),
                        page=pg.number,
                        bbox=_bbox(group),
                        page_size=ps,
                        furniture=(kind == "furniture"),
                    )
                )
            group = []
            group_kind = ""

        for it in pg.items:
            if isinstance(it, Block):
                flush()
                it.heading_path = path()
                blocks.append(it)
                continue
            kind = it.kind
            if kind == "bullet" or kind == "body" and group_kind == "bullet" and not it.para_start:
                eff = "bullet"
            else:
                eff = kind
            continues = bool(group) and eff == group_kind and (
                group_kind == "table" or not it.para_start
            )
            if kind == "bullet":
                continues = False
            if not continues:
                flush()
                group_kind = eff
            group.append(it)
        flush()
        if pg.stamp:
            blocks.append(pg.stamp)

    # furniture blocks must not carry list/paragraph confusion: ensure type paragraph
    for b in blocks:
        if b.furniture:
            b.type = "paragraph"

    if not any(not b.furniture for b in blocks) and not needs_ocr:
        raise IngestError(
            "EMPTY_EXTRACTION", "No readable text was found in this PDF."
        )
    warnings = [f"PICTURE_PAGES_NOT_READ:{len(pictures)}"] if pictures else []
    return assemble(blocks, page_count=n_pages, needs_ocr_pages=needs_ocr, warnings=warnings)
