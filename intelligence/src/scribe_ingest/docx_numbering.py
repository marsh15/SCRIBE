"""Automatic numbers of Word paragraphs: "2.", "2.1", "(a)", "Article IV".

Word stores only "this paragraph is on level 1 of list 5"; the number a reader sees is computed when the page is drawn.
Without this module a contract has no "clause 2.1" to ask about.

How Word stores it: a paragraph (or its style) names a list (`w:num`) and a level. The list points to a definition
(`w:abstractNum`) with a format and a pattern such as "%1.%2" per level, and may restart it. Lists that share a definition
continue each other's count. A level starts again when a higher level is used, unless `w:lvlRestart` says otherwise.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Any, Callable

W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"
_PLACEHOLDER = re.compile(r"%([1-9])")


def child_value(parent: Any, name: str) -> str | None:
    """The w:val of the child element `name`, or None."""
    child = parent.find(W + name) if parent is not None else None
    return None if child is None else child.get(W + "val")


def _number(value: str | None, default: int) -> int:
    try:
        return int(value) if value is not None else default
    except ValueError:
        return default


def _letters(n: int) -> str:
    return chr(97 + (n - 1) % 26) * ((n - 1) // 26 + 1) if n > 0 else str(n)  # z is followed by aa, then bb


def roman(n: int) -> str:
    out = ""
    for value, digits in ((1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"),
                          (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")):
        out += digits * (max(n, 0) // value)
        n = max(n, 0) % value
    return out


def _ordinal(n: int) -> str:
    return f"{n}{'th' if 10 <= n % 100 <= 20 else {1: 'st', 2: 'nd', 3: 'rd'}.get(n % 10, 'th')}"


_FORMATS: dict[str, Callable[[int], str]] = {
    "decimalZero": lambda n: f"{n:02d}",
    "lowerLetter": _letters,
    "upperLetter": lambda n: _letters(n).upper(),
    "lowerRoman": roman,
    "upperRoman": lambda n: roman(n).upper(),
    "ordinal": _ordinal,
    "none": lambda n: "",
}  # everything else is written with digits


@dataclass
class _Level:
    format: str
    pattern: str
    start: int
    digits_only: bool  # w:isLgl: "Article I" but "1.1"
    restart_after: int | None  # w:lvlRestart: 0 = never, k = when level k (counted from 1) is used
    style: str | None

    @classmethod
    def read(cls, lvl: Any) -> _Level:
        restart = child_value(lvl, "lvlRestart")
        return cls(
            format=child_value(lvl, "numFmt") or "decimal",
            pattern=child_value(lvl, "lvlText") or "",
            start=_number(child_value(lvl, "start"), 1),
            digits_only=lvl.find(W + "isLgl") is not None and child_value(lvl, "isLgl") not in ("0", "false"),
            restart_after=None if restart is None else _number(restart, 0),
            style=child_value(lvl, "pStyle"),
        )


def _read_levels(parent: Any) -> dict[int, _Level]:
    return {_number(lvl.get(W + "ilvl"), 0): _Level.read(lvl) for lvl in parent.findall(W + "lvl")}


class Numbering:
    """Ask `label` for every paragraph once, in document order: it counts."""

    def __init__(self, numbering: Any | None, styles: dict[str, Any]) -> None:
        self._styles = styles
        self._definition: dict[str, str] = {}  # list -> definition
        self._levels: dict[str, dict[int, _Level]] = {}  # list -> its levels
        self._restarts: dict[str, dict[int, int]] = {}  # list -> level -> first number
        self._count: dict[str, dict[int, int]] = {}  # definition -> level -> current number
        if numbering is None:
            return
        definitions = {a.get(W + "abstractNumId"): a for a in numbering.findall(W + "abstractNum")}
        by_style = {child_value(a, "styleLink"): a for a in definitions.values() if child_value(a, "styleLink")}
        for num in numbering.findall(W + "num"):
            list_id, definition = num.get(W + "numId"), child_value(num, "abstractNumId")
            abstract = definitions.get(definition)
            if list_id is None or definition is None or abstract is None:
                continue
            levels = _read_levels(by_style.get(child_value(abstract, "numStyleLink"), abstract))
            restarts: dict[int, int] = {}
            for override in num.findall(W + "lvlOverride"):
                levels.update(_read_levels(override))
                if (first := child_value(override, "startOverride")) is not None:
                    restarts[_number(override.get(W + "ilvl"), 0)] = _number(first, 1)
            self._definition[list_id], self._levels[list_id], self._restarts[list_id] = definition, levels, restarts

    def _of_style(self, style_id: str | None) -> tuple[str | None, int]:
        """List and level that a style, or the style it is based on, gives to its paragraphs."""
        for _ in range(12):
            style = self._styles.get(style_id or "")
            if style is None:
                break
            numbering = style.find(f"{W}pPr/{W}numPr")
            if (list_id := child_value(numbering, "numId")) is not None:
                # a level is linked to the style from the definition's side when the style does not name one
                linked = [i for i, level in self._levels.get(list_id, {}).items() if level.style == style_id]
                return list_id, _number(child_value(numbering, "ilvl"), linked[0] if linked else 0)
            style_id = child_value(style, "basedOn")
        return None, 0

    def label(self, paragraph: Any) -> str | None:
        """The number in front of `paragraph`, "" for a bullet or an unknown list, None when it is not in a list."""
        properties = paragraph.find(W + "pPr")
        own = properties.find(W + "numPr") if properties is not None else None
        list_id, level = self._of_style(child_value(properties, "pStyle"))
        list_id = child_value(own, "numId") or list_id
        level = _number(child_value(own, "ilvl"), level if child_value(own, "numId") is None else 0)
        if list_id is None or list_id == "0":
            return None
        levels = self._levels.get(list_id, {})
        current = levels.get(level)
        if current is None or current.format == "bullet":
            return ""
        count = self._count.setdefault(self._definition[list_id], {})
        restarts = self._restarts[list_id]
        if level in restarts:
            count[level] = restarts.pop(level)  # once: the next paragraph of this list counts on
        else:
            count[level] = count[level] + 1 if level in count else current.start
        for deeper in [i for i in count if i > level]:
            after = levels[deeper].restart_after if deeper in levels else None
            if after is None or level < after:
                del count[deeper]

        def number(match: re.Match[str]) -> str:
            i = int(match[1]) - 1
            shown = levels.get(i, current)
            write = str if current.digits_only else _FORMATS.get(shown.format, str)
            return write(count.get(i, shown.start))

        return _PLACEHOLDER.sub(number, current.pattern).strip()
