"""Loading the passages of whole sections (DESIGN B4 step 8, T14).

A parent row (`chunks.parent_id IS NULL`) stands for one section of a document. It has no embedding and is never a
retrieval hit. When a search finds one passage of a section, the model is given the other passages of that section as
well, so that it reads the passage in its context. Those neighbours are loaded here, each with its own source spans,
because each one is cited on its own (packing.expand_sections).
"""

from __future__ import annotations

import uuid
from typing import Sequence

import psycopg

from .queries import CANDIDATE_COLUMNS, SCOPE_JOINS, row_to_candidate, scope_params, scope_where
from .search import hydrate_spans
from .types import Candidate


async def load_sections(
    conn: psycopg.AsyncConnection, workspace_id: str, index_profile_id: uuid.UUID | str,
    parent_ids: Sequence[uuid.UUID],
) -> dict[uuid.UUID, list[Candidate]]:
    """The passages of each section, in document order, with the same scoping as the child retrievers.

    Workspace on every table, generation ACTIVE for the index profile, the `active_indexes` pointer and a non-deleted
    file are all in the JOIN/WHERE of the one statement that reads text (INV-1/2/3/14), so an id from another
    workspace, a superseded/building generation, a deleted file, or an id that is no section returns nothing.

    `conn` MUST already be inside `snapshot_tx` (the same REPEATABLE READ transaction that served the dense/lexical
    lists), so a re-ingest that activates a new generation mid-request cannot pair old passages with new neighbours.
    Empty `parent_ids` returns {} without a query.
    """
    ids = list(dict.fromkeys(parent_ids))
    if not ids:
        return {}
    params = scope_params(workspace_id, index_profile_id, None)
    params["ids"] = ids
    cur = await conn.execute(
        f"""select {CANDIDATE_COLUMNS}
            from chunks c {SCOPE_JOINS}
            where {scope_where(None)} and c.parent_id = any(%(ids)s)
            order by c.parent_id, c.chunk_index""",
        params)
    sections: dict[uuid.UUID, list[Candidate]] = {}
    for row in await cur.fetchall():
        passages = sections.setdefault(row[1], [])
        passages.append(row_to_candidate(row, "section", len(passages) + 1, 0.0))
    await hydrate_spans(conn, workspace_id, *sections.values())
    return sections
