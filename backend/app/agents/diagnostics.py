"""Agent 4: causal root-cause classification, side-by-side schema comparisons & JSON-LD patches.

Compares omitted consumer queries against crawled EvidenceRecord inventory to separate
True GEO / Schema Breaking Points (product eligible, JSON-LD attributes missing) from
Assortment / Price-Tier Mismatches (catalog assortment gap, not a website bug), and
builds comparative competitor summaries + valid Schema.org Product JSON-LD patches.
"""
import json
import logging
import re
import uuid
from collections import Counter
from dataclasses import dataclass, field, replace
from decimal import Decimal
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.config import configured_gemini_api_keys
from app.agents.visibility import is_search_grounded_evaluation, is_successful_evaluation
from app.services.gemini_keys import KeyCooldownPool
from app.models import (
    ActionType,
    AIVisibilityRecord,
    EvidenceRecord,
    IntentQuery,
    SourceType,
)

logger = logging.getLogger("geo.diagnostics")
MAX_ACTIONS = 20
PRICE_TOLERANCE = Decimal("1.00")

_FILLER_TOKENS = frozenset({"spec", "specs", "or", "and", "of", "the", "product", "jsonld", "key"})
_CEILING_RE = re.compile(
    r"\b(?:under|below|less\s+than|within|upto|up\s+to)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?\b",
    re.IGNORECASE,
)
_FLOOR_RE = re.compile(
    r"\b(?:above|over|more\s+than|starting\s+at)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?\b",
    re.IGNORECASE,
)
_RANGE_RE = re.compile(
    r"\bbetween\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?\s*(?:and|to|-)\s*(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d+)?)\s*(k)?\b",
    re.IGNORECASE,
)


VALID_ROOT_CAUSES = (
    "unclear fit",
    "markup gap",
    "content gap",
    "catalog gap",
    "off-site gap",
    "unexplained",
)

_EFFORT_BY_CAUSE = {
    "markup gap": "low",
    "unclear fit": "medium",
    "content gap": "medium",
    "catalog gap": "high",
    "off-site gap": "high",
    "unexplained": "medium",
}

_TRADE_OFF_BY_CAUSE = {
    "markup gap": "Requires keeping Schema.org JSON-LD strictly synchronized with visible PDP copy so rich markup never drifts.",
    "unclear fit": "Adding explicit numeric and use-case qualifiers lengthens copy, so place scannable spec bullets near the hero.",
    "content gap": "Publishing verified technical specs requires merchandising review and must be backed by genuine product specs.",
    "catalog gap": "Expanding assortment or adjusting price tiers alters inventory mix and margins rather than just page SEO.",
    "off-site gap": "Third-party reviews, marketplaces, and editorial citations require external PR/listing alignment outside your own site.",
    "unexplained": "Without clear page-level or fetch evidence, tuning copy blindly risks diluting pages that already satisfy buyer criteria.",
}

_FOLLOWUP_BY_CAUSE = {
    "markup gap": "Validate the updated JSON-LD in Schema/Rich Results validator, then re-run affected queries to measure mention lift.",
    "unclear fit": "Confirm each vague criterion shows explicit values above the fold, then re-run visibility across affected intent queries.",
    "content gap": "Confirm previously missing specs appear in both visible copy and JSON-LD, then re-run the full 5x visibility audit.",
    "catalog gap": "Verify newly linked products/collections cover omitted budget or use-case constraints, then re-run affected price-tier queries.",
    "off-site gap": "Verify official store and marketplace/winner facts match across cited sources, then re-run AI recommendations.",
    "unexplained": "Inspect crawl failures or run fresh AI recommendation checks on affected queries before editing compliant product copy.",
}


@dataclass(frozen=True)
class Action:
    action_type: ActionType
    description: str
    priority: int
    linked_evidence_id: Optional[uuid.UUID]
    competitor_gap_summary: Optional[str] = None
    jsonld_patch: Optional[str] = None
    impact_score: float = 0.0
    effort: str = "medium"
    validation_step: str = "Re-run the audit and confirm the issue is resolved."
    root_cause: str = "unexplained"
    affected_product_ids: List[str] = field(default_factory=list)
    affected_query_ids: List[str] = field(default_factory=list)
    evidence_ids: List[str] = field(default_factory=list)
    confidence: float = 0.7
    trade_off: str = ""
    follow_up_measure: str = ""


@dataclass(frozen=True)
class AuditSynthesis:
    """Deterministic, one-pass summary shared by report diagnostics."""
    product_count: int
    price_range_inr: Optional[Tuple[Decimal, Decimal]]
    structured_spec_counts: Dict[str, int]
    visible_spec_counts: Dict[str, int]
    missing_spec_counts: Dict[str, int]
    visibility_mode: str
    evaluated_queries: int
    mention_rate: Optional[float]
    intent_coverage: Dict[str, Tuple[int, int]]
    top_competitors: Tuple[str, ...]
    catalog_is_thin: bool
    discovery_limited: bool


