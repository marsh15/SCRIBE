"""Values typed into the fields of a PDF form, and text added on top of a page in a PDF viewer.

Both are annotations: a PDF library that reads the text of a page returns the labels of a filled form and none of the
answers. `field_characters` returns them as characters at the place where a reader sees them, so that the rest of the
parser puts "Full name" and "Asha Rao" on one line.
"""

from __future__ import annotations

from typing import Any, Iterator

from pdfminer.pdftypes import PDFStream, resolve1
from pdfminer.psparser import PSLiteral
from pdfminer.utils import apply_matrix_pt, decode_text

from .pdf_layout import Box, Char

_HIDDEN = 2 | 32  # annotation flags: Hidden, NoView
_PASSWORD, _PUSH_BUTTON = 1 << 13, 1 << 16  # field flags
_MAX_CHARS = 20_000  # per field


def _name(value: Any) -> str:
    value = resolve1(value)
    return str(value.name) if isinstance(value, PSLiteral) else ""


def _string(value: Any) -> str:
    value = resolve1(value)
    if isinstance(value, PDFStream):
        value = value.get_data()
    if isinstance(value, bytes):
        value = value[3:].decode("utf-8", "replace") if value.startswith(b"\xef\xbb\xbf") else decode_text(value)
    return value[:_MAX_CHARS] if isinstance(value, str) else ""


def _inherited(field: dict[str, Any], key: str) -> Any:
    """A field can be drawn in several places. What they share is stored in their parent."""
    for _ in range(8):
        if key in field:
            return resolve1(field[key])
        parent = resolve1(field.get("Parent"))
        if not isinstance(parent, dict):
            break
        field = parent
    return None


def _choice(widget: dict[str, Any], value: Any) -> str:
    """The text that a list shows for the value that it stores."""
    for option in resolve1(_inherited(widget, "Opt")) or []:
        option = resolve1(option)
        if isinstance(option, list) and len(option) == 2 and _string(option[0]) == _string(value):
            return _string(option[1])
    return _string(value)


def _value(widget: dict[str, Any]) -> str:
    kind = _name(_inherited(widget, "FT"))
    flags = _inherited(widget, "Ff")
    flags = flags if isinstance(flags, int) else 0
    value = _inherited(widget, "V")
    if kind == "Tx" and not flags & _PASSWORD:
        return _string(value)
    if kind == "Ch":
        return ", ".join(filter(None, (_choice(widget, v) for v in (value if isinstance(value, list) else [value]))))
    if kind == "Btn" and not flags & _PUSH_BUTTON:
        return "☐" if _name(widget.get("AS")) in ("", "Off") else "☒"
    return ""


def _shown(page: Any) -> Iterator[tuple[Box, str]]:
    """Box (origin top left) and text of every annotation of the page that shows text."""
    x0, y0, x1, y1 = page.page_obj.mediabox
    matrix = {90: (0, -1, 1, 0, -y0, x1), 180: (-1, 0, 0, -1, x1, y1), 270: (0, 1, -1, 0, y1, -x0)}.get(
        page.rotation, (1, 0, 0, 1, -x0, -y0))
    for item in resolve1(page.page_obj.annots) or []:
        annotation = resolve1(item)
        if not isinstance(annotation, dict):
            continue
        flags, rect = resolve1(annotation.get("F")), resolve1(annotation.get("Rect"))
        if isinstance(flags, int) and flags & _HIDDEN or not isinstance(rect, list) or len(rect) != 4:
            continue
        kind = _name(annotation.get("Subtype"))
        text = _value(annotation) if kind == "Widget" else _string(annotation.get("Contents")) if kind == "FreeText" else ""
        if not text.strip():
            continue
        (ax, ay), (bx, by) = (apply_matrix_pt(matrix, (float(resolve1(x)), float(resolve1(y)))) for x, y in (rect[:2], rect[2:]))
        yield (min(ax, bx), page.height - max(ay, by), max(ax, bx), page.height - min(ay, by)), text


def field_characters(page: Any, printed: list[Char]) -> list[Char]:
    """`printed`: the upright characters of the page. A value stands on the line that its field is next to."""
    out: list[Char] = []
    for (x0, top, x1, bottom), text in _shown(page):
        beside = [c for c in printed if top <= (c["top"] + c["bottom"]) / 2 <= bottom and c["text"].strip()]
        inside = "".join(c["text"] for c in beside if x0 <= (c["x0"] + c["x1"]) / 2 <= x1)
        if inside and inside == "".join(text.split()):
            continue  # drawn on the page as well
        if beside:
            nearest = min(beside, key=lambda c: max(x0 - c["x1"], c["x0"] - x1, 0))
            size, line_top = nearest["size"], nearest["top"]
        else:
            size = min(10.0, (bottom - top) * 0.8)
            line_top = (top + bottom - size) / 2 if "\n" not in text and "\r" not in text else top
        for line in text.splitlines():
            line = f" {' '.join(line.split())} "  # apart from what is printed right next to the field
            width = min(0.5 * size, (x1 - x0) / len(line))
            for i, char in enumerate(line):
                left = x0 + i * width
                out.append({
                    "object_type": "char", "text": char, "x0": left, "x1": left + width, "top": line_top,
                    "bottom": line_top + size, "doctop": line_top, "width": width, "height": size, "size": size,
                    "fontname": "form-field", "upright": True, "matrix": (1, 0, 0, 1, left, line_top),
                })
            line_top += 1.2 * size
    return out
