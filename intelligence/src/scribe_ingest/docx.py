"""DOCX parser (python-docx).

* The body is walked in DOCUMENT ORDER: paragraphs and tables are interleaved
  exactly as they appear (we iterate the body's child elements).
* `Heading 1..9` styles, and styles based on them or with an outline level, build
  `heading_path` (a heading's path includes itself).
* List paragraphs (List Bullet / List Number styles, or any `w:numPr`) become
  `list_item` blocks. The numbers Word computes ("2.1", "(a)") are written in
  front of the text, in headings and table cells too: see `docx_numbering.py`.
* A footnote or endnote is marked "[1]" / "[i]" in the text and follows as a
  paragraph of its own. Symbols, check boxes and equations: `docx_inline.py`.
* Tables become `table` blocks rendered like the PDF ruled-table renderer:
  `| h1 | h2 |` then one `| a | b |` line per row, `meta` has `header` and
  `rows`. Horizontally merged cells (`gridSpan`) and vertically merged
  continuation cells (`vMerge`) keep their column slot but are rendered empty,
  so merged text is never repeated.
* The text of a text box follows the paragraph (or table) that holds it, as
  blocks of its own; headings in it apply to nothing outside the box.
* DOCX has no reliable pages: `page` and `bbox` are always None (INV-7).
* Page headers and footers are kept once, at the end, as furniture blocks: visible
  in the structure of the source, outside the canonical text and the chunks.
* Comments, hidden field codes, deleted text and pictures are not read.
"""

from __future__ import annotations

import io
import re
import zipfile
from typing import Any, Iterator

from .docx_inline import M, check_box, equation, run_text, symbol_element
from .docx_numbering import W as _W
from .docx_numbering import Numbering, child_value, roman
from .errors import IngestError
from .model import MAX_HEADING_CHARS, Block, ParsedDocument, assemble

_MC_FALLBACK = "{http://schemas.openxmlformats.org/markup-compatibility/2006}Fallback"
_HEADING = re.compile(r"^heading\s*([1-9])$", re.IGNORECASE)
_LIST_STYLE = re.compile(r"^list\s*(bullet|number|continue)?", re.IGNORECASE)
_WS = re.compile(r"\s+")


def _invalid(msg: str = "This Word document could not be read. It may be corrupt or password-protected.") -> IngestError:
    return IngestError("INVALID_DOCUMENT", msg)


def _content(el: Any) -> Iterator[Any]:
    """Descendants of `el` in document order, without the second copies Word keeps of some text: the legacy fallback of a
    text box, and the old position of a tracked move."""
    for child in el.iterchildren():
        if child.tag not in (_MC_FALLBACK, _W + "moveFrom"):
            yield child
            if child.tag not in (M + "oMath", _W + "txbxContent"):  # each is read as a whole
                yield from _content(child)


def _paragraphs(el: Any) -> Iterator[Any]:
    """Outermost paragraphs below `el`. One inside another belongs to a text box, see `_Reader.boxes`."""
    for child in el.iterchildren():
        if child.tag == _W + "p":
            yield child
        else:
            yield from _paragraphs(child)


def _body_children(parent: Any) -> Iterator[Any]:
    """Child elements, looking through content controls (w:sdt) and custom XML, which can wrap paragraphs, tables, rows
    and cells."""
    for el in parent.iterchildren():
        if el.tag == _W + "sdt":
            content = el.find(_W + "sdtContent")
            if content is not None:
                yield from _body_children(content)
        elif el.tag == _W + "customXml":
            yield from _body_children(el)
        else:
            yield el


