"""Context de-duplication (DESIGN B4 step 7).

INDEXING keeps identical paragraphs in different places as distinct chunks (own spans, own citations). Nothing here
changes the index.

In the CONTEXT SENT TO THE MODEL, a paragraph that a document repeats under the same heading is redundant. The
BEST-RANKED occurrence is kept (input order = current rank order) and the chunk ids of the others are recorded on it.

The same words in ANOTHER document are not redundant. Contracts made from one template share most of their clauses: if a
shared clause were read in the first contract only, the second one would seem to have no such clause, or a statement about
it would cite the wrong contract. The same holds for another heading of one document ("Fee: none." under two plans).
"""

from __future__ import annotations

from dataclasses import dataclass, field
from uuid import UUID

from .types import Candidate, RankedCandidate


@dataclass
class DedupedItem:
    ranked: RankedCandidate
    duplicates: list[UUID] = field(default_factory=list)  # the same statement, further on in the same document

    @property
    def chunk_id(self) -> UUID:
        return self.ranked.chunk_id


def statement(c: Candidate) -> tuple[int, str | None, str]:
    """What a passage says, and who says it: passages with the same statement are read once."""
    return (c.source_id, c.heading_text, c.content_hash)


def dedup(ranked: list[RankedCandidate]) -> list[DedupedItem]:
    kept: dict[tuple, DedupedItem] = {}
    seen_ids: set[UUID] = set()
    for rc in ranked:
        if rc.chunk_id in seen_ids:
            continue
        seen_ids.add(rc.chunk_id)
        first = kept.setdefault(statement(rc.candidate), DedupedItem(ranked=rc))
        if first.ranked is not rc:
            first.duplicates.append(rc.chunk_id)
    return list(kept.values())
