"""Reusable offline fixture dataset & replay evaluator for bulk (50-100+) query testing."""
import json
import uuid
from datetime import date
from decimal import Decimal
from typing import Any, Dict, List, Optional, Sequence, Tuple

from app.agents.visibility import Evaluation
from app.models import EvidenceRecord, IntentQuery
from app.services.deadline import Deadline

SEED_QUERY_EVALUATIONS: List[Dict[str, Any]] = [
    {
        "category": "running shoes",
        "intent_type": "price_value",
        "query_template": "best running shoes under ₹1,500 in India",
        "criteria": ["price", "breathable_mesh", "eva_midsole"],
        "constraints": {"max_price": 1500},
        "price_band": {"label": "budget", "currency": "INR", "min": 999, "max": 1500},
        "brand_mentioned": True,
        "serp_rank": 2,
        "competitors": ["Puma", "Sparx"],
        "reason": "Campus offers lightweight mesh runners priced under ₹1,500 with EVA cushioning.",
        "quoted_sentence": "Best budget pick under ₹1,500: lightweight mesh upper with responsive EVA sole.",
        "cited_urls": ["https://www.campusshoes.com/products/stride-budget"],
        "mode": "search_grounded",
    },
    {
        "category": "running shoes",
        "intent_type": "specs_performance",
        "query_template": "lightweight marathon training shoes with high rebound foam under ₹4,000",
        "criteria": ["cushioning_spec", "weight_grams", "drop_mm"],
        "constraints": {"max_price": 4000},
        "price_band": {"label": "mid_range", "currency": "INR", "min": 2000, "max": 4000},
        "brand_mentioned": False,
        "serp_rank": None,
        "competitors": ["Nike", "Asics", "Puma"],
        "reason": "Nike Pegasus and Asics Gel-Cumulus publish midsole foam density and heel-to-toe drop metrics.",
        "quoted_sentence": "Asics and Nike list explicit NITRO/ZoomX foam specs and drop height on product pages.",
        "cited_urls": ["https://www.amazon.in/dp/asics-sample"],
        "mode": "search_grounded",
    },
    {
        "category": "sneakers",
        "intent_type": "use_case",
        "query_template": "breathable everyday walking sneakers for humid commute in India",
        "criteria": ["upper_material", "insole_comfort", "washable"],
        "constraints": {"use_case": "daily_commute"},
        "price_band": {"label": "mid_range", "currency": "INR", "min": 1800, "max": 3500},
        "brand_mentioned": True,
        "serp_rank": 1,
        "competitors": ["Skechers", "Adidas"],
        "reason": "Neeman's breathable merino-cotton knit sneakers prevent sweat buildup during long commutes.",
        "quoted_sentence": "Breathable knit construction and cushioned arch insole suit humid Indian commutes.",
        "cited_urls": ["https://neemans.com/products/commute-knit"],
        "mode": "search_grounded",
    },
    {
        "category": "wireless earbuds",
        "intent_type": "specs_performance",
        "query_template": "ANC wireless earbuds with 40 hour battery life under ₹3,000",
        "criteria": ["battery_life", "noise_cancellation", "water_resistance"],
        "constraints": {"max_price": 3000},
        "price_band": {"label": "mid_range", "currency": "INR", "min": 1500, "max": 3000},
        "brand_mentioned": False,
        "serp_rank": None,
        "competitors": ["Sony", "OnePlus", "Realme"],
        "reason": "OnePlus Nord Buds and Realme Buds Air highlight hybrid 42dB ANC ratings and IP55 specs clearly.",
        "quoted_sentence": "Published 42dB active noise cancellation and 44-hour case playback led recommendations.",
        "cited_urls": ["https://www.amazon.in/dp/oneplus-anc"],
        "mode": "search_grounded",
    },
    {
        "category": "running shoes",
        "intent_type": "comparison",
        "query_template": "cushioned daily trainer shoes vs budget gym shoes under ₹2,500",
        "criteria": ["cushioning_spec", "outsole_grip", "warranty"],
        "constraints": {"max_price": 2500},
        "price_band": {"label": "budget", "currency": "INR", "min": 1200, "max": 2500},
        "brand_mentioned": False,
        "serp_rank": None,
        "competitors": ["Puma", "Reebok", "Decathlon Kalenji"],
        "reason": "Decathlon Kalenji and Puma state outsole abrasion durability and 2-year warranty clearly.",
        "quoted_sentence": "Clear warranty duration and rubber grip tread details helped Puma and Decathlon stand out.",
        "cited_urls": ["https://www.decathlon.in/p/kalenji-sample"],
        "mode": "model_only",
    },
    {
        "category": "hiking boots",
        "intent_type": "discovery",
        "query_template": "waterproof ankle support trekking boots for monsoon trails in India",
        "criteria": ["waterproof_membrane", "ankle_support", "outsole_grip"],
        "constraints": {"use_case": "monsoon_trek"},
        "price_band": {"label": "premium", "currency": "INR", "min": 4500, "max": 8999},
        "brand_mentioned": False,
        "serp_rank": None,
        "competitors": ["Woodland", "Quechua", "Columbia"],
        "reason": "Columbia and Quechua publish seam-sealed waterproof membrane test ratings on PDPs.",
        "quoted_sentence": "Verified waterproof rating and Vibram-grade lug outsole drove outdoor boot rankings.",
        "cited_urls": ["https://www.amazon.in/dp/columbia-boot"],
        "mode": "search_grounded",
    },
]