class _Reader:
    """Text of paragraphs, cells and tables, with the parts of the package it depends on."""

    def __init__(self, document: Any) -> None:
        self._package = document.part
        self.styles = {s.get(_W + "styleId", ""): s for s in document.styles.element.findall(_W + "style")}
        self.numbering = Numbering(self._part("numbering"), self.styles)
        self._notes = {
            kind: {n.get(_W + "id"): n for n in part.findall(_W + kind) if n.get(_W + "type", "normal") == "normal"}
            for kind in ("footnote", "endnote")
            if (part := self._part(f"{kind}s")) is not None
        }
        self._seen = {"footnote": 0, "endnote": 0}
        self._waiting: list[str] = []
        self._boxes: list[Any] = []

    def _part(self, name: str) -> Any | None:
        from docx.oxml import parse_xml

        for rel in self._package.rels.values():
            if rel.reltype.endswith(f"/{name}") and not rel.is_external:
                return parse_xml(rel.target_part.blob)
        return None

    def notes(self) -> list[str]:
        """Text of the notes referred to since the last call."""
        waiting, self._waiting = self._waiting, []
        return waiting

    def boxes(self) -> list[Any]:
        """The text boxes in the paragraphs that were read since the last call."""
        boxes, self._boxes = self._boxes, []
        return boxes

    def _note_mark(self, kind: str, note_id: str | None) -> str:
        note = self._notes.get(kind, {}).get(note_id)
        text = " ".join(t for t in map(self.text, _paragraphs(note)) if t) if note is not None else ""
        if not text:
            return ""
        self._seen[kind] += 1
        mark = f"[{self._seen[kind] if kind == 'footnote' else roman(self._seen[kind])}]"
        self._waiting.append(f"{mark} {text}")
        return mark

    def text(self, p: Any) -> str:
        parts: list[str] = []
        for node in _content(p):
            tag = node.tag
            if tag == _W + "t":
                parts.append(run_text(node))
            elif tag == _W + "noBreakHyphen":
                parts.append("-")
            elif tag in (_W + "tab", _W + "br", _W + "cr"):
                parts.append(" ")
            elif tag == _W + "sym":
                parts.append(symbol_element(node))
            elif tag == _W + "checkBox":
                parts.append(check_box(node))
            elif tag == M + "oMath":
                parts.append(equation(node))
            elif tag == _W + "txbxContent":
                self._boxes.append(node)
            elif tag in (_W + "footnoteReference", _W + "endnoteReference"):
                parts.append(self._note_mark(tag.removeprefix(_W).removesuffix("Reference"), node.get(_W + "id")))
        return _WS.sub(" ", "".join(parts)).strip()

    def numbered_text(self, p: Any) -> tuple[str, str | None]:
        """(text with its automatic number, the number itself or None when the paragraph is not in a list)."""
        label = self.numbering.label(p)
        return f"{label or ''} {self.text(p)}".strip(), label

    def cell(self, tc: Any) -> str:
        return " ".join(t for t, _ in map(self.numbered_text, _paragraphs(tc)) if t)

    def style_name(self, style_id: str | None) -> str:
        return child_value(self.styles.get(style_id or ""), "name") or ""

    def heading_level(self, style_id: str | None) -> int | None:
        for _ in range(12):
            style = self.styles.get(style_id or "")
            if style is None:
                return None
            if m := _HEADING.match(child_value(style, "name") or ""):
                return int(m[1])
            outline = child_value(style.find(_W + "pPr"), "outlineLvl")
            if outline is not None:
                return int(outline) + 1 if outline in "012345678" else None  # 9 = body text
            style_id = child_value(style, "basedOn")
        return None

    def page_furniture(self, document: Any) -> list[str]:
        """Each different header and footer once. python-docx creates a missing one on access, so linked ones are skipped."""
        texts: list[str] = []
        self.boxes()

        def words(el: Any) -> Iterator[str]:
            for p in _paragraphs(el):
                yield self.text(p)
                for box in self.boxes():
                    yield from words(box)

        for section in document.sections:
            for area in ("first_page_header", "header", "even_page_header", "first_page_footer", "footer", "even_page_footer"):
                part = getattr(section, area)
                if part.is_linked_to_previous:
                    continue
                text = " ".join(filter(None, words(part._element)))
                if sum(c.isalpha() for c in text) >= 3 and text not in texts:  # not just a page number
                    texts.append(text)
        return texts


