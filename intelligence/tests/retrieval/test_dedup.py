from _t14_factories import cand, cid, span
from scribe_intel.retrieval.dedup import dedup
from scribe_intel.retrieval.fusion import rrf_fuse


def R(*cs):
    return rrf_fuse({"dense": list(cs)})


def test_a_paragraph_that_a_document_repeats_is_kept_once_at_its_best_rank():
    a = cand(1, 2, content="see the notes", spans=[span(1)])
    b = cand(2, 1, content="see the notes", spans=[span(7, 5, 20)])
    c = cand(3, 3, content="other")
    out = dedup(R(a, b, c))
    assert [d.chunk_id for d in out] == [cid(2), cid(3)]
    assert out[0].duplicates == [cid(1)] and out[0].ranked.candidate.spans == b.spans


def test_the_same_words_in_another_document_or_under_another_heading_are_another_statement():
    lease_a = cand(1, 1, content="Six months to the end of a quarter.", doc="Mill Road.pdf", source_id=1)
    lease_b = cand(2, 2, content="Six months to the end of a quarter.", doc="Harbour Way.pdf", source_id=2)
    silver = cand(3, 3, content="Fee: none.", heading="Plans > Silver")
    gold = cand(4, 4, content="Fee: none.", heading="Plans > Gold")
    assert [d.chunk_id for d in dedup(R(lease_a, lease_b, silver, gold))] == [cid(1), cid(2), cid(3), cid(4)]


def test_passages_of_one_section_stay_separate():
    a, b = cand(1, 1, parent=1), cand(2, 2, parent=1)
    assert [d.chunk_id for d in dedup(R(a, b))] == [cid(1), cid(2)]