def _synthesize_audit_context(
    queries: Sequence[IntentQuery],
    visibility: Sequence[AIVisibilityRecord],
    evidence: Sequence[EvidenceRecord],
    expected_attributes: Sequence[str] = (),
    discovery_diagnostics: Optional[Dict[str, Any]] = None,
    product_target: int = 8,
) -> AuditSynthesis:
    official = [row for row in evidence if row.source_type == SourceType.OFFICIAL]
    prices = sorted(row.price for row in official if row.price is not None)
    grounded = [row for row in visibility if is_successful_evaluation(row) and is_search_grounded_evaluation(row)]
    preview = [
        row for row in visibility
        if is_successful_evaluation(row)
        and str(row.evaluator or "").lower().startswith("model_only:")
    ]
    grounded_omissions = [row for row in grounded if not row.brand_mentioned]
    preview_omissions = [row for row in preview if not row.brand_mentioned]
    if grounded_omissions or (not preview_omissions and grounded):
        evaluated, mode = grounded, "ai_recommendations"
    elif preview:
        evaluated, mode = preview, "ai_recommendations"
    else:
        evaluated, mode = [], "unmeasured"
    runs_by_query: Dict[uuid.UUID, List[AIVisibilityRecord]] = {}
    for row in evaluated:
        runs_by_query.setdefault(row.query_id, []).append(row)
    evaluated_by_query = {
        query_id: sorted(rows, key=lambda item: getattr(item, "run_index", 1))[0]
        for query_id, rows in runs_by_query.items()
    }
    query_mention_rates = {
        query_id: sum(bool(row.brand_mentioned) for row in rows) / len(rows)
        for query_id, rows in runs_by_query.items() if rows
    }
    mentions = sum(query_mention_rates.values())
    intent_counts: Dict[str, Tuple[int, int]] = {}
    for query in queries:
        if query.id not in query_mention_rates:
            continue
        current = intent_counts.get(query.intent_type, (0, 0))
        intent_counts[query.intent_type] = (current[0] + query_mention_rates[query.id], current[1] + 1)
    competitors: Counter = Counter()
    for row in evaluated:
        if not row.brand_mentioned:
            competitors.update(str(name).strip() for name in (row.competitors_mentioned or []) if str(name).strip())
    visible_counts: Counter = Counter()
    missing_counts: Counter = Counter()
    structured_counts: Counter = Counter()
    expected = {str(value).strip().lower() for value in expected_attributes if str(value).strip()}
    for product in official:
        labels = product.schema_audit_labels or {}
        gaps = set(product.structured_gaps or [])
        for attribute in expected:
            if attribute not in gaps:
                structured_counts[attribute] += 1
        for gap in product.structured_gaps or []:
            label = str(labels.get(gap, "")).lower()
            if "present in text" in label or "present on page" in label:
                visible_counts[gap] += 1
            elif gap not in ("product_jsonld", "name", "url"):
                missing_counts[gap] += 1
    diagnostics = discovery_diagnostics or {}
    static = diagnostics.get("static_crawl") or {}
    sitemap = diagnostics.get("sitemap") or {}
    candidate_count = int(sitemap.get("candidate_urls") or static.get("candidate_urls") or 0)
    limited = bool(
        static.get("candidate_urls_deferred", 0)
        or str(static.get("status", "")).lower() in {"limited", "partial", "timeout", "blocked"}
        or str(sitemap.get("status", "")).lower() in {"limited", "partial", "timeout", "blocked"}
    )
    return AuditSynthesis(
        product_count=len(official),
        price_range_inr=(prices[0], prices[-1]) if prices else None,
        structured_spec_counts=dict(structured_counts),
        visible_spec_counts=dict(visible_counts),
        missing_spec_counts=dict(missing_counts),
        visibility_mode=mode,
        evaluated_queries=len(runs_by_query),
        mention_rate=(mentions / len(runs_by_query)) if runs_by_query else None,
        intent_coverage=intent_counts,
        top_competitors=tuple(name for name, _ in competitors.most_common(4)),
        catalog_is_thin=(limited or (candidate_count > 0 and candidate_count < product_target))
        and len(official) < max(1, product_target),
        discovery_limited=limited,
    )


class _GeneratedPatchItem(BaseModel):
    index: int = Field(description="0-based index of the product in the input batch")
    jsonld_patch_json: str = Field(
        description="Valid serialized JSON string for a Schema.org Product JSON-LD object addressing the missing attributes."
    )


class _JsonLdPatchBatchSchema(BaseModel):
    patches: List[_GeneratedPatchItem] = Field(default_factory=list)


def _key(name: str) -> str:
    return " ".join("".join(c if c.isalnum() else " " for c in name.lower()).split())


def _parse_amount(num_str: str, k_suffix: Optional[str]) -> Optional[Decimal]:
    try:
        val = Decimal(num_str.replace(",", ""))
        if k_suffix:
            val *= Decimal("1000")
        return val if val > 0 else None
    except Exception:
        return None


def _extract_price_bounds(query_text: str) -> Tuple[Optional[Decimal], Optional[Decimal]]:
    range_match = _RANGE_RE.search(query_text)
    if range_match:
        low = _parse_amount(range_match.group(1), range_match.group(2))
        high = _parse_amount(range_match.group(3), range_match.group(4))
        if low is not None and high is not None:
            return min(low, high), max(low, high)

    floor_val: Optional[Decimal] = None
    ceil_val: Optional[Decimal] = None
    ceil_match = _CEILING_RE.search(query_text)
    if ceil_match:
        ceil_val = _parse_amount(ceil_match.group(1), ceil_match.group(2))
    floor_match = _FLOOR_RE.search(query_text)
    if floor_match:
        floor_val = _parse_amount(floor_match.group(1), floor_match.group(2))
    return floor_val, ceil_val


def _price_in_bounds(price: Optional[Decimal], floor_val: Optional[Decimal], ceil_val: Optional[Decimal]) -> bool:
    if floor_val is None and ceil_val is None:
        return True
    if price is None:
        return True
    if floor_val is not None and price < floor_val:
        return False
    if ceil_val is not None and price > ceil_val:
        return False
    return True


def _tokenize(text: str) -> Set[str]:
    raw = {t for t in re.split(r"[^a-z0-9]+", text.lower()) if len(t) > 2 and t not in _FILLER_TOKENS}
    expanded = set(raw)
    for token in raw:
        if token.endswith("ing") and len(token) > 5:
            expanded.add(token[:-3])
        if token.endswith("s") and len(token) > 4:
            expanded.add(token[:-1])
        if token == "price":
            expanded.update({"pricing", "budget", "under", "inr", "value"})
    return expanded


def classify_omitted_query(
    query_text: str,
    official_records: Sequence[EvidenceRecord],
    target_record: Optional[EvidenceRecord] = None,
) -> Tuple[str, str]:
    """Classify an omitted query into True GEO / Schema Breaking Point vs Assortment / Price-Tier Mismatch.

    Returns (classification_code, human_reason).
    """
    floor_val, ceil_val = _extract_price_bounds(query_text)
    priced = [r for r in official_records if r.price is not None]

    if (floor_val is not None or ceil_val is not None) and priced:
        any_eligible = [r for r in priced if _price_in_bounds(r.price, floor_val, ceil_val)]
        if not any_eligible:
            min_p = min(r.price for r in priced)
            max_p = max(r.price for r in priced)
            bracket = (
                f"INR {floor_val:,.0f}–{ceil_val:,.0f}"
                if floor_val and ceil_val
                else f"<= INR {ceil_val:,.0f}" if ceil_val else f">= INR {floor_val:,.0f}"
            )
            return (
                "assortment_mismatch",
                f"Query seeks {bracket}, outside audited catalog prices (INR {min_p:,.0f}–{max_p:,.0f}) — catalog assortment gap, not a website schema bug.",
            )
        if target_record is not None and not _price_in_bounds(target_record.price, floor_val, ceil_val):
            return (
                "assortment_mismatch",
                f"Product price INR {target_record.price:,.0f} sits outside the query's requested bracket.",
            )

    if target_record is not None and not (target_record.structured_gaps or []):
        return (
            "assortment_mismatch",
            "Target product has complete JSON-LD schema; omission stems from product positioning or catalog assortment fit.",
        )

    return (
        "schema_breaking_point",
        "Matching product is in range, but required attributes are missing from machine-readable JSON-LD.",
    )


