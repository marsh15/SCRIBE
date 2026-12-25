"""Section expansion and context packing (DESIGN B4 step 8).

One entry is one passage (child chunk) and gets one label. Whatever the model reads under a label is that passage's own
text, so the citation opens exactly what the model read, and the verifier judges the claim against it. `PackedEntry.passage`
is the text a citation of the entry quotes.

expand_sections policy
  * A passage is easier to understand with the text around it, so the other passages of its section are read too: in
    document order, each as its own entry. They carry `expanded_from_parent=True` and no rerank score, because the search
    did not find them.
  * A text that is already in the context is never added again (the same document stored twice, a repeated paragraph). The
    entry that holds it records the other places in `duplicates` / `also_in`.
  * A section is added only if what it adds costs <= budget * max_section_fraction (default 0.5, so one section can never
    crowd out the whole context) AND still fits next to everything before it. Otherwise only the passage that was found
    is added; its neighbours that were found too follow at their own rank, so nothing the search found is lost here.

pack policy: greedy in the given order; STOP AT THE FIRST ITEM THAT WOULD EXCEED THE BUDGET (no skip-and-fill-smaller: it
would reorder evidence by size and hide the rank cut-off). Everything from that item on is reported in `dropped` with a
reason. `used_tokens <= budget` always holds; a first item larger than the budget yields an empty context.

Tokens of an item = count_tokens(text) + count_tokens(heading_text) (heading is shown with it).
`PackedItem` (lead-owned) has no provenance fields, so `PackedEntry` wraps it with the dedup information and
`PackedContext` carries entries + budget accounting.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Awaitable, Callable, Mapping, Sequence
from uuid import UUID

from scribe_ingest.tokens import count_tokens as default_count_tokens

from .context import CharacterSpan, CompressedText, compress_text
from .dedup import DedupedItem, Provenance, provenance
from .types import Candidate, PackedItem, SpanRef

DEFAULT_BUDGET = 6000

SectionLoader = Callable[[list[UUID]], Awaitable[Mapping[UUID, Sequence[Candidate]]]]


@dataclass
class PackedEntry:
    item: PackedItem
    passage: str  # the chunk's whole text: what a citation of this entry quotes, however much of it the model read
    duplicates: list[UUID] = field(default_factory=list)
    also_in: list[Provenance] = field(default_factory=list)
    kept_spans: list[CharacterSpan] = field(default_factory=list)
    dropped_spans: list[CharacterSpan] = field(default_factory=list)


@dataclass(frozen=True)
class Dropped:
    chunk_id: UUID
    reason: str  # budget overflow/stop or "compression_empty" when no full sentence fits
    token_count: int
    dropped_spans: tuple[CharacterSpan, ...] = ()


@dataclass
class PackedContext:
    entries: list[PackedEntry]
    used_tokens: int
    budget_tokens: int
    dropped: list[Dropped] = field(default_factory=list)
    context_strategy: str | None = None

    @property
    def items(self) -> list[PackedItem]:
        return [e.item for e in self.entries]


def item_tokens(text: str, heading: str | None, count_tokens: Callable[[str], int]) -> int:
    return count_tokens(text) + (count_tokens(heading) if heading else 0)


def _entry(c: Candidate, count_tokens: Callable[[str], int], *, added: bool = False) -> PackedEntry:
    return PackedEntry(
        PackedItem(
            chunk_id=c.chunk_id, parent_id=c.parent_id, text=c.content, heading_text=c.heading_text, doc_name=c.doc_name,
            source_id=c.source_id, source_version_id=c.source_version_id, spans=list(c.spans),
            token_count=item_tokens(c.content, c.heading_text, count_tokens), rerank_score=None,
            expanded_from_parent=added,
        ),
        passage=c.content,
    )


def _found(entry: PackedEntry, item: DedupedItem) -> None:
    """Record on `entry` that the search found its text, as `item` (best rank first)."""
    entry.item.expanded_from_parent = False
    if entry.item.rerank_score is None:
        entry.item.rerank_score = item.ranked.rerank_score
    for place in (provenance(item.ranked), *item.also_in):
        if place.chunk_id != entry.item.chunk_id:
            entry.duplicates.append(place.chunk_id)
            entry.also_in.append(place)


def to_entries(items: Sequence[DedupedItem], count_tokens: Callable[[str], int] = default_count_tokens) -> list[PackedEntry]:
    """No section expansion: the passages that were found, in rank order."""
    out: list[PackedEntry] = []
    for d in items:
        entry = _entry(d.ranked.candidate, count_tokens)
        _found(entry, d)
        out.append(entry)
    return out


def compress_entries(
    entries: Sequence[PackedEntry],
    query: str,
    *,
    budget_tokens: int,
    count_tokens: Callable[[str], int] = default_count_tokens,
) -> tuple[list[PackedEntry], list[Dropped]]:
    """Compress candidate text, omitting entries with no complete sentence that fits."""
    out: list[PackedEntry] = []
    dropped: list[Dropped] = []
    for entry in entries:
        original_text = entry.item.text
        original_tokens = item_tokens(original_text, entry.item.heading_text, count_tokens)
        heading_tokens = count_tokens(entry.item.heading_text) if entry.item.heading_text else 0
        compressed: CompressedText = compress_text(
            original_text, query, budget_tokens=max(0, budget_tokens - heading_tokens),
            count_tokens=count_tokens,
        )
        if not compressed.text.strip():
            dropped_spans = compressed.dropped_spans
            if not dropped_spans and original_text:
                dropped_spans = (CharacterSpan(0, len(original_text)),)
            dropped.append(Dropped(entry.item.chunk_id, "compression_empty", original_tokens, dropped_spans))
            continue
        entry.item.text = compressed.text
        entry.item.token_count = item_tokens(compressed.text, entry.item.heading_text, count_tokens)
        entry.kept_spans = list(compressed.kept_spans)
        entry.dropped_spans = list(compressed.dropped_spans)
        out.append(entry)
    return out, dropped


async def expand_sections(
    items: Sequence[DedupedItem],
    section_loader: SectionLoader,
    *,
    budget_tokens: int = DEFAULT_BUDGET,
    count_tokens: Callable[[str], int] = default_count_tokens,
    max_section_fraction: float = 0.5,
) -> list[PackedEntry]:
    parent_ids = list(dict.fromkeys(d.ranked.candidate.parent_id for d in items if d.ranked.candidate.parent_id is not None))
    sections = await section_loader(parent_ids) if parent_ids else {}
    by_text: dict[str, PackedEntry] = {}  # content_hash -> the one entry that holds this text, in context order
    used = 0
    for d in items:
        hit = d.ranked.candidate
        if hit.content_hash not in by_text:
            section = sections.get(hit.parent_id, ()) if hit.parent_id is not None else ()
            new: dict[str, PackedEntry] = {}
            for passage in section:
                if passage.content_hash not in by_text and passage.content_hash not in new:
                    new[passage.content_hash] = _entry(passage, count_tokens, added=True)
            cost = sum(e.item.token_count for e in new.values())
            if hit.content_hash not in new or cost > budget_tokens * max_section_fraction or used + cost > budget_tokens:
                new = {hit.content_hash: _entry(hit, count_tokens)}
            by_text.update(new)
            used += sum(e.item.token_count for e in new.values())
        _found(by_text[hit.content_hash], d)
    return list(by_text.values())


def pack(
    entries: Sequence[PackedEntry | PackedItem],
    budget_tokens: int = DEFAULT_BUDGET,
    count_tokens: Callable[[str], int] = default_count_tokens,
    context_strategy: str | None = None,
    pre_dropped: Sequence[Dropped] = (),
) -> PackedContext:
    kept: list[PackedEntry] = []
    dropped: list[Dropped] = list(pre_dropped)
    used = 0
    stopped = False
    for e in entries:
        if isinstance(e, PackedItem):
            e = PackedEntry(e, e.text)
        tokens = item_tokens(e.item.text, e.item.heading_text, count_tokens)
        e.item.token_count = tokens
        if stopped:
            dropped.append(Dropped(e.item.chunk_id, "after_budget_stop", tokens))
        elif used + tokens > budget_tokens:
            stopped = True
            dropped.append(Dropped(e.item.chunk_id, "exceeds_budget", tokens))
        else:
            kept.append(e)
            used += tokens
    return PackedContext(
        entries=kept, used_tokens=used, budget_tokens=budget_tokens, dropped=dropped,
        context_strategy=context_strategy,
    )
