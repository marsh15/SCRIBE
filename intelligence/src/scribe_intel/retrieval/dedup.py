"""Context de-duplication (DESIGN B4 step 7).

INDEXING keeps identical paragraphs in different places as distinct chunks (own spans, own citations). Nothing here
changes the index.

For the CONTEXT SENT TO THE MODEL, the same `content_hash` twice in one result set is redundant tokens. The BEST-RANKED
occurrence is kept (input order = current rank order) and the rest is recorded on it: `duplicates` (chunk ids) and
`also_in` (doc name, source, spans), so every location stays known. The kept item's own spans stay its own (a span
belongs to the text it locates).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from uuid import UUID

from .types import RankedCandidate, SpanRef


@dataclass(frozen=True)
class Provenance:
    chunk_id: UUID
    doc_name: str
    source_id: int
    source_version_id: UUID
    spans: tuple[SpanRef, ...]


@dataclass
class DedupedItem:
    ranked: RankedCandidate
    duplicates: list[UUID] = field(default_factory=list)  # same content_hash, elsewhere
    also_in: list[Provenance] = field(default_factory=list)

    @property
    def chunk_id(self) -> UUID:
        return self.ranked.chunk_id


def provenance(ranked: RankedCandidate) -> Provenance:
    c = ranked.candidate
    return Provenance(c.chunk_id, c.doc_name, c.source_id, c.source_version_id, tuple(c.spans))


def dedup(ranked: list[RankedCandidate]) -> list[DedupedItem]:
    kept: list[DedupedItem] = []
    by_hash: dict[str, DedupedItem] = {}
    seen_ids: set[UUID] = set()
    for rc in ranked:
        if rc.chunk_id in seen_ids:
            continue
        seen_ids.add(rc.chunk_id)
        first = by_hash.get(rc.candidate.content_hash)
        if first is None:
            item = DedupedItem(ranked=rc)
            by_hash[rc.candidate.content_hash] = item
            kept.append(item)
        else:
            first.duplicates.append(rc.chunk_id)
            first.also_in.append(provenance(rc))
    return kept
