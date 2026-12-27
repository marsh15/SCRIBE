"""Geometry of a PDF page: which way its characters run, and in which order they are read.

A PDF stores where each character is drawn. It does not store lines, columns or a reading order, so this module

* takes a character that is drawn twice to look bold only once;
* finds the direction of the text: sideways text is turned upright before it is read, and slanted text (a DRAFT stamp) is
  kept apart from the text it crosses;
* reads text that is set in columns one column after the other. The rows of a table stay together.

It works on pdfplumber's character dictionaries. The origin of all coordinates is the top left corner.
"""

from __future__ import annotations

import math
import statistics
from collections import Counter
from dataclasses import dataclass, field
from itertools import groupby
from typing import Any, Iterable

from pdfplumber.utils.text import chars_to_textmap

Char = dict[str, Any]
Box = tuple[float, float, float, float]  # x0, top, x1, bottom

MARGIN = 0.08  # share of the page height at the top and at the bottom where page headers and footers are
_MAX_SLANT = 5  # degrees; a scan that was fed in slightly crooked is still straight text


def box_of(items: Iterable[Any]) -> Box:
    boxes = [(i["x0"], i["top"], i["x1"], i["bottom"]) if isinstance(i, dict) else i for i in items]
    return min(b[0] for b in boxes), min(b[1] for b in boxes), max(b[2] for b in boxes), max(b[3] for b in boxes)


# ------------------------------------------------------------------ direction


def turn(box: Box, angle: int, width: float, height: float) -> Box:
    """Where `box` is after a page of this size is turned clockwise. Turning it on by 360 - angle undoes that."""
    x0, top, x1, bottom = box
    match angle % 360:
        case 90:
            return height - bottom, x0, height - top, x1
        case 180:
            return width - x1, height - bottom, width - x0, height - top
        case 270:
            return top, width - x1, bottom, width - x0
    return box


def direction(char: Char) -> int | None:
    """How far to turn the page clockwise so that this character is upright: 0, 90, 180 or 270. None: it is slanted."""
    a, b = char["matrix"][:2]
    if b == 0 and a >= 0:
        return 0
    angle = math.degrees(math.atan2(b, a))
    nearest = round(angle / 90) * 90
    return nearest % 360 if abs(angle - nearest) <= _MAX_SLANT else None


def turned(char: Char, angle: int, width: float, height: float) -> Char:
    x0, top, x1, bottom = turn((char["x0"], char["top"], char["x1"], char["bottom"]), angle, width, height)
    return {**char, "x0": x0, "top": top, "x1": x1, "bottom": bottom, "doctop": top, "width": x1 - x0,
            "height": bottom - top, "size": bottom - top, "upright": True, "matrix": (1, 0, 0, 1, x0, top)}


def slanted_text(chars: list[Char]) -> str:
    """Slanted characters in the order they are drawn, with a space where the distance shows one."""
    out = ""
    last: Char | None = None
    for c in chars:
        if last is not None:
            away = math.dist((c["x0"], c["top"]), (last["x0"], last["top"]))
            if away > 1.6 * max(last["width"], last["height"]) and not out.endswith(" "):
                out += " "
        out += c["text"]
        last = c
    return " ".join(out.split())


# ------------------------------------------------------------------ characters


def without_copies(chars: list[Char]) -> list[Char]:
    """Drop a character that is drawn again almost at the same place: the usual way to fake bold type."""
    if len({(c["text"], round(c["x0"]), round(c["top"])) for c in chars}) > len(chars) - 3:
        return chars
    kept: list[Char] = []
    seen: dict[tuple[str, int, int, int], Char] = {}
    for c in chars:
        size = max(round(c["size"]), 1)
        near = 0.12 * size  # the narrowest letters are 0.2 of the size wide, so "ll" is never a copy
        column, line = int(c["x0"] / near), int(c["top"] / near)
        around = (seen.get((c["text"], size, column + i, line + j)) for i in (-1, 0, 1) for j in (-1, 0, 1))
        if any(o is not None and abs(o["x0"] - c["x0"]) < near and abs(o["top"] - c["top"]) < near for o in around):
            continue
        seen[(c["text"], size, column, line)] = c
        kept.append(c)
    return kept


