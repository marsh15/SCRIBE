"""Small deterministic stand-ins for the hosted models. They make the product usable offline; they do not measure it.

Everything here works on shared words. The embedding is a hashed bag of words, the reranker scores word coverage, the
"chat model" copies the best matching sentences out of the evidence it was given, and the "verifier" checks that a
claim's words and numbers occur in its quote. They read the same prompts and answer in the same wire format as the real
providers, so the product code around them runs unchanged. Never publish a quality number produced with them.
"""
from __future__ import annotations

import hashlib
import json
import math
import re
from collections import Counter
from typing import Any, Iterator

STOP_WORDS = frozenset("""a about all an and any are as at be been but by can could did do does doing for from had has have
how i if in into is it its many me more most much my no not of on or our out please say should show so some such tell
than that the their them then there these they this those to under up us was we were what when where which who whom why
will with would you your document documents file files source sources according""".split())
_PREFIX = re.compile(r"\A(?:title: .*? \| text: |task: [^|]* \| query: )", re.S)
# Unrelated texts still get a small positive similarity from a real embedding model; the legacy search cuts off at 0.3.
_SHARED_COMPONENT = 0.25


def words(text: str) -> list[str]:
    """Content words, lower-cased, with a plural "s" removed."""
    found = re.findall(r"[^\W_]+", text.lower())
    return [w[:-1] if len(w) > 3 and w.endswith("s") and not w.endswith("ss") else w for w in found if w not in STOP_WORDS]


def coverage(needles: list[str], text: str) -> float:
    wanted = set(needles)
    return len(wanted & set(words(text))) / len(wanted) if wanted else 0.0


def embed(text: str, dimensions: int) -> list[float]:
    vector = [0.0] * dimensions
    for word, count in Counter(words(_PREFIX.sub("", text))).items():
        digest = int.from_bytes(hashlib.sha256(word.encode()).digest()[:8], "big")
        vector[1 + digest % (dimensions - 1)] += (1 + math.log(count)) * (1 if digest >> 63 else -1)
    norm = math.sqrt(sum(v * v for v in vector)) or 1.0
    scale = math.sqrt(1 - _SHARED_COMPONENT) / norm
    return [math.sqrt(_SHARED_COMPONENT), *(v * scale for v in vector[1:])]


def rerank(query: str, documents: list[str]) -> list[dict[str, Any]]:
    """Most of the question's words must occur in a passage before it clears the product's 0.654 answerability gate."""
    needles = words(query)
    scored = [{"index": i, "relevance_score": round(0.3 + 0.65 * coverage(needles, d), 4)} for i, d in enumerate(documents)]
    return sorted(scored, key=lambda s: (-s["relevance_score"], s["index"]))


# -------------------------------------------------------------------- chat

_EVIDENCE = re.compile(r"^\[(E\d+)\] <<<\n(.*?)\n>>>$", re.S | re.M)
_QUOTED_REPLY = re.compile(r'(?:Reply only with|Tell the user plainly): "(.*?)"\s*\Z', re.S)


def _sentences(text: str) -> list[str]:
    pieces = re.split(r"(?<=[.!?])\s+|\n+", text)
    cleaned = (re.sub(r"\s+", " ", re.sub(r"[#*`|>]+", " ", piece)).strip(" -•") for piece in pieces)
    return [piece for piece in cleaned if len(words(piece)) >= 2]


def compose_answer(question: str, context: str) -> str:
    """An extractive answer in the format the system prompt asks for: the best evidence sentences, each with its label."""
    if refusal := _QUOTED_REPLY.search(context):
        return refusal.group(1)
    needles = words(question)
    evidence = _EVIDENCE.findall(context)
    if not evidence:  # the legacy engine sends links instead of labelled evidence
        links = list(dict.fromkeys(re.findall(r"\[[^\]]+\]\(/files/[^)]+\)", context)))
        found = max(_sentences(re.sub(r"\[[^\]]+\]\([^)]*\)", "", context)), key=lambda s: coverage(needles, s), default="")
        if not links or not found:
            return "## Answer\nI couldn't find sufficient information about this in your documents."
        return "\n".join(["## Answer", found, "", "## Key Points", f"- {found}", "", "## Sources", *(f"- {x}" for x in links[:3])])
    ranked = sorted(((coverage(needles, s), label, s) for label, text in evidence for s in _sentences(text)),
                    key=lambda item: -item[0])
    best = [item for item in ranked if item[0] > 0 and item[0] >= ranked[0][0] * 0.6]
    points = list({sentence: f"{sentence.rstrip('.')} [{label}]." for _, label, sentence in best}.values())[:3]
    if not points:
        return "## Answer\nYour documents do not contain enough information to answer this."
    return "\n".join(["## Answer", points[0], "", "## Key Points", *(f"- {point}" for point in points)])


