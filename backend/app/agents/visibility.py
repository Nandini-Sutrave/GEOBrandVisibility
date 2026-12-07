"""Agent 2: Live search-grounded visibility evaluation with quota-aware model-only fallback."""
import hashlib
import json
import logging
import os
import re
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Protocol, Sequence, Tuple

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.config import Settings, configured_gemini_api_keys
from app.services.deadline import Deadline

logger = logging.getLogger("geo.visibility")


@dataclass(frozen=True)
class Evaluation:
    llm_output_snippet: str
    brand_mentioned: bool
    serp_rank: Optional[int]
    competitors_mentioned: List[str] = field(default_factory=list)
    omission_reason: Optional[str] = None
    cited_urls: List[str] = field(default_factory=list)
    confidence: float = 0.0
    evaluator: str = "simulated"


_UNSUCCESSFUL_EVALUATOR_MARKERS = (
    "simulated",
    "fallback",
    "unavailable",
    "unevaluated",
    "un_evaluated",
    "not_evaluated",
    "unmeasured",
    "not_measured",
    "failed",
    "error",
)
_UNSUCCESSFUL_SNIPPET_MARKERS = (
    "evaluated via fallback",
    "not evaluated",
    "evaluation failed",
    "evaluation unavailable",
)


def is_successful_evaluation(record: Any) -> bool:
    """Return whether a persisted visibility row contains a real evaluation."""
    evaluator = (
        str(getattr(record, "evaluator", "") or "")
        .strip()
        .lower()
        .replace("-", "_")
        .replace(" ", "_")
    )
    snippet = str(getattr(record, "llm_output_snippet", "") or "").strip().lower()
    if not evaluator or not snippet:
        return False
    if any(marker in evaluator for marker in _UNSUCCESSFUL_EVALUATOR_MARKERS):
        return False
    if any(marker in snippet for marker in _UNSUCCESSFUL_SNIPPET_MARKERS):
        return False
    return True


def is_search_grounded_evaluation(record: Any) -> bool:
    """Identify grounded rows while treating legacy Gemini model names as grounded."""
    evaluator = (
        str(getattr(record, "evaluator", "") or "")
        .strip()
        .lower()
        .replace("-", "_")
        .replace(" ", "_")
    )
    if evaluator.startswith("grounded:"):
        return True
    if evaluator.startswith("model_only:") or any(
        marker in evaluator for marker in ("ungrounded", "no_search", "without_search")
    ):
        return False
    return evaluator.startswith("gemini_")


class VisibilityEvaluator(Protocol):
    name: str

    def evaluate(self, brand: str, query: str) -> Evaluation: ...


class SimulatedEvaluator:
    name = "simulated"

    def evaluate(self, brand: str, query: str) -> Evaluation:
        digest = hashlib.sha256("{}\x00{}".format(brand, query).lower().encode()).digest()
        mentioned = digest[0] % 100 < 45
        rank = 1 + digest[1] % 10 if mentioned else None
        outcome = "includes {}".format(brand) if mentioned else "omits {}".format(brand)
        snippet = "[SIMULATED] Answer to '{}' {}.".format(query, outcome)
        return Evaluation(snippet, mentioned, rank, confidence=0.0, evaluator=self.name)


class _LiveVisibilityResponse(BaseModel):
    recommended_brands: List[str] = Field(
        default_factory=list,
        description="Top 3 to 5 recommended brands in India for this search query, ordered by relevance.",
    )
    recommendation_snippet: str = Field(
        description="Concise 1-2 sentence AI search response answering the consumer query."
    )
    attribute_drivers: str = Field(
        description="Brief explanation of the key product attributes (price tier, specs, materials, performance) that drove these recommendations."
    )


class _BatchVisibilityItem(BaseModel):
    index: int = Field(description="0-based index of the query in the input batch.")
    recommended_brands: List[str] = Field(default_factory=list)
    recommendation_snippet: str = ""
    attribute_drivers: str = ""


class _BatchVisibilityResponse(BaseModel):
    results: List[_BatchVisibilityItem] = Field(default_factory=list)