def text_lines(chars: list[Char]) -> list[dict[str, Any]]:
    """Lines from top to bottom, each with its `text`, box and `chars`: what pdfplumber finds on a page with these characters."""
    return chars_to_textmap(chars).extract_text_lines(strip=True, return_chars=True) if chars else []


# ------------------------------------------------------------------ columns


@dataclass(eq=False)
class Part:
    """Characters of one line without a wide gap between them, or a ruled table (no characters)."""

    x0: float
    top: float
    x1: float
    bottom: float
    line: int = -1
    chars: list[Char] = field(default_factory=list)
    table: Any = None


def parts_of(lines: list[dict[str, Any]]) -> list[Part]:
    """Lines cut where a gutter between two columns could be."""
    parts: list[Part] = []
    for number, line in enumerate(lines):
        run: list[Char] = []
        for c in line["chars"]:
            if not c["text"].strip():
                continue
            if run and c["x0"] - max(o["x1"] for o in run[-2:]) > max(6, 0.8 * c["size"]):
                parts.append(Part(*box_of(run), number, run))
                run = []
            run.append(c)
        if run:
            parts.append(Part(*box_of(run), number, run))
    return parts


def _lines_in(side: list[Part]) -> list[tuple[float, str]]:
    """(width, text) of every line of one side."""
    lines: dict[int, list[Part]] = {}
    for part in side:
        if part.chars:
            lines.setdefault(part.line, []).append(part)
    return [(max(p.x1 for p in ps) - min(p.x0 for p in ps), "".join(c["text"] for p in ps for c in p.chars)) for ps in lines.values()]


def _is_broad(side: list[Part]) -> bool:
    """Lines at least ten letters wide that are not mostly numbers. A table drawn with "|" is never cut into columns."""
    lines = _lines_in(side)
    if not lines or 4 * sum("|" in t for _, t in lines) >= len(lines):
        return False
    size = statistics.median(p.chars[0]["size"] for p in side if p.chars)
    text = "".join(t for _, t in lines)
    return statistics.median(w for w, _ in lines) >= 10 * size and sum(c.isdigit() for c in text) < 0.3 * len(text)


def _is_running_text(side: list[Part]) -> bool:
    """Sentences that go on from line to line and fill their column. The cells of a table do neither, and reading a table
    column by column would separate every value from its name."""
    lines = _lines_in(side)
    if len(lines) < 3 or not _is_broad(side):
        return False
    width = max(p.x1 for p in side) - min(p.x0 for p in side)
    full = sum(w >= 0.7 * width for w, _ in lines)
    first_letters = (next((c for c in t if c.isalpha()), "") for _, t in lines)
    starts = [c for c in first_letters if c.lower() != c.upper()]  # a script without capital letters has none
    return 2 * full >= len(lines) and (not starts or 4 * sum(s.islower() for s in starts) >= len(lines))


@dataclass(eq=False)
class _Band:
    """What is on both sides of a gutter, between two heights of the page."""

    left: list[Part]
    right: list[Part]
    kind: str = "lines"  # read line by line; or "columns", "table row", "table row with long cells"

    @property
    def parts(self) -> list[Part]:
        return self.left + self.right


def _divide(parts: list[Part], edge: float) -> _Band:
    return _Band([p for p in parts if p.x0 < edge - 2], [p for p in parts if p.x0 >= edge - 2])


def _strips(parts: list[Part]) -> list[list[Part]]:
    """`parts` cut where a strip of white, higher than the space between two lines, runs across all of them."""
    strips: list[list[Part]] = []
    bottom = -math.inf
    for part in parts:
        if part.top - bottom > 0.7 * (part.chars[0]["size"] if part.chars else 10):
            strips.append([])
        strips[-1].append(part)
        bottom = max(bottom, part.bottom)
    return strips


def _in_columns(band: _Band, edge: float, depth: int) -> bool:
    if not band.left or not band.right or statistics.median(p.x1 for p in band.left) > edge - 7:
        return False
    left, right = _is_running_text(band.left), _is_running_text(band.right)
    # one of the sides can consist of columns itself
    return left and (right or _split(band.right, depth + 1) is not None) or right and _split(band.left, depth + 1) is not None