_PRICE_MODIFIERS = (
    "for beginners",
    "with flat feet",
    "for office commute",
    "with high arch support",
    "for monsoon weather",
    "with slip resistant sole",
    "for wide feet",
    "for long standing hours",
    "for summer heat",
    "with washable upper",
)


class FixtureReplayEvaluator:
    """Zero-network evaluator replaying fixture evaluations across 50-100+ queries in ms."""

    name = "fixture:offline-replay"

    def __init__(
        self,
        brand_name: str = "Campus",
        runs_per_mode: int = 1,
        include_both_modes: bool = True,
        model_name: str = "gemini-3.5-flash-lite",
    ) -> None:
        self._brand_name = brand_name
        self.runs_per_mode = max(1, int(runs_per_mode))
        self.include_both_modes = include_both_modes
        self.model_name = model_name
        self._by_query_text: Dict[str, Dict[str, Any]] = {}

    def register_seed(self, query_text: str, seed: Dict[str, Any]) -> None:
        self._by_query_text[query_text] = seed

    def _seed_for(self, query_text: str, index: int = 0) -> Dict[str, Any]:
        if query_text in self._by_query_text:
            return self._by_query_text[query_text]
        return SEED_QUERY_EVALUATIONS[index % len(SEED_QUERY_EVALUATIONS)]

    def _to_evaluation(
        self, brand: str, query_text: str, seed: Dict[str, Any], mode: str, run_index: int
    ) -> Evaluation:
        mentioned = bool(seed["brand_mentioned"])
        rank = seed["serp_rank"] if mentioned else None
        competitors = list(seed["competitors"])
        recommended = ([brand] + competitors) if mentioned and rank == 1 else (
            competitors[: (rank - 1)] + [brand] + competitors[(rank - 1) :] if mentioned and rank else competitors
        )
        prefix = "search_grounded" if mode == "search_grounded" else "model_only"
        cited = list(seed["cited_urls"]) if mode == "search_grounded" else []
        winners = [
            {
                "brand": item,
                "rank": idx,
                "reason": seed["reason"],
                "url": cited[0] if cited else None,
            }
            for idx, item in enumerate(recommended[:4], start=1)
        ]
        snippet = (
            f"{brand} is recommended alongside {', '.join(competitors[:2])}: {seed['reason']}"
            if mentioned
            else f"{', '.join(competitors[:2])} recommended instead of {brand}: {seed['reason']}"
        )
        raw = json.dumps(
            {
                "query": query_text,
                "recommended_brands": recommended[:4],
                "recommendation_snippet": snippet,
                "criteria": seed["criteria"],
            },
            ensure_ascii=False,
        )
        return Evaluation(
            llm_output_snippet=snippet,
            brand_mentioned=mentioned,
            serp_rank=rank,
            competitors_mentioned=competitors,
            omission_reason=None if mentioned else seed["reason"],
            cited_urls=cited,
            confidence=0.9 if mode == "search_grounded" else 0.65,
            evaluator=f"{prefix}:{self.model_name}"[:40],
            run_index=run_index,
            evaluation_mode=mode,
            raw_answer=raw,
            criteria=list(seed["criteria"]),
            winners=winners,
            quoted_sentences=[seed["quoted_sentence"]],
        )

    def evaluate(self, brand: str, query: str) -> Evaluation:
        seed = self._seed_for(query)
        return self._to_evaluation(brand, query, seed, mode="search_grounded", run_index=1)

    def evaluate_batch(
        self, brand: str, queries: Sequence[Any], deadline: Optional[Deadline] = None
    ) -> List[Tuple[Any, Optional[Evaluation]]]:
        modes = ("search_grounded", "model_only") if self.include_both_modes else ("search_grounded",)
        results: List[Tuple[Any, Optional[Evaluation]]] = []
        for idx, q in enumerate(queries):
            if deadline is not None:
                deadline.check()
            seed = self._seed_for(q.query_text, index=idx)
            for mode in modes:
                for run_idx in range(1, self.runs_per_mode + 1):
                    results.append(
                        (q, self._to_evaluation(brand, q.query_text, seed, mode=mode, run_index=run_idx))
                    )
        return results


