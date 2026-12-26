"""Plain-text parser, and the decoding shared by all text formats.

Paragraphs are split on blank lines and keep their internal line breaks
verbatim (only line endings and trailing spaces are normalised), so quote
checks against the source hold. Headings are detected conservatively:

* a single line underlined with ``===`` or ``---`` (3+ chars), level 1 / 2;
* a standalone ALL-CAPS line (>= 3 letters, <= 80 chars, no final period);
* a standalone short line (<= 8 words, <= 60 chars) ending with ``:`` that is
  followed by more text.

Decoding: a byte-order mark, then UTF-16 recognised by its zero bytes, then UTF-8,
in which single bytes that are not UTF-8 are read as Windows-1252 (text pasted from
an older program). Anything else was saved in an older encoding, which the file does
not name: it is Windows-1252 (Excel and Notepad in western languages) unless so many
bytes are not ASCII that no western text looks like that. Then charset-normalizer
picks one and the document carries the warning ``ENCODING_GUESSED:<name>``. The
viewer reads the stored file by the same rules (lib/files/stored-text.ts).

Pictures that are written into the text as ``data:`` addresses are cut to ``…``.
"""

from __future__ import annotations

import re

import charset_normalizer

from .errors import IngestError
from .model import MAX_HEADING_CHARS, Block, ParsedDocument, assemble

_UNDERLINE = re.compile(r"^(=|-){3,}$")
_ASCII = bytes(range(0x80))
_CONTROLS = bytes(b for b in range(0x20) if b not in b"\t\n\r\f\v\x1b")
_SAMPLE = 65_536
_ESCAPED = re.compile("[\udc80-\udcff]")  # how "surrogateescape" keeps a byte that is not UTF-8
_WINDOWS_1252 = {0xDC00 + b: bytes([b]).decode("cp1252", "replace") for b in range(0x80, 0x100)}
_PICTURE = re.compile(r"(data:[\w.+/-]{0,80}(?:;[\w.=-]{1,40}){0,3};base64,)[\w+/=%-]{60,}", re.ASCII)


def _utf16_without_mark(data: bytes) -> str | None:
    """Every other byte of UTF-16 text in a Latin alphabet is zero."""
    head = data[:4096]
    pairs = len(head) // 2
    if pairs < 4:
        return None
    first, second = head[0::2].count(0), head[1::2].count(0)
    if max(first, second) * 5 < pairs * 2 or min(first, second) * 20 > pairs:
        return None
    return "utf-16-be" if first > second else "utf-16-le"


def _utf8_with_stray_bytes(data: bytes) -> str | None:
    """The text, or None when most characters beyond ASCII are not UTF-8: then the whole file has another encoding."""
    text = data.decode("utf-8-sig", errors="surrogateescape")
    stray = len(_ESCAPED.findall(text))
    beyond_ascii = len(text) - len(text.encode("ascii", errors="ignore"))
    return text.translate(_WINDOWS_1252) if beyond_ascii - stray > stray else None


def _older_encoding(data: bytes) -> str:
    not_ascii = len(data.translate(None, _ASCII))
    visible = len(data.translate(None, b" \t\r\n"))
    if not_ascii > 6 and not_ascii * 4 > visible:
        sample = data[: data.rfind(b"\n", 0, _SAMPLE) + 1 or _SAMPLE]
        guess = charset_normalizer.from_bytes(sample).best()
        if guess is not None:
            return guess.encoding
    return "cp1252"


def decode_with_encoding(data: bytes) -> tuple[str, str]:
    """(text, encoding); see the top of this file. A file that is not text at all is refused."""
    if data.startswith((b"\xff\xfe", b"\xfe\xff")):
        encoding, text = "utf-16", data.decode("utf-16", errors="replace")
    elif unmarked := _utf16_without_mark(data):
        encoding, text = "utf-16", data.decode(unmarked, errors="replace")
    else:
        try:
            text = data.decode("utf-8-sig")
            encoding = "utf-8-sig" if data.startswith(b"\xef\xbb\xbf") else "utf-8"
        except UnicodeDecodeError:
            if (len(data) - len(data.translate(None, _CONTROLS))) * 20 > len(data):
                raise IngestError("INVALID_DOCUMENT", "This file is not plain text. Upload the original document, "
                                  "for example the PDF or Word file.") from None
            if mixed := _utf8_with_stray_bytes(data):
                encoding, text = "utf-8", mixed
            else:
                encoding = _older_encoding(data)
                text = data.decode(encoding, errors="replace")
    # NUL is dropped everywhere: Postgres text cannot store it, so one would fail every retry.
    return text.replace("\x00", ""), encoding


def encoding_warnings(encoding: str) -> list[str]:
    return [] if encoding in ("utf-8", "utf-8-sig", "utf-16", "cp1252") else [f"ENCODING_GUESSED:{encoding}"]


def normalize_lines(s: str) -> list[str]:
    """Lines without trailing space and without the data of pictures. There is one for every line of the file, so that a
    block can name the line it starts on (`meta["line"]`, from 1): that is how a citation finds its place in the original."""
    s = _PICTURE.sub(r"\1…", s.replace("\r\n", "\n").replace("\r", "\n"))
    return [ln.rstrip(" \t\f\v") for ln in s.split("\n")]


def _is_caps_heading(t: str) -> bool:
    # isupper() needs at least one capital: Hindi, Arabic or Japanese text has no case and is not "all caps"
    return sum(c.isalpha() for c in t) >= 3 and len(t) <= 80 and t.isupper() and not t.endswith(".")


def _is_colon_heading(t: str) -> bool:
    return t.endswith(":") and len(t) <= 60 and len(t.split()) <= 8 and len(t) > 1


def parse_text(data: bytes) -> ParsedDocument:
    text, encoding = decode_with_encoding(data)
    lines = normalize_lines(text)
    # paragraphs with the number of their first line, split on blank lines
    paras: list[tuple[int, list[str]]] = []
    inside = False
    for number, ln in enumerate(lines, start=1):
        if ln.startswith("\f"):  # a page break in text that was exported from a PDF
            inside = False
            ln = ln.lstrip("\f")
        if not ln.strip():
            inside = False
            continue
        if not inside:
            paras.append((number, []))
            inside = True
        paras[-1][1].append(ln)

    blocks: list[Block] = []
    stack: list[tuple[int, str]] = []
    structural_level = 0

    def push(level: int, title: str, line: int) -> None:
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, title))
        blocks.append(
            Block(type="heading", text=title, heading_path=[t for _, t in stack], meta={"line": line})
        )

    for i, (line, p) in enumerate(paras):
        has_next = i + 1 < len(paras)
        if len(p) == 2 and _UNDERLINE.match(p[1].strip()) and len(p[0].strip()) <= MAX_HEADING_CHARS:
            level = 1 if p[1].strip()[0] == "=" else 2
            structural_level = level
            push(level, p[0].strip(), line)
        elif len(p) == 1 and _UNDERLINE.match(p[0].strip()):
            continue  # stray rule
        elif len(p) == 1 and _is_caps_heading(p[0].strip()):
            structural_level = 1
            push(1, p[0].strip(), line)
        elif len(p) == 1 and has_next and _is_colon_heading(p[0].strip()):
            push(min(structural_level + 1, 6), p[0].strip(), line)
        else:
            blocks.append(
                Block(type="paragraph", text="\n".join(p), heading_path=[t for _, t in stack], meta={"line": line})
            )
    if not blocks:
        raise IngestError("EMPTY_EXTRACTION", "The file has no readable text.")
    return assemble(blocks, warnings=encoding_warnings(encoding))