def _bands(parts: list[Part], edge: float, depth: int) -> list[_Band]:
    """The bands of a piece of the page that nothing crosses the gutter in."""
    strips = [_divide(strip, edge) for strip in _strips(parts)]
    shared = [b for b in strips if b.left and b.right]
    if len(shared) >= 3 and all(abs(b.left[0].top - b.right[0].top) <= 3 for b in shared):
        # Both sides begin at the same height again and again: the rows of a table without lines.
        for band in shared:
            band.kind = "table row with long cells" if len(_lines_in(band.left)) > 1 else "table row"
        return strips
    whole = _divide(parts, edge)
    if _in_columns(whole, edge, depth):
        whole.kind = "columns"
        return [whole]
    for band in shared:
        if _in_columns(band, edge, depth):
            band.kind = "columns"
    for order in (strips, strips[::-1]):  # a column that begins above or ends below the other one
        for band, following in zip(order, order[1:]):
            if band.kind == "columns" and not (following.left and following.right):
                following.kind = "columns"
    return strips


def _columns_at(parts: list[Part], edge: float, depth: int) -> tuple[list[list[Part]], int]:
    """Groups in reading order if a column begins at `edge`, and the number of parts that are in columns then (0: none)."""
    bands: list[_Band] = []
    between: list[Part] = []
    for part in parts:
        if part.x0 < edge - 2 and part.x1 >= edge - 1:  # it crosses the gutter: both sides above are read before it
            bands += [*_bands(between, edge, depth), _Band([part], [])]
            between = []
        else:
            between.append(part)
    bands += _bands(between, edge, depth)
    if any(b.kind == "columns" for b in bands):  # then two or three lines next to each other are columns as well
        for band in bands:
            if band.kind == "lines" and _is_broad(band.left) and _is_broad(band.right):
                band.kind = "columns"
    groups: list[list[Part]] = []
    count = 0
    for kind, run in groupby(bands, key=lambda b: b.kind.removesuffix("table row") or "lines"):
        same = list(run)
        if kind == "columns":
            for side in ([p for b in same for p in b.left], [p for b in same for p in b.right]):
                groups += _split(side, depth + 1) or [side]
        elif kind == "lines":
            groups.append([p for b in same for p in b.parts])
            continue
        else:
            groups += [side for b in same for side in (b.left, b.right)]
        count += sum(len(b.parts) for b in same)
    return groups, count


def _split(parts: list[Part], depth: int = 0) -> list[list[Part]] | None:
    """The best way to read `parts` (sorted from top to bottom) in columns, or None."""
    if depth > 3:
        return None
    starts = Counter(round(p.x0) for p in parts if p.chars)
    best: list[list[Part]] | None = None
    most = 0
    for edge in starts:
        if starts[edge - 1] + starts[edge] + starts[edge + 1] >= 3:  # the lines of a column begin below each other
            groups, count = _columns_at(parts, edge, depth)
            if count > most:
                best, most = groups, count
    return best


def characters_of(groups: list[list[Part]], chars: list[Char]) -> list[list[Char]]:
    """The characters of each group with the spaces between them, which are not part of any line that pdfplumber returns. A
    space belongs to the character it is drawn after."""
    owner = {id(c): i for i, group in enumerate(groups) for part in group for c in part.chars}
    out: list[list[Char]] = [[] for _ in groups]
    current: int | None = None
    for c in chars:
        current = owner.get(id(c), current)
        if current is not None:
            out[current].append(c)
    return out


def reading_order(parts: list[Part], height: float) -> list[list[Part]] | None:
    """Groups of parts in the order they are read, or None when the page has no columns and is read line by line."""
    parts = sorted(parts, key=lambda p: p.top)
    above = [p for p in parts if p.bottom <= height * MARGIN]
    below = [p for p in parts if p.top >= height * (1 - MARGIN)]
    outside = {id(p) for p in above + below}
    groups = _split([p for p in parts if id(p) not in outside])
    return None if groups is None else [g for g in (above, *groups, below) if g]
