from _t14_factories import cand, cid, span
from scribe_intel.retrieval.dedup import dedup
from scribe_intel.retrieval.fusion import rrf_fuse


def R(*cs):
    return rrf_fuse({"dense": list(cs)})


def test_identical_content_in_two_documents_collapses_keeping_provenance():
    a = cand(1, 1, content="same paragraph", doc="a.pdf", source_id=1)
    b = cand(2, 2, content="same paragraph", doc="b.pdf", source_id=2, spans=[span(7, 5, 20)])
    c = cand(3, 3, content="other")
    out = dedup(R(a, b, c))
    assert [d.chunk_id for d in out] == [cid(1), cid(3)]
    first = out[0]
    assert first.duplicates == [cid(2)]
    assert [(p.doc_name, p.source_id, p.spans) for p in first.also_in] == [("b.pdf", 2, tuple(b.spans))]
    assert first.ranked.candidate.spans == a.spans  # own spans untouched


def test_best_ranked_occurrence_wins():
    a = cand(1, 2, content="x", doc="a.pdf")
    b = cand(2, 1, content="x", doc="b.pdf")
    out = dedup(R(a, b))
    assert out[0].chunk_id == cid(2) and out[0].duplicates == [cid(1)]


def test_passages_of_one_section_stay_separate():
    a, b = cand(1, 1, parent=1), cand(2, 2, parent=1)
    assert [d.chunk_id for d in dedup(R(a, b))] == [cid(1), cid(2)]
