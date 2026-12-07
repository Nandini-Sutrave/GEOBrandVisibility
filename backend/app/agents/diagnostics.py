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
from dataclasses import dataclass
from decimal import Decimal
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple

from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.config import configured_gemini_api_keys
from app.agents.visibility import is_search_grounded_evaluation, is_successful_evaluation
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


def _split_gap_availability(record: EvidenceRecord, gaps: Sequence[str]) -> Tuple[List[str], List[str]]:
    specs = _record_specs(record)
    present_in_text: List[str] = []
    missing_everywhere: List[str] = []
    for gap in gaps:
        if gap == "product_jsonld":
            continue
        if gap == "price":
            if record.price is not None:
                present_in_text.append(f"price=INR {record.price:,.0f}")
            else:
                missing_everywhere.append("price")
            continue
        val = specs.get(gap.lower())
        if val:
            present_in_text.append(f'{gap}="{val}"')
        else:
            missing_everywhere.append(gap)
    return present_in_text, missing_everywhere


def _competitor_summary(
    record: EvidenceRecord,
    matched_omitted: Sequence[AIVisibilityRecord],
    all_omitted: Sequence[AIVisibilityRecord],
    matched_intents: Sequence[str],
    gaps: Sequence[str],
    example_queries: Sequence[str] = (),
    assortment_mismatches: Sequence[Tuple[str, str, str]] = (),
) -> str:
    records_to_check = list(matched_omitted) or list(all_omitted)
    cited_records = [rec for rec in records_to_check if getattr(rec, "cited_urls", None)]
    comp_counts: Counter = Counter()
    reasons: List[str] = []
    cited_urls: List[str] = []
    seen_reasons = set()
    seen_urls = set()

    for rec in cited_records:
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

    intent_labels = ", ".join(matched_intents) if matched_intents else "consumer search"
    gap_labels = ", ".join(gaps) if gaps else "structured attributes"
    top_comps = [name for name, _ in comp_counts.most_common(4)]
    examples_clause = (
        " (e.g., {})".format(", ".join(f'"{q}"' for q in example_queries))
        if example_queries
        else ""
    )

    published_props = [g.replace("_", " ") for g in gaps if g != "product_jsonld"]
    if "product_jsonld" in gaps and not published_props:
        published_props = ["Schema.org Product attributes", "INR Offer pricing"]
    published_str = ", ".join(published_props) if published_props else "structured product specifications"
    present_in_text, missing_everywhere = _split_gap_availability(record, gaps)
    gap_detail_parts = []
    if present_in_text:
        gap_detail_parts.append("present in page text but missing from JSON-LD: " + ", ".join(present_in_text))
    if missing_everywhere:
        gap_detail_parts.append("absent everywhere: " + ", ".join(missing_everywhere))
    product_gap_detail = "; ".join(gap_detail_parts) or gap_labels

    parts: List[str] = []
    if example_queries or not assortment_mismatches:
        price_note = f" at INR {record.price:,.0f}" if record.price is not None else ""
        if top_comps:
            comp_phrase = ", ".join(top_comps)
            comp_line = (
                f"Grounded omission signal: '{record.product_name}' in range{price_note} "
                f"for {intent_labels} queries{examples_clause}. "
                f"Side-by-side: Target omitted [{gap_labels}] ({product_gap_detail}) in Schema.org Product JSON-LD vs. "
                f"Winning competitors ({comp_phrase}) published {published_str}"
            )
            if reasons:
                comp_line += f" ({reasons[0]})"
            if cited_urls:
                comp_line += f" [Cited: {', '.join(cited_urls[:2])}]"
            parts.append(comp_line + ".")
        elif records_to_check:
            parts.append(
                f"Grounded omission signal: '{record.product_name}' in range{price_note} "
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
        if norm in ("product_jsonld", "price", "material") or norm in seen_prop_names:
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
    for api_key in api_keys:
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
            message = str(exc).lower()
            code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
            if code not in (401, 403, 429, 503) and not any(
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
) -> List[Action]:
    query_by_id = {q.id: q for q in queries}
    simulated = any(v.evaluator == "simulated" for v in visibility)
    # Only successful, Search-grounded omissions can support a visibility-based diagnosis.
    omitted_records = [
        v for v in visibility
        if is_successful_evaluation(v)
        and is_search_grounded_evaluation(v)
        and not v.brand_mentioned
    ]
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
            ai_patches = _generate_jsonld_patches_via_gemini(patch_targets, category, api_keys)
        except Exception as exc:
            logger.warning("Gemini JSON-LD patch generation failed (%s); using dynamic builder.", exc)
    patch_by_id = {
        rec.id: ai_patches.get(idx) or _dynamic_fallback_jsonld(rec)
        for idx, rec in enumerate(patch_targets)
    }

    ranked = []

    # 1. Price mismatches between official store and marketplaces (Tier 0)
    for idx, other in enumerate(evidence):
        if other.source_type != SourceType.MARKETPLACE or other.price is None:
            continue
        match = by_name.get(_key(other.product_name))
        if match is None or abs(match.price - other.price) <= PRICE_TOLERANCE:
            continue
        matched_intents, price_examples, matched_vis, assort = _match_omitted_queries_for_record(
            omitted_records, query_by_id, match, official, offset=idx, limit=2
        )
        text = "Harmonise price for '{}': official INR {} vs marketplace INR {} ({}).".format(
            match.product_name, match.price, other.price, other.source_url
        )
        if price_examples:
            text += " Resolving this conflict addresses omitted price queries such as {}.".format(
                " and ".join(f'"{q}"' for q in price_examples)
            )
        summary = _competitor_summary(
            match,
            matched_vis,
            omitted_records,
            matched_intents or ["price"],
            ["price"],
            example_queries=price_examples,
            assortment_mismatches=assort,
        )
        score = abs(match.price - other.price) / match.price
        ranked.append(
            (0, score, ActionType.PRICE_HARMONIZATION, text, match.id, summary, patch_by_id.get(match.id))
        )

    # 2. Structural Schema Gaps & Root-Cause Classification (Tier 1)
    for idx, record in enumerate(official):
        gaps = list(record.structured_gaps or [])
        if not gaps:
            continue

        matched_intents, example_queries, matched_vis, assort = _match_omitted_queries_for_record(
            omitted_records, query_by_id, record, official, offset=idx, limit=2
        )
        score = float(max(len(matched_vis), 1)) + (0.1 * len(gaps))
        intent_list = ", ".join(matched_intents) if matched_intents else "search"
        gap_list = ", ".join(gaps)
        present_in_text, missing_everywhere = _split_gap_availability(record, gaps)
        action_parts: List[str] = []
        if "product_jsonld" in gaps:
            action_parts.append("add missing Product JSON-LD block")
        if present_in_text:
            action_parts.append(
                "promote extracted page specs into JSON-LD (" + ", ".join(present_in_text) + ")"
            )
        if missing_everywhere:
            action_parts.append(
                "supply missing [" + ", ".join(missing_everywhere) + "] attributes"
            )
        tailored_fix = "; ".join(action_parts) or f"add [{gap_list}] to JSON-LD"

        if example_queries:
            examples_str = " and ".join(f'"{q}"' for q in example_queries)
            text = (
                f"[Grounded omission signal / schema opportunity] For '{record.product_name}': {tailored_fix} "
                f"alongside grounded omissions in {intent_list} queries such as {examples_str}"
                f"{' (simulated evaluation context)' if simulated else ''}."
            )
        elif assort:
            sample_q, _, sample_reason = assort[0]
            text = (
                f"[Assortment / Price-Tier Mismatch] Omitted query \"{sample_q}\" reflects a catalog assortment gap "
                f"({sample_reason}) rather than a schema bug; for '{record.product_name}', {tailored_fix}."
            )
        else:
            text = (
                f"[Page-level schema finding] For '{record.product_name}': {tailored_fix}. "
                "Visibility was not used to infer impact."
            )

        summary = _competitor_summary(
            record,
            matched_vis,
            omitted_records,
            matched_intents,
            gaps,
            example_queries=example_queries,
            assortment_mismatches=assort,
        )
        ranked.append(
            (1, score, ActionType.SCHEMA_PATCH, text, record.id, summary, patch_by_id.get(record.id))
        )

    ranked.sort(key=lambda item: (item[0], -item[1], item[3]))
    max_score = max((float(item[1]) for item in ranked), default=1.0) or 1.0
    actions: List[Action] = []
    for position, (_, score, kind, text, evidence_id, summary, patch) in enumerate(
        ranked[:MAX_ACTIONS], start=1
    ):
        effort = "medium" if kind == ActionType.PRICE_HARMONIZATION else "low"
        validation = (
            "Confirm the official and marketplace prices agree, then rerun affected price queries."
            if kind == ActionType.PRICE_HARMONIZATION
            else "Validate the JSON-LD on the linked product URL, then rerun the schema audit."
        )
        actions.append(Action(
            kind, text, position, evidence_id, summary, patch,
            impact_score=round(5.0 * float(score) / max_score, 1),
            effort=effort,
            validation_step=validation,
        ))
    return actions