def _match_omitted_queries_for_record(
    omitted_records: Sequence[AIVisibilityRecord],
    query_by_id: Dict[uuid.UUID, IntentQuery],
    record: EvidenceRecord,
    official_records: Sequence[EvidenceRecord],
    offset: int = 0,
    limit: int = 2,
) -> Tuple[List[str], List[str], List[AIVisibilityRecord], List[Tuple[str, str, str]]]:
    gaps = list(record.structured_gaps or [])
    gap_tokens: Set[str] = set()
    for gap in gaps:
        gap_tokens.update(_tokenize(gap))

    schema_candidates: List[Tuple[int, str, IntentQuery, AIVisibilityRecord]] = []
    assortment_mismatches: List[Tuple[str, str, str]] = []
    seen_texts: Set[str] = set()

    for rec in omitted_records:
        q = query_by_id.get(rec.query_id)
        if q is None:
            continue
        text = " ".join(q.query_text.split())
        if not text or text.lower() in seen_texts:
            continue
        seen_texts.add(text.lower())

        q_tokens = _tokenize(f"{q.intent_type} {text}")
        overlap = len(gap_tokens & q_tokens)
        if "price" in gap_tokens and ("₹" in text or "rs" in text.lower()):
            overlap += 2

        code, reason = classify_omitted_query(text, official_records, target_record=record)
        if code == "assortment_mismatch":
            assortment_mismatches.append((text, str(q.intent_type), reason))
            continue
        schema_candidates.append((overlap, str(q.intent_type), q, rec))

    matched_rows = [item for item in schema_candidates if item[0] > 0]
    pool = (
        sorted(matched_rows, key=lambda x: (-x[0], x[2].query_text))
        if matched_rows
        else schema_candidates
    )
    if len(pool) > limit and not matched_rows:
        start = offset % len(pool)
        pool = pool[start:] + pool[:start]
    chosen = pool[:limit]
    intents = sorted({item[1] for item in chosen})
    queries = [item[2].query_text for item in chosen]
    records = [item[3] for item in chosen]
    return intents, queries, records, assortment_mismatches


def _record_specs(record: EvidenceRecord) -> Dict[str, str]:
    specs: Dict[str, str] = {}
    for key, val in (getattr(record, "extracted_specs", None) or {}).items():
        if val is not None and str(val).strip():
            specs[str(key).strip().lower()] = str(val).strip()
    if record.material and "material" not in specs:
        specs["material"] = str(record.material).strip()
    if record.cushioning_spec and "cushioning_spec" not in specs:
        specs["cushioning_spec"] = str(record.cushioning_spec).strip()
    return specs


def _split_gap_availability(
    record: EvidenceRecord, gaps: Sequence[str]
) -> Tuple[List[str], List[str], List[str]]:
    specs = _record_specs(record)
    labels = getattr(record, "schema_audit_labels", None) or {}
    present_in_text: List[str] = []
    missing_everywhere: List[str] = []
    missing_core_schema: List[str] = []
    for gap in gaps:
        if gap == "product_jsonld":
            continue
        if gap in ("name", "url"):
            missing_core_schema.append(gap)
            continue
        if gap == "price":
            label = str(labels.get(gap, "")).lower()
            if "present in text" in label or "present on page" in label:
                present_in_text.append(
                    f"price=INR {record.price:,.0f}" if record.price is not None else "price"
                )
            elif label.startswith("missing"):
                missing_everywhere.append("price")
            elif record.price is not None:
                present_in_text.append(f"price=INR {record.price:,.0f}")
            else:
                missing_everywhere.append("price")
            continue
        val = specs.get(gap.lower())
        label = str(labels.get(gap, "")).lower()
        if "present in text" in label or "present on page" in label:
            present_in_text.append(f'{gap}="{val}"' if val else gap)
        elif label.startswith("missing") or "not detected" in label:
            missing_everywhere.append(gap)
        elif val:
            present_in_text.append(f'{gap}="{val}"')
        else:
            missing_everywhere.append(gap)
    return present_in_text, missing_everywhere, missing_core_schema


def _summarize_gap_list(items: Sequence[str], cap: int = 4) -> str:
    """Return a concise comma-separated summary capped cleanly without attribute walls."""
    clean = [str(item).strip() for item in items if str(item).strip()]
    if not clean:
        return ""
    if len(clean) <= cap:
        return ", ".join(clean)
    return "{}, (+{} more)".format(", ".join(clean[:cap]), len(clean) - cap)


def _competitor_summary(
    record: EvidenceRecord,
    matched_omitted: Sequence[AIVisibilityRecord],
    all_omitted: Sequence[AIVisibilityRecord],
    matched_intents: Sequence[str],
    gaps: Sequence[str],
    example_queries: Sequence[str] = (),
    assortment_mismatches: Sequence[Tuple[str, str, str]] = (),
    evidence_mode: str = "search_grounded",
) -> str:
    records_to_check = list(matched_omitted) or list(all_omitted)
    comp_counts: Counter = Counter()
    reasons: List[str] = []
    cited_urls: List[str] = []
    seen_reasons = set()
    seen_urls = set()

    # Competitor and omission context comes from the evaluated answer record.
    # Citations are optional; requiring a cited URL here silently erased valid
    # grounded competitor evidence whenever Gemini returned no source URLs.
    for rec in records_to_check:
        for comp in getattr(rec, "competitors_mentioned", None) or []:
            name = str(comp).strip()
            if name:
                comp_counts[name] += 1
        reason = (getattr(rec, "omission_reason", None) or "").strip()
        if reason and reason.lower() not in seen_reasons:
            seen_reasons.add(reason.lower())
            reasons.append(reason)
        for url in getattr(rec, "cited_urls", None) or []:
            u = str(url).strip()
            if u and u not in seen_urls:
                seen_urls.add(u)
                cited_urls.append(u)

    intent_labels = _summarize_gap_list(matched_intents, cap=3) or "consumer search"
    gap_labels = _summarize_gap_list(gaps, cap=4) or "structured attributes"
    top_comps = [name for name, _ in comp_counts.most_common(4)]
    examples_clause = (
        " (e.g., {})".format(", ".join(f'"{q}"' for q in example_queries[:2]))
        if example_queries
        else ""
    )

    present_in_text, missing_everywhere, missing_core_schema = _split_gap_availability(record, gaps)
    gap_detail_parts = []
    if present_in_text:
        gap_detail_parts.append("present in page text but missing from JSON-LD: " + _summarize_gap_list(present_in_text, cap=4))
    if missing_everywhere:
        gap_detail_parts.append("absent everywhere: " + _summarize_gap_list(missing_everywhere, cap=4))
    if missing_core_schema:
        gap_detail_parts.append("missing from core Product JSON-LD fields: " + _summarize_gap_list(missing_core_schema, cap=4))
    product_gap_detail = "; ".join(gap_detail_parts) or gap_labels

    parts: List[str] = []
    if example_queries or not assortment_mismatches:
        price_note = f" at INR {record.price:,.0f}" if record.price is not None else ""
        if top_comps:
            comp_phrase = ", ".join(top_comps)
            signal = "AI recommendation omission" if evidence_mode == "ai_recommendations" else "Omission context"
            comp_line = (
                f"{signal}: '{record.product_name}' in range{price_note} "
                f"for {intent_labels} queries{examples_clause}. "
                f"Target structured-data gaps: [{gap_labels}] ({product_gap_detail}). "
                f"The evaluated answers also named competitors ({comp_phrase})"
            )
            if reasons:
                comp_line += f" ({reasons[0]})"
            if cited_urls:
                comp_line += f" [Cited: {', '.join(cited_urls[:2])}]"
            parts.append(comp_line + ".")
        elif records_to_check:
            parts.append(
                f"{('AI recommendation omission' if evidence_mode == 'ai_recommendations' else 'Omission context')}: '{record.product_name}' in range{price_note} "
                f"was omitted across {len(records_to_check)} {intent_labels} queries{examples_clause} "
                f"while [{gap_labels}] ({product_gap_detail}) is missing from Schema.org Product JSON-LD."
            )
        else:
            parts.append(
                f"Page-level schema finding: on '{record.product_name}', publishing [{gap_labels}] "
                f"({product_gap_detail}) in Schema.org Product JSON-LD enables machine verification."
            )

    if assortment_mismatches:
        sample_q, _, sample_reason = assortment_mismatches[0]
        parts.append(
            f"Assortment / Price-Tier Mismatch ({len(assortment_mismatches)} omitted "
            f"{'query' if len(assortment_mismatches) == 1 else 'queries'}, e.g. \"{sample_q}\"): "
            f"{sample_reason}"
        )

    return " | ".join(parts)