def build_bulk_query_dataset(
    total_queries: int = 100,
    brand_name: str = "Campus",
    runs_per_mode: int = 1,
) -> Tuple[List[IntentQuery], List[EvidenceRecord], FixtureReplayEvaluator]:
    """Expand seed queries & product catalog cleanly to simulate 50-100+ queries offline."""
    evaluator = FixtureReplayEvaluator(brand_name=brand_name, runs_per_mode=runs_per_mode)
    inv_id = uuid.uuid4()
    queries: List[IntentQuery] = []
    for idx in range(total_queries):
        seed = SEED_QUERY_EVALUATIONS[idx % len(SEED_QUERY_EVALUATIONS)]
        variant_num = idx // len(SEED_QUERY_EVALUATIONS)
        suffix = _PRICE_MODIFIERS[variant_num % len(_PRICE_MODIFIERS)]
        cycle_tag = f" ({variant_num + 1})" if variant_num >= len(_PRICE_MODIFIERS) else ""
        query_text = (
            seed["query_template"]
            if variant_num == 0
            else f"{seed['query_template']} {suffix}{cycle_tag}"
        )
        evaluator.register_seed(query_text, seed)
        queries.append(
            IntentQuery(
                id=uuid.uuid4(),
                investigation_id=inv_id,
                query_text=query_text,
                intent_type=seed["intent_type"],
                criteria=list(seed["criteria"]),
                constraints=dict(seed["constraints"]),
                eligible_products=["Stride Budget Runner", "City-Ride Mesh"] if seed["constraints"].get("max_price", 9999) >= 1500 else [],
                price_band=dict(seed["price_band"]),
            )
        )

    evidence = [
        EvidenceRecord(
            id=uuid.uuid4(),
            investigation_id=inv_id,
            source_type="official",
            source_url="https://www.campusshoes.com/products/stride-budget",
            product_name="Stride Budget Runner",
            price=Decimal("1399.00"),
            material="Breathable knit mesh",
            cushioning_spec=None,
            freshness_date=date(2026, 12, 8),
            structured_gaps=["material", "cushioning_spec"],
            extracted_specs={"material": "Breathable knit mesh"},
            schema_audit_labels={
                "material": "Material: Present in text, missing from JSON-LD schema",
                "cushioning_spec": "Missing cushioning",
            },
            visible_text="Lightweight breathable knit mesh upper for daily budget running under ₹1,500.",
            structured_data={"page_role": "official_product"},
            criteria_results=[
                {"criterion": "price", "status": "clear", "visible_value": "1399"},
                {"criterion": "material", "status": "unclear", "visible_value": "Breathable knit mesh"},
                {"criterion": "cushioning_spec", "status": "not_found"},
            ],
            fetch_status="clear",
        ),
        EvidenceRecord(
            id=uuid.uuid4(),
            investigation_id=inv_id,
            source_type="official",
            source_url="https://www.campusshoes.com/products/city-ride-mesh",
            product_name="City-Ride Mesh",
            price=Decimal("2499.00"),
            material="Engineered mesh",
            cushioning_spec=None,
            freshness_date=date(2026, 12, 8),
            structured_gaps=["cushioning_spec", "warranty"],
            extracted_specs={"material": "Engineered mesh"},
            schema_audit_labels={"cushioning_spec": "Missing cushioning", "warranty": "Missing warranty"},
            visible_text="Engineered mesh upper designed for daily training.",
            structured_data={"page_role": "official_product"},
            criteria_results=[
                {"criterion": "material", "status": "clear", "visible_value": "Engineered mesh"},
                {"criterion": "cushioning_spec", "status": "not_found"},
                {"criterion": "warranty", "status": "hidden", "hidden_value": "6 months"},
            ],
            fetch_status="clear",
        ),
        EvidenceRecord(
            id=uuid.uuid4(),
            investigation_id=inv_id,
            source_type="official",
            source_url="https://www.campusshoes.com/collections/mens-running-shoes",
            product_name="Men's Running Shoes Collection",
            price=None,
            material=None,
            cushioning_spec=None,
            freshness_date=date(2026, 12, 8),
            structured_gaps=[],
            extracted_specs={},
            schema_audit_labels={},
            visible_text="Explore men's running shoes and budget sneakers.",
            structured_data={"page_role": "official_collection"},
            criteria_results=[{"criterion": "price", "status": "clear", "visible_value": "Starting ₹1,399"}],
            fetch_status="clear",
        ),
    ]
    return queries, evidence, evaluator