def _row_cells(tr: Any, reader: _Reader) -> list[str]:
    cells: list[str] = []
    for tc in (el for el in _body_children(tr) if el.tag == _W + "tc"):
        pr = tc.find(_W + "tcPr")
        span = 1
        vcont = False
        if pr is not None:
            gs = pr.find(_W + "gridSpan")
            if gs is not None:
                try:
                    span = max(1, int(gs.get(_W + "val", "1")))
                except ValueError:
                    span = 1
            vm = pr.find(_W + "vMerge")
            # <w:vMerge/> or val="continue" is a continuation of the cell above.
            vcont = vm is not None and vm.get(_W + "val", "continue") == "continue"
        text = "" if vcont else reader.cell(tc)
        cells.append(text)
        cells.extend([""] * (span - 1))
    return cells


def _render_table(tbl: Any, reader: _Reader) -> tuple[str, list[str], list[list[str]]] | None:
    rows = [_row_cells(tr, reader) for tr in _body_children(tbl) if tr.tag == _W + "tr"]
    rows = [r for r in rows if any(c for c in r)]
    if not rows:
        return None
    width = max(len(r) for r in rows)
    rows = [r + [""] * (width - len(r)) for r in rows]
    text = "\n".join("| " + " | ".join(r) + " |" for r in rows)
    return text, rows[0], rows[1:]


def parse_docx(data: bytes) -> ParsedDocument:
    import docx  # python-docx

    if not zipfile.is_zipfile(io.BytesIO(data)):
        # Not a zip: corrupt, or an encrypted (OLE) Office file.
        raise _invalid()
    try:
        document = docx.Document(io.BytesIO(data))
        body = document.element.body
        reader = _Reader(document)
    except Exception as exc:  # any python-docx/opc failure means an unreadable package
        raise _invalid() from exc

    blocks: list[Block] = []
    stack: list[tuple[int, str]] = []

    def path() -> list[str]:
        return [t for _, t in stack]

    def add_paragraph(p: Any) -> None:
        text, label = reader.numbered_text(p)
        if not text or text == label:
            return
        style_id = child_value(p.find(_W + "pPr"), "pStyle")
        level = reader.heading_level(style_id)
        if level and len(text) <= MAX_HEADING_CHARS:
            while stack and stack[-1][0] >= level:
                stack.pop()
            stack.append((level, text))
            blocks.append(Block(type="heading", text=text, heading_path=path(), meta={"level": level}))
        else:
            style = reader.style_name(style_id)
            is_list = label is not None or (_LIST_STYLE.match(style) is not None and style.lower() != "list paragraph")
            blocks.append(Block(type="list_item" if is_list else "paragraph", text=text, heading_path=path()))

    def add_table(tbl: Any) -> None:
        if rendered := _render_table(tbl, reader):
            text, header, rows = rendered
            meta = {"header": header, "rows": rows, "source": "docx"}
            blocks.append(Block(type="table", text=text, heading_path=path(), meta=meta))

    def add_all(parent: Any) -> None:
        for el in _body_children(parent):
            if el.tag == _W + "p":
                add_paragraph(el)
            elif el.tag == _W + "tbl":
                add_table(el)
            blocks.extend(Block(type="paragraph", text=note, heading_path=path()) for note in reader.notes())
            outside = stack[:]
            for box in reader.boxes():
                add_all(box)
                stack[:] = outside

    add_all(body)
    if not blocks:
        raise IngestError("EMPTY_EXTRACTION", "No readable text was found in this file.")
    blocks.extend(Block(type="paragraph", text=text, furniture=True) for text in reader.page_furniture(document))
    return assemble(blocks, page_count=None)
