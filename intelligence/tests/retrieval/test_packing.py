from hypothesis import given, settings, strategies as st

from _t14_factories import SV, cand, cid, pid, span
from scribe_intel.retrieval.dedup import DedupedItem, dedup
from scribe_intel.retrieval.fusion import rrf_fuse
from scribe_intel.retrieval.packing import expand_sections, pack, to_entries
from scribe_intel.retrieval.types import PackedItem

wc = lambda t: len(t.split())  # noqa: E731


def D(*cs):
    return dedup(rrf_fuse({"dense": list(cs)}))


def sections(*cs):
    """A loader that knows these passages; those with the same parent are one section, in the order given."""
    async def load(ids):
        return {i: [c for c in cs if c.parent_id == i] for i in ids}
    return load


def ids(entries):
    return [e.item.chunk_id for e in entries]


def test_greedy_stops_at_first_overflow_no_skip_and_fill():
    cs = [cand(1, 1, content="a " * 40), cand(2, 2, content="b " * 80), cand(3, 3, content="c " * 5)]
    ctx = pack(to_entries(D(*cs), wc), budget_tokens=100, count_tokens=wc)
    assert ids(ctx.entries) == [cid(1)]
    assert ctx.used_tokens == 40 and ctx.budget_tokens == 100
    assert [(d.chunk_id, d.reason) for d in ctx.dropped] == [(cid(2), "exceeds_budget"), (cid(3), "after_budget_stop")]


def test_first_item_larger_than_budget_gives_empty_context():
    ctx = pack(to_entries(D(cand(1, 1, content="a " * 50)), wc), 10, wc)
    assert ctx.entries == [] and ctx.used_tokens == 0 and len(ctx.dropped) == 1


def test_heading_counts_and_table_header_passes_through():
    table = "| h1 | h2 |\n|---|---|\n| 1 | 2 |"
    c = cand(1, 1, content=table, heading="Results")
    ctx = pack(to_entries(D(c), wc), 100, wc)
    it = ctx.entries[0].item
    assert it.text == table and it.token_count == wc(table) + 1


@given(st.lists(st.integers(1, 50), max_size=15), st.integers(0, 200))
@settings(max_examples=200)
def test_never_exceeds_budget_and_monotone(sizes, budget):
    cs = [cand(i, i + 1, content=f"w{i} " * s) for i, s in enumerate(sizes)]
    entries = to_entries(D(*cs), wc)
    small = pack(entries, budget, wc)
    big = pack(to_entries(D(*cs), wc), budget + 25, wc)
    assert small.used_tokens <= budget and big.used_tokens <= budget + 25
    assert ids(big.entries)[: len(small.entries)] == ids(small.entries)  # prefix: more budget never loses items
    assert len(small.entries) + len(small.dropped) == len(sizes)


async def test_a_section_is_read_as_its_passages_in_document_order_each_with_its_own_text_and_place():
    before = cand(1, 0, "section", parent=1, content="who may take leave", heading="Leave", spans=[span(1, 0, 5)])
    found = cand(2, 1, parent=1, content="how to book leave", heading="Leave > Booking", spans=[span(2, 0, 5)])
    after = cand(3, 0, "section", parent=1, content="when leave is refused", heading="Leave", spans=[span(3, 0, 5)])
    entries = await expand_sections(D(found), sections(before, found, after), budget_tokens=100, count_tokens=wc)
    assert ids(entries) == [cid(1), cid(2), cid(3)]
    for entry, passage in zip(entries, (before, found, after)):
        assert entry.item.text == entry.passage == passage.content
        assert entry.item.heading_text == passage.heading_text and entry.item.spans == passage.spans
        assert entry.item.token_count == wc(passage.content) + wc(passage.heading_text)
    assert [e.item.expanded_from_parent for e in entries] == [True, False, True]  # only the middle one was searched for


async def test_every_passage_the_search_found_keeps_its_own_score():
    a, b, c = (cand(n, n, parent=1, content=f"passage {n}") for n in (1, 2, 3))
    items = D(b, a)
    for item, score in zip(items, (0.9, 0.4)):
        item.ranked.rerank_score = score
    entries = await expand_sections(items, sections(a, b, c), budget_tokens=100, count_tokens=wc)
    scores = {i.chunk_id: i.ranked.rerank_score for i in items}
    assert [(e.item.chunk_id, e.item.rerank_score) for e in entries] == [
        (cid(1), scores[cid(1)]), (cid(2), scores[cid(2)]), (cid(3), None)]
    assert [e.item.expanded_from_parent for e in entries] == [False, False, True]


async def test_a_clause_that_two_documents_share_is_read_in_both():
    """Two contracts from one template. Read in one of them only, the other seems to have no such clause."""
    def lease(source, name, rent):
        return [cand(source * 10 + n, n, parent=source, content=text, doc=name, source_id=source, spans=[span(source * 10 + n)])
                for n, text in enumerate((rent, "six months of notice", "no subletting"), 1)]

    mill, harbour = lease(1, "Mill Road.pdf", "rent 2,400"), lease(2, "Harbour Way.pdf", "rent 3,100")
    # The search found the rent in one lease and the notice in the other.
    entries = await expand_sections(D(mill[0], harbour[1]), sections(*mill, *harbour), budget_tokens=100, count_tokens=wc)
    assert ids(entries) == [c.chunk_id for c in (*mill, *harbour)]
    assert [(e.item.doc_name, e.item.spans) for e in entries] == [(c.doc_name, c.spans) for c in (*mill, *harbour)]
    assert all(e.duplicates == [] for e in entries)