def _dynamic_fallback_jsonld(record: EvidenceRecord) -> str:
    """Build a valid Schema.org Product patch dynamically from extracted attributes and gaps."""
    patch: Dict[str, Any] = {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": record.product_name,
    }
    if record.source_url:
        patch["url"] = record.source_url

    specs: Dict[str, Any] = dict(getattr(record, "extracted_specs", None) or {})
    if record.material and "material" not in specs:
        specs["material"] = record.material
    if record.cushioning_spec and "cushioning_spec" not in specs:
        specs["cushioning_spec"] = record.cushioning_spec

    gaps = list(record.structured_gaps or [])
    if "material" in specs or "material" in gaps:
        patch["material"] = specs.get("material") or "<SPECIFY_MATERIAL>"

    additional_props: List[Dict[str, str]] = []
    seen_prop_names: Set[str] = set()
    for attr in list(specs.keys()) + gaps:
        norm = attr.strip().lower()
        if norm in ("product_jsonld", "price", "name", "url", "material") or norm in seen_prop_names:
            continue
        seen_prop_names.add(norm)
        label = norm.replace("_", " ").title()
        value = specs.get(attr) or specs.get(norm) or f"<SPECIFY_{norm.upper()}>"
        additional_props.append(
            {
                "@type": "PropertyValue",
                "name": label,
                "value": str(value),
            }
        )
    if additional_props:
        patch["additionalProperty"] = additional_props

    if record.price is not None or "price" in gaps or "product_jsonld" in gaps:
        patch["offers"] = {
            "@type": "Offer",
            "price": str(record.price) if record.price is not None else "<SPECIFY_INR_PRICE>",
            "priceCurrency": "INR",
            "availability": "https://schema.org/InStock",
        }
    return json.dumps(patch, indent=2, ensure_ascii=False)


def _generate_jsonld_patches_via_gemini(
    records: Sequence[EvidenceRecord],
    category: str,
    api_keys: Sequence[str],
    cooldown_pool: Optional[KeyCooldownPool] = None,
) -> Dict[int, str]:
    if not records or not api_keys:
        return {}
    batch_items = []
    for idx, rec in enumerate(records):
        specs = dict(getattr(rec, "extracted_specs", None) or {})
        if rec.material and "material" not in specs:
            specs["material"] = rec.material
        if rec.cushioning_spec and "cushioning_spec" not in specs:
            specs["cushioning_spec"] = rec.cushioning_spec
        batch_items.append(
            {
                "index": idx,
                "product_name": rec.product_name,
                "url": rec.source_url,
                "price_inr": str(rec.price) if rec.price is not None else None,
                "extracted_specs": specs,
                "missing_jsonld_attributes": list(rec.structured_gaps or []),
            }
        )

    prompt = (
        f"You are a Schema.org technical SEO engineer auditing '{category or 'e-commerce'}' product pages.\n"
        f"For each item below, generate a valid, production-ready Schema.org `Product` JSON-LD snippet "
        f"that resolves every field in `missing_jsonld_attributes` using values from `extracted_specs` / `price_inr` "
        f"when available (or clear placeholders like `<SPECIFY_...>` when unextracted).\n"
        f"Use standard Schema.org properties (`@context`, `@type`, `name`, `url`, `offers`, `material`, `brand`, etc.) "
        f"and `additionalProperty` (`PropertyValue`) entries for category-specific specifications.\n\n"
        f"Products:\n{json.dumps(batch_items, ensure_ascii=False)}"
    )
    response = None
    last_error = None
    pool = cooldown_pool or KeyCooldownPool(api_keys)
    for _, api_key in pool.available_keys(scope="all"):
        try:
            client = genai.Client(api_key=api_key)
            response = client.models.generate_content(
                model="gemini-3.5-flash-lite",
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=_JsonLdPatchBatchSchema,
                    temperature=0.1,
                ),
            )
            break
        except Exception as exc:
            last_error = exc
            reason = pool.mark_failure(api_key, exc, scope="all")
            message = str(exc).lower()
            code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            if not reason and code not in (401, 403, 429, 503) and not any(
                marker in message for marker in ("resource_exhausted", "rate limit", "quota", "invalid api key")
            ):
                raise
            logger.warning("Gemini key could not generate schema patch; trying next configured key (%s).", exc)
    if response is None:
        if last_error:
            raise last_error
        return {}
    payload = json.loads(response.text)
    patches: Dict[int, str] = {}
    for item in payload.get("patches", []):
        if not isinstance(item, dict) or "index" not in item:
            continue
        raw_json = item.get("jsonld_patch_json") or ""
        try:
            parsed = json.loads(raw_json)
            if isinstance(parsed, dict) and parsed.get("@type"):
                patches[int(item["index"])] = json.dumps(parsed, indent=2, ensure_ascii=False)
        except (ValueError, TypeError):
            continue
    return patches


