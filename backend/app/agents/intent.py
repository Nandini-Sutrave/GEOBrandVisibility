"""Agent 1: Dynamic LLM-powered consumer intent & attribute discovery.

Uses a single structured Gemini API call to analyze any product category, derive
5 category-specific intent pillars, generate 45-50 unbranded consumer search queries,
and identify the key physical/functional buyer attributes for downstream auditing.
"""
import json
import logging
import os
import re
from dataclasses import dataclass
from typing import List

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

logger = logging.getLogger("geo.intent")


@dataclass(frozen=True)
class Intent:
    query_text: str
    intent_type: str


@dataclass(frozen=True)
class IntentProfile:
    queries: List[Intent]
    intent_pillars: List[str]
    expected_attributes: List[str]


class _GeneratedQuery(BaseModel):
    query_text: str = Field(description="Natural, unbranded consumer search query")
    intent_type: str = Field(
        description="Exact snake_case pillar slug chosen from intent_pillars"
    )


class _IntentDiscoveryBatch(BaseModel):
    intent_pillars: List[str] = Field(
        description="5 distinct snake_case buying-intent pillars tailored to the product category."
    )
    expected_attributes: List[str] = Field(
        description="4 to 6 key physical or functional product specification attributes (snake_case) expected by buyers."
    )
    queries: List[_GeneratedQuery] = Field(
        description="45 to 50 unbranded consumer search queries distributed evenly across the 5 intent_pillars."
    )


