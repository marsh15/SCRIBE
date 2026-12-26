"""Hand-written Markdown block parser (no dependency).

Supported: ATX and setext headings, paragraphs, bullet/numbered list items
(nested, `meta["depth"]`), fenced and indented code blocks (content only, one
block each), pipe tables (raw rows kept, header recoverable from `meta`), YAML front matter
(emitted as a `code` block with `meta["frontmatter"]`). Inline markup is left
as written so quote checks against the source hold, except for pictures that are
stored in the file itself (Google Docs): their data is not text. `page` is always None;
`meta["line"]` is the line of the file (from 1) on which the text starts.
heading_path of a heading block includes the heading itself.
"""

from __future__ import annotations

import re

from .errors import IngestError
from .model import MAX_HEADING_CHARS, Block, ParsedDocument, assemble
from .text import decode_with_encoding, encoding_warnings, normalize_lines

# In every pattern two neighbouring parts that repeat never match the same character: "[ \t]*" before "[^`]*" took the square
# of the number of spaces.
_ATX = re.compile(r"^ {0,3}(#{1,6})(?=[ \t]|$)")
_SETEXT = re.compile(r"^ {0,3}(=+|-+)[ \t]*$")
_FENCE = re.compile(r"^( {0,3})(`{3,}(?!`)|~{3,}(?!~))([^`]*)$")
_HR = re.compile(r"^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$")
_LIST = re.compile(r"^(\s*)([-*+]|\d{1,9}[.)])[ \t]+(.*)$")
_SEP_CELL = re.compile(r":?-+:?")
_QUOTE = re.compile(r"^ {0,3}>[ ]?(.*)$")
_INDENT = re.compile(r"^(?: {4}| {0,3}\t)")
_PICTURE_SOURCE = re.compile(r"^ {0,3}\[[^\]]+\]:[ \t]*<?data:[^\s>]*;base64,…>?$")  # [image1]: <data:image/png;base64,…>


def _title(line: str, marks: re.Match[str]) -> str:
    """Text of an ATX heading, without the marks that may close it ("## Title ##"); "C#" keeps its own."""
    text = line[marks.end():].strip()
    bare = text.rstrip("#")
    return bare.rstrip() if not bare or bare[-1] in " \t" else text


def _split_row(line: str) -> list[str]:
    s = line.strip()
    if s.startswith("|"):
        s = s[1:]
    if s.endswith("|") and not s.endswith("\\|"):
        s = s[:-1]
    return [c.strip() for c in re.split(r"(?<!\\)\|", s)]


def is_separator_row(line: str) -> bool:
    """The line below the column titles of a pipe table: |---|:-:|"""
    return all(map(_SEP_CELL.fullmatch, _split_row(line)))


def _is_table_start(lines: list[str], i: int) -> bool:
    return "|" in lines[i] and i + 1 < len(lines) and "|" in lines[i + 1] and is_separator_row(lines[i + 1])


def _starts_block(lines: list[str], i: int) -> bool:
    ln = lines[i]
    return bool(
        _ATX.match(ln)
        or _FENCE.match(ln)
        or _HR.match(ln)
        or _LIST.match(ln)
        or _is_table_start(lines, i)
    )


