"""T14: loading a section is scoped exactly like the child retrievers and snapshot-consistent."""
from __future__ import annotations

import uuid

import pytest
from _t13 import conn_for, ingest, reingest, seed_sync, structural_profile_id  # noqa: F401  (sets sys.path)
from _db import new_workspace
from conftest import DATABASE_URL_TEST, needs_db
from scribe_ingest.embedding import FakeEmbedder
from scribe_intel.retrieval.search import hydrate_spans, snapshot_on
from scribe_intel.retrieval.sections import load_sections
from scribe_intel.retrieval.types import Candidate

pytestmark = needs_db
EMB = FakeEmbedder()
V1 = b"# Alpha\n\nThe OLDTOKEN belongs to the first version of this note.\n"
V2 = b"# Beta\n\nThe NEWTOKEN belongs to the second version of this note.\n"


@pytest.fixture(scope="module")
def seeded():
    return seed_sync(DATABASE_URL_TEST)


@pytest.fixture()
async def conn():
    c = await conn_for(DATABASE_URL_TEST)
    yield c
    await c.close()


async def sections_of(conn, gen) -> dict[uuid.UUID, list[tuple[uuid.UUID, str]]]:
    """parent id -> [(passage id, text)] in document order, read without any scoping."""
    cur = await conn.execute("select parent_id, id, content from chunks where generation_id=%s and parent_id is not null "
                             "order by chunk_index", (gen,))
    out: dict[uuid.UUID, list[tuple[uuid.UUID, str]]] = {}
    for parent, cid, content in await cur.fetchall():
        out.setdefault(parent, []).append((cid, content))
    return out


async def parent_ids_of_children(conn, child_ids) -> list[uuid.UUID]:
    cur = await conn.execute("select distinct parent_id from chunks where id = any(%s) and parent_id is not null",
                             (list(child_ids),))
    return [r[0] for r in await cur.fetchall()]


def plain(sections: dict[uuid.UUID, list[Candidate]]) -> dict[uuid.UUID, list[tuple[uuid.UUID, str]]]:
    return {pid: [(c.chunk_id, c.content) for c in passages] for pid, passages in sections.items()}


async def load(conn, wid, prof, ids):
    await snapshot_on(conn, wid)
    try:
        return await load_sections(conn, wid, prof, ids)
    finally:
        await conn.execute("rollback")


MANY = ("# Leave\n\nWho may take leave.\n\n## Booking\n\nHow to book leave.\n\n## Refusal\n\nWhen leave is refused.\n\n"
        "# Travel\n\nHow to book a train.\n").encode()


async def test_active_sections_load_in_document_order_with_their_place_in_the_document(conn):
    wid = await new_workspace(conn)
    f = await ingest(conn, wid, "handbook.md", MANY, EMB)
    prof = await structural_profile_id(conn)
    expected = await sections_of(conn, f["gen"])
    assert sorted(len(v) for v in expected.values()) == [1, 3]
    ids = list(expected)
    got = await load(conn, wid, prof, ids + ids)  # duplicates in the request are harmless
    assert plain(got) == expected
    for parent, passages in got.items():
        assert [c.rank for c in passages] == list(range(1, len(passages) + 1))
        for c in passages:
            assert (c.parent_id, c.method, c.source_id, c.doc_name) == (parent, "section", f["id"], "handbook.md")
            assert c.heading_text and c.content_hash and c.spans
            same = Candidate(**{**c.__dict__, "spans": []})
            await hydrate_spans(conn, wid, [same])
            assert same.spans == c.spans  # exactly the places a search hit on this passage would carry


async def test_empty_ids_returns_empty_without_a_query(seeded):
    class Boom:
        async def execute(self, *a, **k):
            raise AssertionError("no query expected")

    assert await load_sections(Boom(), seeded["wa"], uuid.uuid4(), []) == {}


async def test_foreign_superseded_deleted_and_child_ids_return_nothing(conn, seeded):
    prof = await structural_profile_id(conn)
    wa, wb = seeded["wa"], seeded["wb"]
    a_sections = await sections_of(conn, seeded["a"]["api-errors.md"]["gen"])
    b_sections = await sections_of(conn, seeded["b"]["api-errors.md"]["gen"])
    superseded = await parent_ids_of_children(conn, seeded["superseded_chunks"])
    deleted = await parent_ids_of_children(conn, seeded["deleted_chunks"])
    building = await parent_ids_of_children(conn, seeded["building_chunks"])
    assert a_sections and b_sections and superseded and deleted and building
    # sanity: the passages exist, they are just out of scope
    for out_of_scope in (superseded, deleted, building):
        cur = await conn.execute("select count(*) from chunks where parent_id = any(%s)", (out_of_scope,))
        assert (await cur.fetchone())[0] >= len(out_of_scope)

    assert plain(await load(conn, wa, prof, list(a_sections))) == a_sections
    assert await load(conn, wa, prof, list(b_sections)) == {}  # another workspace's sections
    assert await load(conn, wb, prof, list(a_sections)) == {}
    assert await load(conn, wa, prof, superseded) == {}  # superseded generation
    assert await load(conn, wa, prof, deleted) == {}  # soft-deleted file
    assert await load(conn, wa, prof, building) == {}  # generation never activated
    children = [c for n in ("api-errors.md", "hr.md") for c in await _children(conn, seeded["a"][n]["gen"])]
    assert children and await load(conn, wa, prof, children) == {}  # a passage is not a section
    assert await load(conn, wa, prof, [uuid.uuid4()]) == {}
    # mixed request: only the in-scope sections come back
    mixed = await load(conn, wa, prof, list(a_sections) + list(b_sections) + superseded + deleted)
    assert plain(mixed) == a_sections


async def _children(conn, gen):
    cur = await conn.execute("select id from chunks where generation_id=%s and parent_id is not null", (gen,))
    return [r[0] for r in await cur.fetchall()]


async def test_sections_come_from_the_open_snapshot(conn):
    wid = await new_workspace(conn)
    f = await ingest(conn, wid, "note.md", V1, EMB)
    prof = await structural_profile_id(conn)
    old = await sections_of(conn, f["gen"])
    assert old and any("OLDTOKEN" in text for passages in old.values() for _, text in passages)
    other = await conn_for(DATABASE_URL_TEST)
    snap_conn = await conn_for(DATABASE_URL_TEST)
    try:
        await snapshot_on(snap_conn, wid)  # snapshot fixed here
        res = await reingest(other, wid, f["id"], "note.md", V2, EMB)  # activates generation 2 mid-snapshot
        new = await sections_of(conn, res.generation_id)
        assert new and res.generation_id != f["gen"]
        assert plain(await load_sections(snap_conn, wid, prof, list(old) + list(new))) == old  # old snapshot: old text only
        await snap_conn.execute("rollback")
        await snapshot_on(snap_conn, wid)  # a fresh snapshot sees the new generation only
        assert plain(await load_sections(snap_conn, wid, prof, list(old) + list(new))) == new
    finally:
        await snap_conn.execute("rollback")
        await snap_conn.close()
        await other.close()