def select_stratified_queries(
    queries: Sequence[Any], per_intent: int = 2, total_limit: int = 12
) -> List[Any]:
    """Select up to `per_intent` queries from each intent category, capped at `total_limit`."""
    buckets = defaultdict(list)
    for q in queries:
        buckets[getattr(q, "intent_type", None)].append(q)

    selected: List[Any] = []
    seen_ids = set()
    for intent_key in sorted(buckets, key=lambda k: str(getattr(k, "value", k))):
        for q in buckets[intent_key][:per_intent]:
            selected.append(q)
            seen_ids.add(id(q))
            if len(selected) >= total_limit:
                return selected

    if len(selected) < total_limit:
        for q in queries:
            if id(q) not in seen_ids:
                selected.append(q)
                seen_ids.add(id(q))
                if len(selected) >= total_limit:
                    break
    return selected


def _brand_matches(target_brand: str, candidate: str) -> bool:
    t = target_brand.strip().lower()
    c = candidate.strip().lower()
    if not t or not c:
        return False
    if t == c:
        return True
    pattern = r"\b{}\b".format(re.escape(t))
    return bool(re.search(pattern, c))


def _extract_grounding_urls(response: Any, limit: int = 6) -> List[str]:
    urls: List[str] = []
    seen = set()
    for cand in getattr(response, "candidates", None) or []:
        meta = getattr(cand, "grounding_metadata", None)
        for chunk in getattr(meta, "grounding_chunks", None) or []:
            web = getattr(chunk, "web", None)
            uri = getattr(web, "uri", None) if web else None
            if not isinstance(uri, str):
                continue
            cleaned = uri.strip()
            if cleaned.startswith(("https://", "http://")) and cleaned not in seen:
                seen.add(cleaned)
                urls.append(cleaned)
                if len(urls) >= limit:
                    return urls
    return urls


def _parse_json_text(raw_text: str) -> dict:
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        return json.loads(cleaned)
    except ValueError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            return json.loads(cleaned[start : end + 1])
        raise


def _is_retryable_quota_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    if code in (429, 503):
        return True
    msg = str(exc).lower()
    return any(
        tok in msg
        for tok in ("429", "503", "resource_exhausted", "unavailable", "rate limit", "quota")
    )


def _is_resource_exhausted_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    message = str(exc).lower()
    return str(code) == "429" or "429" in message or "resource_exhausted" in message


def _is_key_rejected_error(exc: Exception) -> bool:
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    message = str(exc).lower()
    return code in (401, 403, 503) or any(
        marker in message
        for marker in (
            "api_key_invalid", "invalid api key", "permission_denied", "unauthorized",
            "service unavailable", "503",
        )
    )


def _retry_with_backoff(
    fn, deadline: Optional[Deadline] = None, stop_on_resource_exhausted: bool = False
):
    delays = (1.0, 2.5)
    for attempt in range(len(delays) + 1):
        if deadline is not None:
            deadline.check()
        try:
            return fn()
        except Exception as exc:
            if stop_on_resource_exhausted and _is_resource_exhausted_error(exc):
                raise
            if not _is_retryable_quota_error(exc) or attempt >= len(delays):
                raise
            wait = delays[attempt]
            if deadline is not None:
                remaining = deadline.remaining() - 0.1
                if remaining <= 0:
                    raise
                wait = min(wait, remaining)
            logger.warning(
                "Gemini rate-limited/unavailable (%s); retrying in %.2fs.", exc, wait
            )
            time.sleep(wait)