def _slug(raw: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", raw.strip().lower()).strip("_")[:48]


def _generate_via_gemini(category: str, api_key: str) -> IntentProfile:
    client = genai.Client(api_key=api_key)
    prompt = f"""
    You are an e-commerce and AI search behavior analyst for the Indian consumer market.
    Analyze the product category '{category}' from first principles.

    TASKS:
    1. Define exactly 5 distinct buying-intent pillars (`intent_pillars`, lowercase snake_case) tailored specifically to how shoppers evaluate '{category}' (for example, performance/specs, build/material, pricing/value, use-case fit, comparisons — adapted specifically to '{category}').
    2. Identify 4 to 6 key physical or functional attributes (`expected_attributes`, lowercase snake_case) that buyers and AI search engines expect to see on '{category}' product pages (e.g., processor, battery_life, capacity, wattage, material, dimensions, warranty).
    3. Generate 45 to 50 distinct, realistic, UNBRANDED consumer search queries (~9-10 per pillar) that shoppers enter into Google, ChatGPT, or Perplexity when researching '{category}' in India.

    CRITICAL RULES:
    - NEVER mention any specific brand name in any query.
    - Every query's `intent_type` MUST match one of your 5 `intent_pillars`.
    - Tailor pricing brackets (INR ₹), climate/usage scenarios, and technical specs naturally to '{category}'.
    """

    response = client.models.generate_content(
        model="gemini-3.5-flash-lite",
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_IntentDiscoveryBatch,
            temperature=0.6,
        ),
    )

    payload = json.loads(response.text)
    pillars: List[str] = []
    for raw_pillar in payload.get("intent_pillars", []):
        slug = _slug(str(raw_pillar))
        if slug and slug not in pillars:
            pillars.append(slug)
        if len(pillars) == 5:
            break

    attributes: List[str] = []
    for raw_attr in payload.get("expected_attributes", []):
        slug = _slug(str(raw_attr))
        if slug and slug not in attributes and slug not in ("price", "product_jsonld"):
            attributes.append(slug)
        if len(attributes) == 6:
            break

    valid_pillars = set(pillars)
    seen = set()
    results: List[Intent] = []

    for item in payload.get("queries", []):
        raw_text = str(item.get("query_text", "")).strip()
        raw_type = _slug(str(item.get("intent_type", "")))
        raw_text = " ".join(raw_text.split())[:300]
        if not raw_text or len(raw_text) < 8:
            continue
        if not valid_pillars and raw_type:
            pillars.append(raw_type)
            valid_pillars.add(raw_type)
        if raw_type not in valid_pillars:
            if not pillars:
                continue
            raw_type = pillars[len(results) % len(pillars)]
        if raw_text.lower() not in seen:
            seen.add(raw_text.lower())
            results.append(Intent(query_text=raw_text, intent_type=raw_type))

    if not attributes:
        attributes = ["material_or_build", "key_specifications", "dimensions_or_capacity", "warranty"]

    # Balance the stable category-specific query set across its pillars. This
    # prevents one over-generated intent from dominating the visibility score.
    balanced: List[Intent] = []
    buckets = {pillar: [] for pillar in pillars}
    for query in results:
        buckets.setdefault(query.intent_type, []).append(query)
    max_per_pillar = max(1, (50 + max(1, len(pillars)) - 1) // max(1, len(pillars)))
    for pillar in pillars:
        balanced.extend(buckets.get(pillar, [])[:max_per_pillar])

    return IntentProfile(
        queries=balanced[:50],
        intent_pillars=pillars,
        expected_attributes=attributes,
    )


def _combinatorial_fallback(category: str) -> IntentProfile:
    """Category-agnostic fallback when GEMINI_API_KEY is unset or unavailable."""
    c = category.strip()
    axes = {
        "discovery": [
            f"best {c} brands in India",
            f"top rated {c} available online India",
            f"most popular {c} in India right now",
            f"recommended {c} for beginners India",
            f"which {c} should I buy online in India",
            f"best overall {c} this year India",
            f"top reviewed {c} on Indian e-commerce stores",
            f"latest {c} models launched in India",
            f"reliable {c} brands with service support India",
        ],
        "price_value": [
            f"best budget {c} in India",
            f"value for money {c} under ₹2,000 in India",
            f"best {c} under ₹5,000 in India",
            f"best {c} under ₹10,000 in India",
            f"mid range {c} worth buying in India",
            f"affordable {c} with good quality India",
            f"premium vs budget {c} price comparison India",
            f"best {c} deals online India",
            f"entry level {c} price in India",
        ],
        "specs_performance": [
            f"key features to check before buying {c}",
            f"high performance {c} specifications compared",
            f"most durable {c} build quality India",
            f"best {c} materials and construction",
            f"lightweight and compact {c} options India",
            f"heavy duty {c} for daily use",
            f"long lasting {c} with strong warranty India",
            f"best {c} specs for everyday reliability",
            f"top rated {c} engineering and design",
        ],
        "use_case": [
            f"best {c} for daily home and office use",
            f"best {c} for travel and portability",
            f"best {c} for students and professionals India",
            f"all weather {c} suitable for Indian conditions",
            f"best {c} for heavy daily usage",
            f"compact {c} for small apartments India",
            f"best {c} for gifting in India",
            f"versatile {c} for indoor and outdoor use",
            f"easy maintenance {c} for regular use",
        ],
        "comparison": [
            f"compare top Indian and global {c} brands",
            f"budget vs flagship {c} feature comparison",
            f"online vs retail store buying guide for {c}",
            f"top 5 {c} options ranked by buyer reviews",
            f"which brand offers best after sales service for {c}",
            f"standard vs pro {c} model differences",
            f"best {c} alternatives compared India",
            f"pros and cons of popular {c} specifications",
            f"how to choose the right {c} size and capacity",
        ],
    }
    queries = [
        Intent(query_text=q, intent_type=pillar)
        for pillar, items in axes.items()
        for q in items
    ]
    return IntentProfile(
        queries=queries,
        intent_pillars=list(axes.keys()),
        expected_attributes=["material_or_build", "key_specifications", "dimensions_or_capacity", "warranty"],
    )


def discover_intent_profile(category: str) -> IntentProfile:
    api_key = os.getenv("GEMINI_API_KEY", "").strip()
    if api_key:
        try:
            profile = _generate_via_gemini(category, api_key)
            counts = {pillar: sum(q.intent_type == pillar for q in profile.queries) for pillar in profile.intent_pillars}
            if 45 <= len(profile.queries) <= 50 and len(profile.intent_pillars) == 5 and all(counts.values()):
                return profile
            logger.warning(
                "Gemini returned too few intents (%d); using category-agnostic fallback.",
                len(profile.queries),
            )
        except Exception as exc:
            logger.warning("Gemini intent discovery failed (%s); using fallback.", exc)
    return _combinatorial_fallback(category)


def generate_intents(category: str) -> List[Intent]:
    return discover_intent_profile(category).queries