async def test_a_repeated_paragraph_inside_one_section_is_read_once():
    a, b, again = (cand(1, 0, "section", parent=1, content="see the notes"), cand(2, 0, "section", parent=1, content="body"),
                   cand(3, 1, parent=1, content="see the notes"))
    entries = await expand_sections(D(again), sections(a, b, again), budget_tokens=100, count_tokens=wc)
    assert [e.item.text for e in entries] == ["see the notes", "body"]
    assert entries[0].duplicates == [cid(3)]


async def test_a_section_that_is_too_large_or_gone_leaves_the_found_passages_at_their_own_rank():
    a, other, b = (cand(1, 1, parent=1, content="child one"), cand(2, 2, parent=2, content="elsewhere"),
                   cand(3, 3, parent=1, content="child two"))
    huge = cand(4, 0, "section", parent=1, content="p " * 60)  # the section would be 64 > 100 * 0.5
    for loader in (sections(a, huge, b), sections()):
        entries = await expand_sections(D(a, other, b), loader, budget_tokens=100, count_tokens=wc)
        assert ids(entries) == [cid(1), cid(2), cid(3)]
        assert not any(e.item.expanded_from_parent for e in entries)


async def test_a_loaded_section_without_the_found_passage_never_hides_it():
    found, neighbour = cand(1, 1, parent=1, content="found"), cand(2, 0, "section", parent=1, content="neighbour")
    entries = await expand_sections(D(found), sections(neighbour), budget_tokens=100, count_tokens=wc)
    assert ids(entries) == [cid(1)]


async def test_expansion_respects_running_budget():
    found = [cand(i, i, parent=i, content=f"c{i}") for i in (1, 2, 3)]
    neighbours = [cand(i + 10, 0, "section", parent=i, content=f"n{i} " * 39) for i in (1, 2, 3)]
    entries = await expand_sections(D(*found), sections(*found, *neighbours), budget_tokens=100, count_tokens=wc)
    assert ids(entries) == [cid(1), cid(11), cid(2), cid(12), cid(3)]  # the third section no longer fits
    assert pack(entries, 100, wc).used_tokens <= 100


async def test_repetitions_found_by_the_search_are_carried_without_sections():
    a, b = cand(1, 1, content="same"), cand(2, 2, content="same")
    [e] = await expand_sections(D(a, b), sections(), count_tokens=wc)
    assert e.item.chunk_id == cid(1) and e.duplicates == [cid(2)]


@given(st.data())
@settings(max_examples=300, deadline=None)
def test_expansion_loses_nothing_that_was_found_and_repeats_nothing(data):
    """Random sections with repeated texts, random hits, random budgets."""
    import asyncio

    words = st.integers(0, 9)
    section = st.tuples(st.integers(1, 2), st.lists(st.tuples(words, st.integers(1, 30)), min_size=1, max_size=5))
    layout = data.draw(st.lists(section, min_size=1, max_size=5))
    passages, n = [], 0
    for parent, (document, texts) in enumerate(layout, 1):
        for word, size in texts:
            n += 1
            passages.append(cand(n, n, parent=parent, source_id=document, content=" ".join([f"w{word}"] * size), spans=[span(n)]))
    hits = data.draw(st.lists(st.sampled_from(passages), min_size=1, max_size=8, unique_by=lambda c: c.chunk_id))
    budget = data.draw(st.integers(1, 200))
    found = D(*(cand_with_rank(c, rank) for rank, c in enumerate(hits, 1)))
    entries = asyncio.run(expand_sections(found, sections(*passages), budget_tokens=budget, count_tokens=wc))

    statements = [(e.item.source_id, e.item.text) for e in entries]
    assert len(statements) == len(set(statements))  # nothing a document says is under two labels
    assert {(c.source_id, c.content) for c in hits} <= set(statements)  # everything the search found is there
    known = {c.chunk_id: c for c in passages}
    for e in entries:  # each label holds exactly the passage it names
        assert e.item.text == e.passage == known[e.item.chunk_id].content and e.item.spans == known[e.item.chunk_id].spans
    everywhere = set(ids(entries)) | {d for e in entries for d in e.duplicates}
    assert {c.chunk_id for c in hits} <= everywhere
    added = [e.item.token_count for e in entries if e.item.expanded_from_parent]
    assert not added or sum(e.item.token_count for e in entries[: last_added(entries) + 1]) <= budget


def cand_with_rank(c, rank):
    from dataclasses import replace
    return replace(c, rank=rank)


def last_added(entries):
    return max(i for i, e in enumerate(entries) if e.item.expanded_from_parent)


def test_pack_accepts_bare_packed_items():
    it = PackedItem(cid(1), None, "x y", None, "d", 1, SV, [], 0, None)
    ctx = pack([it], 5, wc)
    assert ctx.used_tokens == 2 and ctx.entries[0].passage == "x y"


def test_items_without_dedup_are_packed_as_found():
    [r] = rrf_fuse({"dense": [cand(1, 1, parent=1, content="x")]})
    [e] = to_entries([DedupedItem(ranked=r)], wc)
    assert e.passage == e.item.text == "x" and e.duplicates == [] and pid(1) == e.item.parent_id