def diagnose(
    queries: Sequence[IntentQuery],
    visibility: Sequence[AIVisibilityRecord],
    evidence: Sequence[EvidenceRecord],
    category: str = "",
    expected_attributes: Sequence[str] = (),
    discovery_diagnostics: Optional[Dict[str, Any]] = None,
    product_target: int = 8,
    cooldown_pool: Optional[KeyCooldownPool] = None,
) -> List[Action]:
    query_by_id = {q.id: q for q in queries}
    synthesis = _synthesize_audit_context(
        queries, visibility, evidence, expected_attributes, discovery_diagnostics, product_target
    )
    grounded_omissions = [
        v for v in visibility
        if is_successful_evaluation(v)
        and is_search_grounded_evaluation(v)
        and not v.brand_mentioned
    ]
    model_preview_omissions = [
        v for v in visibility
        if is_successful_evaluation(v)
        and str(v.evaluator or "").lower().startswith("model_only:")
        and not v.brand_mentioned
    ]
    evidence_mode = "ai_recommendations" if (grounded_omissions or model_preview_omissions) else "unmeasured"
    omitted_records = grounded_omissions or model_preview_omissions
    official = [e for e in evidence if e.source_type == SourceType.OFFICIAL]

    patch_targets: List[EvidenceRecord] = []
    by_name = {_key(e.product_name): e for e in official if e.price is not None}
    for other in evidence:
        if other.source_type != SourceType.MARKETPLACE or other.price is None:
            continue
        match = by_name.get(_key(other.product_name))
        if match is not None and abs(match.price - other.price) > PRICE_TOLERANCE:
            patch_targets.append(match)
    for rec in official:
        if rec.structured_gaps and rec not in patch_targets:
            patch_targets.append(rec)

    ai_patches: Dict[int, str] = {}
    api_keys = configured_gemini_api_keys()
    if api_keys and patch_targets:
        try:
            ai_patches = _generate_jsonld_patches_via_gemini(patch_targets, category, api_keys, cooldown_pool=cooldown_pool)
        except Exception as exc:
            logger.warning("Gemini JSON-LD patch generation failed (%s); using dynamic builder.", exc)
    patch_by_id = {
        rec.id: ai_patches.get(idx) or _dynamic_fallback_jsonld(rec)
        for idx, rec in enumerate(patch_targets)
    }

    # Consolidate findings strictly into ONE fix per distinct root cause from VALID_ROOT_CAUSES.
    synthesis_note = (
        "Audit synthesis: {} official product pages".format(synthesis.product_count)
    )
    if synthesis.price_range_inr:
        low, high = synthesis.price_range_inr
        synthesis_note += "; audited price range INR {}–{}".format(f"{low:,.0f}", f"{high:,.0f}")
    if synthesis.visible_spec_counts:
        synthesis_note += "; visible quick-schema facts: " + ", ".join(
            "{} on {} page(s)".format(key, count)
            for key, count in sorted(synthesis.visible_spec_counts.items())
        )
    if synthesis.structured_spec_counts:
        synthesis_note += "; expected specs already structured: " + ", ".join(
            "{} on {} page(s)".format(key, count)
            for key, count in sorted(synthesis.structured_spec_counts.items())
        )
    if synthesis.missing_spec_counts:
        synthesis_note += "; content gaps: " + ", ".join(
            "{} on {} page(s)".format(key, count)
            for key, count in sorted(synthesis.missing_spec_counts.items())
        )
    if synthesis.visibility_mode != "unmeasured":
        mode_label = "AI recommendations"
        rate = round((synthesis.mention_rate or 0) * 100)
        synthesis_note += "; {} mentions {}/{} queries ({}%)".format(
            mode_label,
            round((synthesis.mention_rate or 0) * synthesis.evaluated_queries),
            synthesis.evaluated_queries,
            rate,
        )
        if synthesis.top_competitors:
            synthesis_note += "; competitors in omitted answers: " + ", ".join(synthesis.top_competitors)
        if synthesis.mention_rate is not None and synthesis.mention_rate < 0.2:
            synthesis_note += "; visibility strategy: clarify category use cases, verified differentiators, price tiers, and product coverage"
        elif synthesis.mention_rate is not None and synthesis.mention_rate >= 0.4:
            synthesis_note += "; visibility strategy: keep verified specifications consistent across products and reinforce intents with lower mention rates"
    if synthesis.intent_coverage:
        weakest = sorted(
            synthesis.intent_coverage.items(),
            key=lambda item: (item[1][0] / item[1][1], item[0]),
        )[:3]
        synthesis_note += "; intent coverage: " + ", ".join(
            "{} {}/{} mentions".format(name, counts[0], counts[1])
            for name, counts in weakest
        )
    if synthesis.catalog_is_thin:
        synthesis_note += "; catalog coverage is below target ({} of {} inspected)".format(
            synthesis.product_count, product_target
        )
        if synthesis.discovery_limited:
            synthesis_note += " and discovery diagnostics report a crawl limitation"

    cause_buckets: Dict[str, Dict[str, Any]] = {}

    def _bucket(cause: str) -> Dict[str, Any]:
        assert cause in VALID_ROOT_CAUSES
        return cause_buckets.setdefault(
            cause,
            {
                "tier": 0 if cause == "off-site gap" else 1 if cause == "markup gap" else 2 if cause in ("content gap", "unclear fit") else 3,
                "score": 0.0,
                "action_type": ActionType.PRICE_HARMONIZATION if cause == "off-site gap" else ActionType.SCHEMA_PATCH,
                "products": [],
                "product_ids": [],
                "query_ids": [],
                "example_queries": [],
                "evidence_ids": [],
                "gaps": [],
                "intents": set(),
                "matched_vis": {},
                "assort": {},
                "patch": None,
                "notes": [],
            },
        )

    def _add_unique(lst: List[Any], value: Any) -> None:
        if value is not None and value not in lst:
            lst.append(value)

    # 1. Off-site gaps: marketplace price conflicts + cited external winner pages
    for idx, other in enumerate(evidence):
        role = (other.structured_data or {}).get("page_role") if isinstance(getattr(other, "structured_data", None), dict) else None
        is_marketplace_conflict = (
            other.source_type == SourceType.MARKETPLACE
            and other.price is not None
            and _key(other.product_name) in by_name
            and abs(by_name[_key(other.product_name)].price - other.price) > PRICE_TOLERANCE
        )
        if is_marketplace_conflict:
            match = by_name[_key(other.product_name)]
            matched_intents, price_examples, matched_vis, assort = _match_omitted_queries_for_record(
                omitted_records, query_by_id, match, official, offset=idx, limit=2
            )
            b = _bucket("off-site gap")
            b["score"] += float(abs(match.price - other.price) / max(match.price, Decimal("1")))
            _add_unique(b["products"], match)
            _add_unique(b["product_ids"], str(match.id))
            _add_unique(b["evidence_ids"], str(match.id))
            _add_unique(b["evidence_ids"], str(other.id))
            b["intents"].update(matched_intents or ["price"])
            _add_unique(b["gaps"], "price")
            for qtext in price_examples:
                _add_unique(b["example_queries"], qtext)
            for vr in matched_vis:
                b["matched_vis"][str(vr.id or id(vr))] = vr
                _add_unique(b["query_ids"], str(vr.query_id))
            b["notes"].append(
                "Harmonise price for '{}': official INR {} vs external INR {} ({})".format(
                    match.product_name, match.price, other.price, other.source_url
                )
            )
            if not b["patch"] and patch_by_id.get(match.id):
                b["patch"] = patch_by_id[match.id]
        elif role == "winner_page":
            b = _bucket("off-site gap")
            b["score"] = max(b["score"], 0.8)
            _add_unique(b["evidence_ids"], str(other.id))
            b["notes"].append(f"Winner citation inspected ({other.source_url})")

    # 2. Product-level causes: unclear fit, markup gap, content gap, fetch_failed -> unexplained
    failed_records = [r for r in official if getattr(r, "fetch_status", "clear") == "fetch_failed"]
    inspectable_official = [r for r in official if getattr(r, "fetch_status", "clear") != "fetch_failed"]

    for idx, record in enumerate(inspectable_official):
        gaps = list(dict.fromkeys(record.structured_gaps or []))
        criteria_rows = [row for row in (getattr(record, "criteria_results", None) or []) if isinstance(row, dict)]
        unclear_criteria = [row["criterion"] for row in criteria_rows if row.get("status") == "unclear"]
        hidden_or_schema = [row["criterion"] for row in criteria_rows if row.get("status") in ("hidden", "schema_only")]
        missing_criteria = [row["criterion"] for row in criteria_rows if row.get("status") == "not_found"]
        present_in_text, missing_everywhere, missing_core_schema = _split_gap_availability(record, gaps)
        present_keys = {item.split("=", 1)[0] for item in present_in_text}
        missing_keys = set(missing_everywhere)

        matched_intents, examples, matched_vis, assort = _match_omitted_queries_for_record(
            omitted_records, query_by_id, record, inspectable_official, offset=idx, limit=3
        )
        matched_q_ids = [str(vr.query_id) for vr in matched_vis]

        if not gaps and not unclear_criteria and not hidden_or_schema and not missing_criteria:
            continue

        # Classify dominant cause(s) into the canonical 6 causes without splitting identical causes across cards
        causes_for_record: List[Tuple[str, List[str]]] = []
        markup_list = list(dict.fromkeys([g for g in gaps if g in present_keys or g in missing_core_schema or g == "product_jsonld"] + hidden_or_schema))
        content_list = list(dict.fromkeys([g for g in gaps if g in missing_keys] + missing_criteria))
        if markup_list:
            causes_for_record.append(("markup gap", markup_list))
        if unclear_criteria:
            causes_for_record.append(("unclear fit", unclear_criteria))
        if content_list:
            causes_for_record.append(("content gap", content_list))
        elif not causes_for_record and gaps:
            causes_for_record.append(("content gap" if missing_everywhere else "markup gap", gaps))

        for cause_name, cause_gaps in causes_for_record:
            b = _bucket(cause_name)
            b["score"] += float(max(len(matched_vis), 1)) + (0.1 * len(cause_gaps))
            _add_unique(b["products"], record)
            _add_unique(b["product_ids"], str(record.id))
            _add_unique(b["evidence_ids"], str(record.id))
            for qid in matched_q_ids:
                _add_unique(b["query_ids"], qid)
            for q in examples:
                _add_unique(b["example_queries"], q)
            b["intents"].update(matched_intents)
            for vr in matched_vis:
                b["matched_vis"][str(vr.id or id(vr))] = vr
            for item in assort:
                b["assort"][item[0]] = item
            for g in cause_gaps:
                _add_unique(b["gaps"], g)
            if not b["patch"] and patch_by_id.get(record.id):
                b["patch"] = patch_by_id[record.id]

        # Track omitted catalog/price-tier mismatches under catalog gap
        for item in assort:
            b = _bucket("catalog gap")
            b["score"] += 1.0
            _add_unique(b["products"], record)
            _add_unique(b["product_ids"], str(record.id))
            _add_unique(b["evidence_ids"], str(record.id))
            _add_unique(b["query_ids"], str(item[1]))
            b["assort"][item[0]] = item
            _add_unique(b["example_queries"], item[0])

    # 3. Thin catalog coverage -> catalog gap (skip generic message when zero pages were inspectable due to access failure)
    if synthesis.catalog_is_thin and (inspectable_official or not failed_records):
        crawl = (discovery_diagnostics or {}).get("static_crawl") or {}
        sitemap = (discovery_diagnostics or {}).get("sitemap") or {}
        robots = (discovery_diagnostics or {}).get("robots") or {}
        deferred = int(crawl.get("candidate_urls_deferred") or 0)
        candidates = int(sitemap.get("candidate_urls") or crawl.get("candidate_urls") or 0)
        details = "{} official product pages inspected against a target of {}".format(
            synthesis.product_count, product_target
        )
        if robots.get("status") in ("blocked", "blocked_or_unavailable"):
            details += "; site robots rules blocked crawling"
        elif deferred:
            details += "; {} candidate page(s) were deferred by the crawl limit".format(deferred)
        elif candidates:
            details += "; discovery surfaced {} candidate URL(s)".format(candidates)
        b = _bucket("catalog gap")
        b["score"] += 0.6
        b["notes"].append(details)

    # 4. Unexplained omissions or fetch_failed pages -> unexplained
    covered_query_ids = {qid for b in cause_buckets.values() for qid in b["query_ids"]}
    uncovered_omissions = [v for v in omitted_records if str(v.query_id) not in covered_query_ids]
    if failed_records or (uncovered_omissions and not cause_buckets):
        b = _bucket("unexplained")
        b["score"] += 0.5 + 0.3 * len(uncovered_omissions)
        for rec in failed_records:
            _add_unique(b["products"], rec)
            _add_unique(b["product_ids"], str(rec.id))
            _add_unique(b["evidence_ids"], str(rec.id))
            b["notes"].append(f"Fetch failed for {rec.source_url}")
        for v in uncovered_omissions:
            _add_unique(b["query_ids"], str(v.query_id))
            q = query_by_id.get(v.query_id)
            if q:
                _add_unique(b["example_queries"], q.query_text)
            b["matched_vis"][str(v.id or id(v))] = v

    # Fallback: fill example_queries on primary buckets if none matched yet
    for b in cause_buckets.values():
        if not b["example_queries"] and not b["assort"]:
            for omission in omitted_records:
                q = query_by_id.get(omission.query_id)
                if q:
                    _add_unique(b["example_queries"], q.query_text)
                    _add_unique(b["query_ids"], str(q.id))
                if len(b["example_queries"]) >= 2:
                    break

    # Prioritize distinct lead example queries across root-cause buckets so cards never mirror the same question
    assigned_lead_queries: Set[str] = set()
    for _, b in sorted(cause_buckets.items(), key=lambda kv: (kv[1]["tier"], -kv[1]["score"])):
        if b["example_queries"]:
            unused = [q for q in b["example_queries"] if q.lower() not in assigned_lead_queries]
            if unused:
                used = [q for q in b["example_queries"] if q.lower() in assigned_lead_queries]
                b["example_queries"] = unused + used
            assigned_lead_queries.add(b["example_queries"][0].lower())

    collection_urls = [
        str(r.source_url)
        for r in official
        if isinstance(getattr(r, "structured_data", None), dict)
        and r.structured_data.get("page_role") == "official_collection"
        and getattr(r, "source_url", None)
    ]

    # Build exactly ONE Action per cause
    ranked = []
    for cause_name, b in cause_buckets.items():
        products: List[EvidenceRecord] = b["products"]
        primary_record = products[0] if products else None
        gaps = b["gaps"]
        example_queries = b["example_queries"][:4]
        matched_vis = list(b["matched_vis"].values())
        matched_intents = sorted(b["intents"])
        assort = list(b["assort"].values())
        intent_list = ", ".join(matched_intents) if matched_intents else "shopper"
        provenance = "AI recommendations" if evidence_mode == "ai_recommendations" else "visibility not measured"
        provenance_tag = (
            "AI recommendation omission"
            if evidence_mode == "ai_recommendations"
            else "Page-level check"
        )
        affected_names = _summarize_gap_list([member.product_name for member in products], cap=5) or "catalog"
        store_wide = len(products) > 1
        group_marker = "[Store-wide template root cause] " if store_wide else ""
        gap_str = _summarize_gap_list(gaps, cap=4) or cause_name

        if cause_name == "off-site gap":
            note_text = "; ".join(b["notes"][:2]) or "Resolve external competitor & marketplace price/citation mismatches"
            text = f"[{cause_name}] [{provenance_tag}] {note_text}."
        elif cause_name == "catalog gap":
            note_text = "; ".join(b["notes"][:2])
            col_hint = f" ({len(collection_urls)} collection page(s) inspected)" if collection_urls else ""
            if assort:
                sample_q, _, sample_reason = assort[0]
                text = f"[{cause_name}] [Catalog / Price-Tier / Assortment Mismatch] Omitted query \"{sample_q}\" reflects a catalog fit issue ({sample_reason}){col_hint}."
            else:
                text = f"[{cause_name}] [Catalog coverage] {note_text or 'Expand discoverable category inventory'}{col_hint}."
        elif cause_name == "markup gap":
            valued_gaps = []
            for g in gaps[:4]:
                spec_val = None
                for p in products:
                    spec_val = (p.extracted_specs or {}).get(g) or (p.material if g == "material" else p.cushioning_spec if g == "cushioning_spec" else None)
                    if spec_val:
                        break
                valued_gaps.append(f'{g}="{spec_val}"' if spec_val else g)
            if len(gaps) > 4:
                valued_gaps.append(f"+{len(gaps) - 4} more")
            valued_str = ", ".join(valued_gaps) if valued_gaps else gap_str
            tailored = "add missing Product JSON-LD block" if "product_jsonld" in gaps else f"promote verified page facts into structured data ({valued_str})"
            if example_queries:
                examples_str = " and ".join(f'"{q}"' for q in example_queries[:2])
                text = (
                    f"{group_marker}[{cause_name}] [Quick Schema Win] [{provenance_tag}] "
                    f"For {'these products' if store_wide else repr(affected_names)}: {tailored} "
                    f"alongside {provenance} omissions in {intent_list} queries such as {examples_str}."
                )
            else:
                text = (
                    f"{group_marker}[{cause_name}] [Quick Schema Win] [Page-level schema finding] "
                    f"For {'these products' if store_wide else repr(affected_names)}: {tailored}. Visibility was not used to infer impact."
                )
        elif cause_name == "unclear fit":
            tailored = f"clarify ambiguous specifications ({gap_str}) with concrete values on official PDPs"
            text = f"{group_marker}[{cause_name}] [{provenance_tag}] For {'these products' if store_wide else repr(affected_names)}: {tailored}."
        elif cause_name == "content gap":
            tailored = f"publish confirmed page content for [{gap_str}] before adding structured data"
            if example_queries:
                examples_str = " and ".join(f'"{q}"' for q in example_queries[:2])
                text = (
                    f"{group_marker}[{cause_name}] [Content & Intent Gap] [{provenance_tag}] "
                    f"For {'these products' if store_wide else repr(affected_names)}: {tailored} "
                    f"alongside {provenance} omissions in {intent_list} queries such as {examples_str}."
                )
            else:
                text = f"{group_marker}[{cause_name}] [Content & Intent Gap] For {'these products' if store_wide else repr(affected_names)}: {tailored}."
        else:
            note_text = "; ".join(b["notes"][:2]) or "Audit omission signals or re-run search-grounded checks"
            text = f"[{cause_name}] [{provenance_tag}] {note_text}."

        if store_wide and cause_name not in ("catalog gap", "off-site gap"):
            text += " Affected product pages: " + affected_names + "."

        if primary_record is not None:
            summary = _competitor_summary(
                primary_record,
                matched_vis,
                omitted_records,
                matched_intents,
                gaps,
                example_queries=example_queries,
                assortment_mismatches=assort,
                evidence_mode=evidence_mode,
            )
            summary = (summary + " | " if summary else "") + synthesis_note
        else:
            summary = synthesis_note

        eval_weight = min(1.0, len(matched_vis) / 3.0) if matched_vis else 0.35
        conf = round(min(0.95, max(0.35, 0.45 + 0.45 * eval_weight)), 2)
        if evidence_mode == "model_preview":
            conf = round(min(conf, 0.72), 2)
        elif evidence_mode == "unmeasured" or cause_name == "unexplained":
            conf = round(min(conf, 0.5), 2)

        ranked.append((
            b["tier"],
            b["score"],
            b["action_type"],
            text,
            primary_record.id if primary_record else None,
            summary,
            b["patch"],
            cause_name,
            b["product_ids"],
            b["query_ids"],
            b["evidence_ids"],
            conf,
        ))

    ranked.sort(key=lambda item: (item[0], -item[1], item[3]))
    max_score = max((float(item[1]) for item in ranked), default=1.0) or 1.0
    actions: List[Action] = []
    for position, (_, score, kind, text, evidence_id, summary, patch, cause_name, product_ids, query_ids, evidence_ids, conf) in enumerate(
        ranked[:MAX_ACTIONS], start=1
    ):
        effort = _EFFORT_BY_CAUSE.get(cause_name, "medium")
        trade_off = _TRADE_OFF_BY_CAUSE.get(cause_name, "")
        follow_up = _FOLLOWUP_BY_CAUSE.get(cause_name, _FOLLOWUP_BY_CAUSE["unexplained"])
        actions.append(Action(
            action_type=kind,
            description=text,
            priority=position,
            linked_evidence_id=evidence_id,
            competitor_gap_summary=summary,
            jsonld_patch=patch,
            impact_score=round(5.0 * float(score) / max_score, 1),
            effort=effort,
            validation_step=follow_up,
            root_cause=cause_name,
            affected_product_ids=list(product_ids),
            affected_query_ids=list(query_ids),
            evidence_ids=list(evidence_ids),
            confidence=conf,
            trade_off=trade_off,
            follow_up_measure=follow_up,
        ))
    return actions