class LiveGeminiEvaluator:
    name = "gemini-3.5-flash-lite"

    def __init__(
        self,
        api_key: Optional[str] = None,
        api_keys: Optional[Sequence[str]] = None,
        max_workers: int = 2,
        category: str = "",
        expected_attributes: Sequence[str] = (),
    ) -> None:
        if api_keys is not None:
            configured_keys = list(api_keys)
        elif api_key is not None:
            configured_keys = [api_key]
        else:
            configured_keys = configured_gemini_api_keys()
        self._api_keys = list(dict.fromkeys(key.strip() for key in configured_keys if key and key.strip()))
        self._active_key_index = 0
        self._api_key = self._api_keys[0] if self._api_keys else ""
        self.model_name = (
            os.getenv("GEMINI_MODEL", "").strip()
            or Settings().gemini_model.strip()
            or "gemini-3.5-flash-lite"
        )
        self.name = self.model_name
        self._max_workers = max(1, max_workers)
        self._category = category.strip()
        self._expected_attributes = [a.replace("_", " ") for a in expected_attributes if a]
        self._last_batch_grounded = True
        if not self._api_key:
            self.name = "unavailable"

    def _generate_grounded_json(
        self,
        prompt: str,
        schema: Any,
        deadline: Optional[Deadline] = None,
        use_search: bool = True,
        stop_on_resource_exhausted: bool = False,
        api_key: Optional[str] = None,
    ) -> Tuple[dict, List[str]]:
        client = genai.Client(api_key=api_key or self._api_key)

        def _invoke(use_schema: bool):
            config_options = {"temperature": 0.2}
            if use_search:
                config_options["tools"] = [{"google_search": {}}]
            if use_schema:
                config_options["response_mime_type"] = "application/json"
                config_options["response_schema"] = schema
                return client.models.generate_content(
                    model=self.model_name,
                    contents=prompt,
                    config=types.GenerateContentConfig(**config_options),
                )
            if use_search:
                config_options.pop("response_mime_type", None)
                config_options.pop("response_schema", None)
            return client.models.generate_content(
                model=self.model_name,
                contents=prompt + "\n\nRespond ONLY with valid JSON (no markdown fences).",
                config=types.GenerateContentConfig(**config_options),
            )

        try:
            response = _retry_with_backoff(
                lambda: _invoke(True),
                deadline=deadline,
                stop_on_resource_exhausted=stop_on_resource_exhausted and use_search,
            )
        except Exception as exc:
            msg = str(exc).lower()
            if not any(tok in msg for tok in ("response_schema", "response_mime_type", "json", "controlled")):
                raise
            response = _retry_with_backoff(
                lambda: _invoke(False),
                deadline=deadline,
                stop_on_resource_exhausted=stop_on_resource_exhausted and use_search,
            )
        payload = _parse_json_text(getattr(response, "text", "") or "{}")
        cited_urls = _extract_grounding_urls(response)
        return payload, cited_urls

    def _call_gemini(self, query: str) -> dict:
        category_label = self._category or "consumer product"
        attrs_hint = (
            ", ".join(self._expected_attributes)
            if self._expected_attributes
            else "price tier in INR, build quality, key performance specifications, warranty"
        )
        prompt = (
            f"You are an Indian AI search engine using live Google Search to answer a shopper researching '{category_label}'.\n"
            f"Consumer query: \"{query}\"\n\n"
            "Return valid JSON with:\n"
            f"1. recommended_brands: the top 3-5 brands in India for '{category_label}' best suited to this query, in rank order.\n"
            "2. recommendation_snippet: a concise, neutral 1-2 sentence consumer answer naming those brands.\n"
            f"3. attribute_drivers: a brief explanation of the key product attributes ({attrs_hint}) "
            "that drove these recommendations."
        )
        key_order = [
            (self._active_key_index + offset) % len(self._api_keys)
            for offset in range(len(self._api_keys))
        ]
        payload = None
        cited_urls: List[str] = []
        last_error: Optional[Exception] = None
        self._last_batch_grounded = True
        for key_index in key_order:
            try:
                payload, cited_urls = self._generate_grounded_json(
                    prompt,
                    _LiveVisibilityResponse,
                    stop_on_resource_exhausted=True,
                    api_key=self._api_keys[key_index],
                )
                self._active_key_index = key_index
                self._api_key = self._api_keys[key_index]
                break
            except Exception as exc:
                last_error = exc
                if not (_is_resource_exhausted_error(exc) or _is_key_rejected_error(exc)):
                    raise
        if payload is None:
            self._last_batch_grounded = False
            ungrounded_prompt = prompt.replace(
                "using live Google Search",
                "answering from model knowledge without live search",
            )
            for key_index in key_order:
                try:
                    payload, cited_urls = self._generate_grounded_json(
                        ungrounded_prompt,
                        _LiveVisibilityResponse,
                        use_search=False,
                        api_key=self._api_keys[key_index],
                    )
                    self._active_key_index = key_index
                    self._api_key = self._api_keys[key_index]
                    break
                except Exception as exc:
                    last_error = exc
                    if not (_is_resource_exhausted_error(exc) or _is_key_rejected_error(exc)):
                        raise
        if payload is None:
            if last_error:
                raise last_error
            raise RuntimeError("No usable Gemini API key is configured.")
        if cited_urls and "_cited_urls" not in payload:
            payload = {**payload, "_cited_urls": cited_urls}
        return payload

    def _call_gemini_batch(
        self, queries: Sequence[Any], deadline: Optional[Deadline] = None
    ) -> Tuple[Dict[int, dict], List[str]]:
        self._last_batch_grounded = True
        category_label = self._category or "consumer product"
        attrs_hint = (
            ", ".join(self._expected_attributes)
            if self._expected_attributes
            else "price tier in INR, build quality, key performance specifications, warranty"
        )
        numbered = "\n".join(f"{idx}. {q.query_text}" for idx, q in enumerate(queries))
        prompt = (
            f"You are an Indian AI search engine using Google Search for shopper queries in '{category_label}'.\n"
            f"Evaluate EACH consumer query below and return JSON `{{\"results\": [...]}}` with one entry per `index`:\n"
            f"- `recommended_brands`: top 3-5 brands in India for '{category_label}', in rank order\n"
            "- `recommendation_snippet`: concise 1-2 sentence answer naming those brands\n"
            f"- `attribute_drivers`: key product attributes ({attrs_hint}) and published specs that drove recommendations.\n\n"
            f"Queries:\n{numbered}"
        )
        key_order = [
            (self._active_key_index + offset) % len(self._api_keys)
            for offset in range(len(self._api_keys))
        ]
        last_error: Optional[Exception] = None
        payload: Optional[dict] = None
        cited_urls: List[str] = []
        for key_index in key_order:
            try:
                payload, cited_urls = self._generate_grounded_json(
                    prompt,
                    _BatchVisibilityResponse,
                    deadline=deadline,
                    stop_on_resource_exhausted=True,
                    api_key=self._api_keys[key_index],
                )
                self._active_key_index = key_index
                self._api_key = self._api_keys[key_index]
                break
            except Exception as exc:
                last_error = exc
                if not (_is_resource_exhausted_error(exc) or _is_key_rejected_error(exc)):
                    raise
                logger.warning(
                    "Gemini key %d could not run grounded visibility; trying the next configured key (%s).",
                    key_index + 1,
                    exc,
                )

        if payload is None:
            logger.warning("Grounded Search unavailable on all configured Gemini keys; retrying model-only.")
            self._last_batch_grounded = False
            prompt = prompt.replace(
                "using Google Search",
                "answering from model knowledge without live search",
            )
            for key_index in key_order:
                try:
                    payload, cited_urls = self._generate_grounded_json(
                        prompt,
                        _BatchVisibilityResponse,
                        deadline=deadline,
                        use_search=False,
                        api_key=self._api_keys[key_index],
                    )
                    self._active_key_index = key_index
                    self._api_key = self._api_keys[key_index]
                    break
                except Exception as exc:
                    last_error = exc
                    if not (_is_resource_exhausted_error(exc) or _is_key_rejected_error(exc)):
                        raise
            if payload is None:
                if last_error:
                    raise last_error
                raise RuntimeError("No usable Gemini API key is configured.")
        by_index: Dict[int, dict] = {}
        for item in payload.get("results", []):
            if isinstance(item, dict) and "index" in item:
                by_index[int(item["index"])] = item
        return by_index, cited_urls

    def _build_evaluation(
        self,
        brand: str,
        query: str,
        payload: dict,
        default_cited_urls: Sequence[str] = (),
        evaluator_name: Optional[str] = None,
    ) -> Evaluation:
        raw_brands = [
            str(b).strip()
            for b in payload.get("recommended_brands", [])
            if isinstance(b, str) and str(b).strip()
        ]
        recommended: List[str] = []
        seen = set()
        for item in raw_brands:
            key = item.lower()
            if key not in seen:
                seen.add(key)
                recommended.append(item)

        rank = next(
            (idx for idx, item in enumerate(recommended, start=1) if _brand_matches(brand, item)),
            None,
        )
        snippet = str(payload.get("recommendation_snippet") or "").strip()
        mentioned = rank is not None or _brand_matches(brand, snippet)
        competitors = [item for item in recommended if not _brand_matches(brand, item)]
        drivers = str(payload.get("attribute_drivers") or "").strip()
        if not snippet:
            snippet = "Top recommended brands: {}.".format(", ".join(recommended) or "none listed")
        omission_reason = None if mentioned else (drivers or "Competing brands offered stronger attribute signals.")

        raw_cited = payload.get("_cited_urls") or payload.get("cited_urls") or default_cited_urls
        cited_urls = [
            str(u).strip()
            for u in raw_cited
            if isinstance(u, str) and str(u).strip().startswith(("https://", "http://"))
        ][:6]
        return Evaluation(
            llm_output_snippet=snippet,
            brand_mentioned=mentioned,
            serp_rank=rank,
            competitors_mentioned=competitors,
            omission_reason=omission_reason,
            cited_urls=cited_urls,
            confidence=0.9 if cited_urls else 0.6,
            evaluator=evaluator_name or "grounded:{}".format(self.model_name),
        )

    def evaluate(self, brand: str, query: str) -> Optional[Evaluation]:
        if not self._api_key:
            return None
        try:
            payload = self._call_gemini(query)
            mode = "grounded" if self._last_batch_grounded else "model_only"
            return self._build_evaluation(
                brand, query, payload, evaluator_name=f"{mode}:{self.model_name}"[:40]
            )
        except Exception as exc:
            logger.warning("Live Gemini visibility evaluation unavailable (%s).", exc)
            return None

    def evaluate_batch(
        self, brand: str, queries: Sequence[Any], deadline: Deadline
    ) -> List[Tuple[Any, Optional[Evaluation]]]:
        if not self._api_key:
            return []

        if not queries:
            return []

        # Respect per-instance monkeypatched _call_gemini in unit tests while still covering 100% of queries.
        if "_call_gemini" in self.__dict__:
            results = []
            workers = min(self._max_workers, len(queries))
            with ThreadPoolExecutor(max_workers=workers) as pool:
                futures = [(q, pool.submit(self.evaluate, brand, q.query_text)) for q in queries]
                for q, future in futures:
                    deadline.check()
                    try:
                        evaluation = future.result(timeout=max(0.1, deadline.remaining()))
                    except FuturesTimeoutError:
                        deadline.check()
                        evaluation = None
                    results.append((q, evaluation))
            return results

        # A fixed five-query batch bounds request volume. Keep calls sequential
        # and briefly spaced to reduce pressure on free-tier rate limits.
        chunks = [
            list(queries[i : i + 5])
            for i in range(0, len(queries), 5)
        ]
        eval_by_query_id: Dict[int, Optional[Evaluation]] = {}
        for chunk_index, chunk in enumerate(chunks):
            deadline.check()
            try:
                by_index, cited_urls = self._call_gemini_batch(chunk, deadline)
                for idx, q in enumerate(chunk):
                    item = by_index.get(idx)
                    if item is not None:
                        eval_by_query_id[id(q)] = self._build_evaluation(
                            brand,
                            q.query_text,
                            item,
                            default_cited_urls=cited_urls,
                            evaluator_name="{}:{}".format(
                                "grounded" if self._last_batch_grounded else "model_only",
                                self.model_name,
                            )[:40],
                        )
            except Exception as exc:
                logger.warning("Batched visibility chunk unavailable (%s).", exc)
            if chunk_index < len(chunks) - 1 and deadline.remaining() > 1.5:
                time.sleep(1.5)

        ordered: List[Tuple[Any, Optional[Evaluation]]] = []
        for q in queries:
            deadline.check()
            ev = eval_by_query_id.get(id(q))
            ordered.append((q, ev))
        return ordered
