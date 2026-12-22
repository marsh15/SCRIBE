import uuid
from unittest.mock import AsyncMock

from scribe_intel import verification as v


async def test_duplicate_labels_are_invalid_and_never_sent_to_verifier(monkeypatch):
    monkeypatch.setattr(v, "_assert_bundles", AsyncMock())
    monkeypatch.setattr(v, "_load_items", AsyncMock(return_value={}))
    item = v.DeclaredItem("E1", None, None)
    bundles = [v.DeclaredBundle(uuid.uuid4(), (item,)), v.DeclaredBundle(uuid.uuid4(), (item,))]
    verifier = type("Verifier", (), {"model": "fake", "verify": AsyncMock()})()
    result = await v.verify_claims(None, "workspace", bundles=bundles, claims=[v.ClaimIn(0, "Claim [E1]")],
                                   message_id=None, verifier=verifier)
    assert result.claims[0].status == v.INVALID_CITATION
    assert result.claims[0].failures == [{"label": "E1", "code": "duplicate_label"}]
    verifier.verify.assert_not_awaited()

async def test_verifier_sees_quote_from_declared_bundle_only(monkeypatch):
    from types import SimpleNamespace

    first, second = uuid.uuid4(), uuid.uuid4()
    monkeypatch.setattr(v, "_assert_bundles", AsyncMock())
    monkeypatch.setattr(v, "_load_items", AsyncMock(return_value={
        (first, "E1"): SimpleNamespace(quote="declared quote"),
        (second, "E1"): SimpleNamespace(quote="wrong quote"),
    }))
    monkeypatch.setattr(v, "check_item", lambda *_: None)
    verifier = type("Verifier", (), {"model": "fake", "verify": AsyncMock(return_value=[])})()
    bundles = [v.DeclaredBundle(first, (v.DeclaredItem("E1", None, None),)), v.DeclaredBundle(second, ())]
    await v.verify_claims(None, "workspace", bundles=bundles, claims=[v.ClaimIn(0, "Claim [E1]")],
                          message_id=None, verifier=verifier)
    prompt = verifier.verify.await_args.args[1]
    assert "declared quote" in prompt
    assert "wrong quote" not in prompt