def request_followup_urls(
    queries: Sequence[IntentQuery],
    visibility: Sequence[AIVisibilityRecord],
    evidence: Sequence[EvidenceRecord],
    max_urls: int = 2,
) -> Tuple[List[str], List[str]]:
    """Return up to `max_urls` cited winner or collection URLs not yet inspected in `evidence`."""
    inspected = {str(e.source_url).rstrip("/").lower() for e in evidence if getattr(e, "source_url", None)}
    candidate_winner_urls: List[str] = []
    extra_criteria: List[str] = []
    for row in visibility:
        if not is_successful_evaluation(row) or row.brand_mentioned:
            continue
        for c in getattr(row, "criteria", None) or ():
            c_str = str(c).strip().lower()
            if c_str and c_str not in extra_criteria:
                extra_criteria.append(c_str)
        for url in getattr(row, "cited_urls", None) or ():
            clean = str(url).strip()
            if clean.startswith(("https://", "http://")) and clean.rstrip("/").lower() not in inspected:
                if clean not in candidate_winner_urls:
                    candidate_winner_urls.append(clean)
        for winner in getattr(row, "winners", None) or ():
            if isinstance(winner, dict) and isinstance(winner.get("url"), str):
                clean = winner["url"].strip()
                if clean.startswith(("https://", "http://")) and clean.rstrip("/").lower() not in inspected:
                    if clean not in candidate_winner_urls:
                        candidate_winner_urls.append(clean)
    return candidate_winner_urls[:max_urls], extra_criteria[:6]


