"""Parts of a Word paragraph that are not stored as plain text: symbol-font characters, check boxes and equations."""

from __future__ import annotations

import re
from typing import Any

from .docx_numbering import W

M = "{http://schemas.openxmlformats.org/officeDocument/2006/math}"

# The Symbol font keeps Greek and mathematics at the codes of ordinary letters. "·" marks codes without a meaning in text.
_SYMBOL = dict(zip(range(0x21, 0x7F), (
    "!∀#∃%&∋()∗+,−./0123456789:;<=>?≅ΑΒΧΔΕΦΓΗΙϑΚΛΜΝΟΠΘΡΣΤΥςΩΞΨΖ[∴]⊥_‾αβχδεφγηιϕκλμνοπθρστυϖωξψζ{|}∼"), strict=True))
_SYMBOL |= dict(zip(range(0xA0, 0xE6), (
    "€ϒ′≤⁄∞ƒ♣♦♥♠↔←↑→↓°±″≥×∝∂•÷≠≡≈…|—↵ℵℑℜ℘⊗⊕∅∩∪⊃⊇⊄⊂⊆∈∉∠∇®©™∏√⋅¬∧∨⇔⇐⇑⇒⇓◊〈®©™∑"), strict=True))
_SYMBOL |= {0xF1: "〉", 0xF2: "∫"}
_WINGDINGS = {0x6F: "☐", 0x71: "☐", 0x78: "☒", 0xA8: "☐", 0xFB: "✗", 0xFC: "✓", 0xFD: "☒", 0xFE: "☑",
              0xDF: "←", 0xE0: "→", 0xE1: "↑", 0xE2: "↓", 0xE8: "→", 0x6C: "•", 0x6E: "•", 0x9F: "•", 0xA7: "•"}
_PRIVATE = re.compile("[\uf020-\uf0ff]")  # where Word puts the characters of a symbol font
_ATOM = re.compile(r"[\w.,%]*|.")


def symbol(font: str | None, code: int) -> str:
    name = (font or "").lower()
    code &= 0xFF if 0xF000 <= code <= 0xF0FF else 0xFFFFFF
    if name.startswith("wingdings"):
        return _WINGDINGS.get(code, "") if name == "wingdings" else ""
    if name == "symbol" or not name:
        return _SYMBOL.get(code, "")
    return chr(code) if code >= 0x20 else ""


def run_text(node: Any) -> str:
    """Text of a w:t element. Characters typed in a symbol font are translated."""
    text = node.text or ""
    if not _PRIVATE.search(text):
        return text
    fonts = node.getparent().find(f"{W}rPr/{W}rFonts")
    font = None if fonts is None else fonts.get(W + "ascii") or fonts.get(W + "hAnsi")
    return _PRIVATE.sub(lambda m: symbol(font, ord(m[0])), text)


def symbol_element(node: Any) -> str:
    try:
        return symbol(node.get(W + "font"), int(node.get(W + "char", ""), 16))
    except ValueError:
        return ""


def check_box(node: Any) -> str:
    """A legacy form field. `w:checked` is the user's choice, `w:default` the state the form was made with."""
    state = node.find(W + "checked")
    state = node.find(W + "default") if state is None else state
    return "☐" if state is None or state.get(W + "val", "1") in ("0", "false") else "☒"


def equation(el: Any) -> str:
    """An equation on one line: a fraction as a/b, a power as a^b, an index as a_b."""

    def part(name: str) -> str:
        return "".join(equation(child) for child in el.findall(M + name))

    def group(name: str) -> str:
        text = part(name)
        return text if _ATOM.fullmatch(text) else f"({text})"

    def char(name: str, default: str) -> str:
        properties = el.find(el.tag + "Pr")
        found = properties.find(M + name) if properties is not None else None
        return default if found is None else found.get(M + "val", "")

    def scripts(sub: bool, sup: bool) -> str:
        return (f"_{group('sub')}" if sub and part("sub") else "") + (f"^{group('sup')}" if sup and part("sup") else "")

    match str(el.tag).removeprefix(M):
        case "t":
            return el.text or ""
        case "f":
            return f"{group('num')}/{group('den')}"
        case "sSup" | "sSub" | "sSubSup" as kind:
            return group("e") + scripts(kind != "sSup", kind != "sSub")
        case "rad":
            return f"{part('deg')}√{group('e')}"
        case "nary":
            return f"{char('chr', '∫')}{scripts(True, True)} {part('e')}"
        case "d":
            inner = ", ".join(equation(child) for child in el.findall(M + "e"))
            return f"{char('begChr', '(')}{inner}{char('endChr', ')')}"
        case "m":
            return "[" + "; ".join(", ".join(equation(e) for e in row.findall(M + "e")) for row in el.findall(M + "mr")) + "]"
        case _:
            return "".join(equation(child) for child in el)


__all__ = ["M", "check_box", "equation", "run_text", "symbol", "symbol_element"]