def parse_markdown(data: bytes) -> ParsedDocument:
    source, encoding = decode_with_encoding(data)
    lines = ["" if _PICTURE_SOURCE.match(ln) else ln.lstrip("\f") for ln in normalize_lines(source)]
    blocks: list[Block] = []
    stack: list[tuple[int, str]] = []
    n = len(lines)
    i = 0

    def path() -> list[str]:
        return [t for _, t in stack]

    def add_heading(level: int, title: str, line: int) -> None:
        if len(title) > MAX_HEADING_CHARS:
            blocks.append(Block(type="paragraph", text=title, heading_path=path(), meta={"line": line}))
            return
        while stack and stack[-1][0] >= level:
            stack.pop()
        stack.append((level, title))
        blocks.append(Block(type="heading", text=title, heading_path=path(), meta={"line": line}))

    # YAML front matter
    if n and lines[0].strip() == "---":
        for j in range(1, min(n, 60)):
            if lines[j].strip() in ("---", "..."):
                body = "\n".join(lines[1:j]).strip()
                if body:
                    first = next(k for k in range(1, j) if lines[k].strip())
                    blocks.append(
                        Block(type="code", text=body, meta={"frontmatter": True, "line": first + 1})
                    )
                i = j + 1
                break

    list_indents: list[int] = []
    while i < n:
        ln = lines[i]
        if ln.strip() == "":
            i += 1
            continue

        m = _FENCE.match(ln)
        if m:
            fence = m.group(2)
            lang = m.group(3).strip()
            j = i + 1
            body: list[str] = []
            while j < n:
                cm = re.match(r"^ {0,3}(" + re.escape(fence[0]) + r"{" + str(len(fence)) + r",})[ \t]*$", lines[j])
                if cm:
                    break
                body.append(lines[j])
                j += 1
            text = "\n".join(body).strip("\n")
            if text.strip():
                first = next(k for k, x in enumerate(body) if x)
                blocks.append(
                    Block(type="code", text=text, heading_path=path(), meta={"lang": lang, "line": i + 2 + first})
                )
            i = j + 1
            list_indents = []
            continue

        m = _ATX.match(ln)
        if m:
            title = _title(ln, m)
            if title:
                add_heading(len(m.group(1)), title, i + 1)
            i += 1
            list_indents = []
            continue

        if _HR.match(ln):
            i += 1
            continue

        if _INDENT.match(ln) and not list_indents:  # below a list item it is a paragraph of that item
            j = i
            while j < n and (not lines[j].strip() or _INDENT.match(lines[j])):
                j += 1
            text = "\n".join(_INDENT.sub("", x) for x in lines[i:j]).strip("\n")
            blocks.append(Block(type="code", text=text, heading_path=path(), meta={"lang": "", "line": i + 1}))
            i = j
            continue

        if _is_table_start(lines, i):
            header = _split_row(lines[i])
            rows: list[list[str]] = []
            raw = [lines[i].strip(), lines[i + 1].strip()]
            j = i + 2
            while j < n and lines[j].strip() and "|" in lines[j]:
                raw.append(lines[j].strip())
                rows.append(_split_row(lines[j]))
                j += 1
            blocks.append(
                Block(
                    type="table",
                    text="\n".join(raw),
                    heading_path=path(),
                    meta={"header": header, "rows": rows, "line": i + 1},
                )
            )
            i = j
            list_indents = []
            continue

        m = _LIST.match(ln)
        if m:
            indent = len(m.group(1).expandtabs(4))
            while list_indents and list_indents[-1] > indent:
                list_indents.pop()
            if not list_indents or list_indents[-1] < indent:
                list_indents.append(indent)
            depth = len(list_indents) - 1
            marker = m.group(2)
            item = [m.group(3).strip()]
            j = i + 1
            # lazy/indented continuation lines (no blank line, not a new block)
            while j < n and lines[j].strip() and not _starts_block(lines, j):
                if _SETEXT.match(lines[j]):
                    break
                item.append(lines[j].strip())
                j += 1
            text = "\n".join(item).strip()
            if text:
                first = next(k for k, x in enumerate(item) if x)
                blocks.append(
                    Block(
                        type="list_item",
                        text=text,
                        heading_path=path(),
                        meta={
                            "depth": depth,
                            "ordered": marker[0].isdigit(),
                            "marker": marker,
                            "line": i + 1 + first,
                        },
                    )
                )
            i = j
            continue

        # paragraph (possibly a setext heading)
        if not ln[:1].isspace():
            list_indents = []
        para: list[str] = []
        j = i
        setext_level = 0
        while j < n and lines[j].strip():
            if para:
                sm = _SETEXT.match(lines[j])
                if sm:
                    setext_level = 1 if sm.group(1)[0] == "=" else 2
                    j += 1
                    break
                if _starts_block(lines, j):
                    break
            qm = _QUOTE.match(lines[j])
            para.append((qm.group(1) if qm else lines[j]).strip())
            j += 1
        text = "\n".join(para).strip()
        start = i + 1 + next((k for k, x in enumerate(para) if x), 0)
        if setext_level and text:
            add_heading(setext_level, " ".join(p for p in para if p), start)
        elif text:
            blocks.append(Block(type="paragraph", text=text, heading_path=path(), meta={"line": start}))
        i = max(j, i + 1)

    if not blocks:
        raise IngestError("EMPTY_EXTRACTION", "The file has no readable text.")
    return assemble(blocks, warnings=encoding_warnings(encoding))
