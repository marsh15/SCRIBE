import httpx
import pytest

from scribe_ingest.embedding import GeminiEmbedder


@pytest.mark.parametrize("status", [400, 429, 500])
def test_provider_error_body_is_never_exposed(status):
    response = httpx.Response(status, json={"error": {"message": "private document contents"}})
    error = GeminiEmbedder._classify(response)
    assert "private document contents" not in error.message