def _parts(content: dict[str, Any]) -> list[dict[str, Any]]:
    return content.get("parts") or []


def _tool_context(contents: list[dict[str, Any]]) -> str | None:
    """The text of the search results the app appended after the user's last question, if it has already searched."""
    found: list[str] = []
    for content in reversed(contents):
        responses = [part["functionResponse"]["response"]["content"] for part in _parts(content) if "functionResponse" in part]
        found += responses
        if not responses and content.get("role") == "user":
            break
    texts = []
    for value in reversed(found):
        try:
            value = json.loads(value) if isinstance(value, str) else value
        except json.JSONDecodeError:
            pass
        texts.append(value["context"] if isinstance(value, dict) and "context" in value else str(value))
    return "\n\n".join(texts) if texts else None


def _question(contents: list[dict[str, Any]]) -> str:
    for content in reversed(contents):
        text = "".join(part.get("text", "") for part in _parts(content))
        if content.get("role") == "user" and text:
            return text
    return ""


def chat_reply(body: dict[str, Any], scripted: str | None) -> tuple[list[dict[str, Any]], bool]:
    """(response parts, whether a scripted answer was used). The first model call searches, the second one answers."""
    contents = body.get("contents") or []
    context, question = _tool_context(contents), _question(contents)
    tools = [f["name"] for tool in body.get("tools") or [] for f in tool.get("functionDeclarations", [])]
    if context is None and "searchKnowledgeBase" in tools:
        return [{"functionCall": {"name": "searchKnowledgeBase", "args": {"query": question[:1000]}}}], False
    answer = scripted if scripted is not None else compose_answer(question, context or "")
    return [{"text": piece} for piece in re.findall(r"\S+\s*|\s+", answer)], scripted is not None


def usage(body: dict[str, Any], parts: list[dict[str, Any]]) -> dict[str, int]:
    prompt, output = len(json.dumps(body)) // 4, max(1, len(json.dumps(parts)) // 4)
    return {"promptTokenCount": prompt, "candidatesTokenCount": output, "totalTokenCount": prompt + output}


def stream_events(body: dict[str, Any], parts: list[dict[str, Any]]) -> Iterator[str]:
    for index, part in enumerate(parts):
        candidate: dict[str, Any] = {"content": {"role": "model", "parts": [part]}, "index": 0}
        event: dict[str, Any] = {"candidates": [candidate], "modelVersion": "local-stand-in"}
        if index == len(parts) - 1:
            candidate["finishReason"] = "STOP"
            event["usageMetadata"] = usage(body, parts)
        yield f"data: {json.dumps(event)}\n\n"


# -------------------------------------------------------------------- claim verifier

_CLAIM = re.compile(r"^CLAIM (\d+) \(evidence: ([^)]*)\): (.*)$", re.M)
_QUOTE = re.compile(r"<<<BEGIN_EVIDENCE_DATA (E\d+)>>>\n(.*?)\n<<<END_EVIDENCE_DATA \1>>>", re.S)


def judge(claim: str, quote: str) -> str:
    numbers, stated = set(re.findall(r"\d+(?:[.,]\d+)*", claim)), set(re.findall(r"\d+(?:[.,]\d+)*", quote))
    share = coverage(words(claim), quote)
    if share >= 0.6 and numbers and not numbers & stated:
        return "CONTRADICTED"
    if share >= 0.85 and numbers <= stated:
        return "SUPPORTED"
    return "PARTIAL" if share >= 0.5 else "UNSUPPORTED"


def verify(prompt: str) -> dict[str, Any]:
    quotes = dict(_QUOTE.findall(prompt))
    return {"verdicts": [
        {"index": int(index), "verdict": judge(claim, "\n".join(quotes.get(label.strip(), "") for label in labels.split(",")))}
        for index, labels, claim in _CLAIM.findall(prompt)]}