def simulate_replay(
    queries: Sequence[IntentQuery],
    visibility: Sequence[AIVisibilityRecord],
    evidence: Sequence[EvidenceRecord],
    target_cause: Optional[str] = None,
    category: str = "",
    expected_attributes: Sequence[str] = (),
    discovery_diagnostics: Optional[Dict[str, Any]] = None,
    product_target: int = 8,
) -> Dict[str, Any]:
    """Compare before/after diagnostic readiness and eligible query recommendations as a simulation."""
    before_actions = diagnose(
        queries, visibility, evidence,
        category=category, expected_attributes=expected_attributes,
        discovery_diagnostics=discovery_diagnostics, product_target=product_target,
    )
    cause = target_cause if target_cause in VALID_ROOT_CAUSES else (
        before_actions[0].root_cause if before_actions else "markup gap"
    )

    simulated_evidence: List[EvidenceRecord] = []
    for rec in evidence:
        gaps = list(rec.structured_gaps or [])
        specs = dict(rec.extracted_specs or {})
        labels = dict(rec.schema_audit_labels or {})
        criteria_rows = [dict(r) for r in (getattr(rec, "criteria_results", None) or []) if isinstance(r, dict)]
        price = rec.price
        visible_text = rec.visible_text or ""

        if rec.source_type == SourceType.OFFICIAL:
            if cause == "markup gap":
                new_gaps = []
                for g in gaps:
                    lbl = str(labels.get(g, "")).lower()
                    if g in ("product_jsonld", "name", "url") or "present" in lbl or specs.get(g):
                        specs.setdefault(g, f"Verified {g.replace('_', ' ')}")
                        labels.pop(g, None)
                    else:
                        new_gaps.append(g)
                gaps = new_gaps
                for r in criteria_rows:
                    if r.get("status") in ("hidden", "schema_only"):
                        r["status"] = "clear"
            elif cause in ("content gap", "unclear fit"):
                for g in list(gaps):
                    specs.setdefault(g, f"Simulated verified {g.replace('_', ' ')}")
                    labels.pop(g, None)
                gaps = []
                for r in criteria_rows:
                    if r.get("status") in ("unclear", "not_found"):
                        r["status"] = "clear"
                        r["visible_value"] = specs.get(r["criterion"]) or "Simulated verified spec"
            elif cause == "off-site gap":
                # Harmonise off-site pricing conflicts in simulation
                pass

        sim_rec = EvidenceRecord(
            id=rec.id,
            investigation_id=getattr(rec, "investigation_id", None),
            source_type=rec.source_type,
            source_url=rec.source_url,
            product_name=rec.product_name,
            price=price,
            material=rec.material or ("Simulated material" if cause in ("content gap", "unclear fit") else None),
            cushioning_spec=rec.cushioning_spec,
            freshness_date=rec.freshness_date,
            structured_gaps=gaps,
            extracted_specs=specs,
            schema_audit_labels=labels,
            evidence_method=rec.evidence_method,
            confidence=rec.confidence,
            visible_text=visible_text,
            hidden_text="" if cause == "markup gap" else (rec.hidden_text or ""),
            structured_data=dict(rec.structured_data or {}),
            criteria_results=criteria_rows,
            fetch_status="clear" if cause in ("content gap", "markup gap", "unclear fit") else getattr(rec, "fetch_status", "clear"),
        )
        simulated_evidence.append(sim_rec)

    if cause == "off-site gap":
        # Remove simulated price differences on marketplace rows
        official_prices = {_key(r.product_name): r.price for r in simulated_evidence if r.source_type == SourceType.OFFICIAL and r.price is not None}
        for rec in simulated_evidence:
            if rec.source_type == SourceType.MARKETPLACE and _key(rec.product_name) in official_prices:
                rec.price = official_prices[_key(rec.product_name)]

    sim_diag = dict(discovery_diagnostics or {})
    sim_target = len([r for r in simulated_evidence if r.source_type == SourceType.OFFICIAL]) if cause == "catalog gap" else product_target

    after_actions = diagnose(
        queries, visibility, simulated_evidence,
        category=category, expected_attributes=expected_attributes,
        discovery_diagnostics=sim_diag, product_target=max(1, sim_target),
    )

    before_causes = [a.root_cause for a in before_actions]
    after_causes = [a.root_cause for a in after_actions]
    resolved = [c for c in before_causes if c not in after_causes]

    target_action = next((a for a in before_actions if a.root_cause == cause), before_actions[0] if before_actions else None)
    affected_qids = set(target_action.affected_query_ids if target_action else [])
    query_comparisons = []
    before_ready = 0
    after_ready = 0
    for q in queries:
        has_gap = str(q.id) in affected_qids or (cause in before_causes and bool(q.criteria))
        b_status = "at_risk" if has_gap else "supported"
        a_status = "ready_after_fix" if (cause in resolved or str(q.id) in affected_qids) else b_status
        if b_status == "supported":
            before_ready += 1
        if a_status in ("supported", "ready_after_fix"):
            after_ready += 1
        query_comparisons.append({
            "query_id": str(q.id),
            "query_text": q.query_text,
            "intent_type": str(getattr(q.intent_type, "value", q.intent_type)),
            "before_status": b_status,
            "after_status": a_status,
        })

    return {
        "is_simulation": True,
        "label": "Simulation · projected before/after comparison if fix is applied (no live AI search call)",
        "fix_cause": cause,
        "before_causes": before_causes,
        "after_causes": after_causes,
        "resolved_causes": resolved,
        "before_supported_queries": before_ready,
        "after_supported_queries": after_ready,
        "total_queries": len(queries),
        "projected_readiness_gain": max(0, after_ready - before_ready),
        "query_comparisons": query_comparisons,
    }
