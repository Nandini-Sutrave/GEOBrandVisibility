"""Offline tests for fixture-backed bulk (50-100+) query replay and Gemini key-cooldown failover."""
import json
import uuid
from datetime import datetime, timezone

import httpx
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker

from app.agents.diagnostics import _generate_jsonld_patches_via_gemini, diagnose, simulate_replay
from app.agents.intent import discover_intent_profile
from app.agents.visibility import LiveGeminiEvaluator, select_stratified_queries
from app.api.investigations import get_db
from app.config import Settings
from app.database import build_engine
from app.main import app
from app.models import AIVisibilityRecord, Base, EvidenceRecord
from app.services.brands import resolve_brand
from app.services.deadline import Deadline
from app.services.gemini_keys import KeyCooldownPool, classify_gemini_key_error
from app.services.pipeline import run_pipeline
from tests.fixtures.bulk_queries import FixtureReplayEvaluator, build_bulk_query_dataset


def test_bulk_query_replay_100_queries_offline_fast_and_deterministic():
    queries_100, evidence, evaluator = build_bulk_query_dataset(total_queries=100, runs_per_mode=1)
    assert len(queries_100) == 100

    # Stratified subset check works seamlessly on 100 queries
    stratified = select_stratified_queries(queries_100, per_intent=3, total_limit=15)
    assert len(stratified) == 15

    # Run all 100 queries across both modes offline -> 200 evaluations in ms
    evaluated = evaluator.evaluate_batch("Campus", queries_100, Deadline(10))
    assert len(evaluated) == 200

    vis_records = [
        AIVisibilityRecord(
            id=uuid.uuid4(),
            investigation_id=queries_100[0].investigation_id,
            query_id=q.id,
            llm_output_snippet=ev.llm_output_snippet,
            brand_mentioned=ev.brand_mentioned,
            serp_rank=ev.serp_rank,
            competitors_mentioned=ev.competitors_mentioned,
            omission_reason=ev.omission_reason,
            cited_urls=ev.cited_urls,
            confidence=ev.confidence,
            evaluator=ev.evaluator,
            run_index=ev.run_index,
            evaluation_mode=ev.evaluation_mode,
            raw_answer=ev.raw_answer,
            criteria=ev.criteria,
            winners=ev.winners,
            quoted_sentences=ev.quoted_sentences,
        )
        for q, ev in evaluated
        if ev is not None
    ]

    actions = diagnose(queries_100, vis_records, evidence, category="running shoes")
    assert len(actions) >= 1
    assert len({a.root_cause for a in actions}) == len(actions)

    replay = simulate_replay(queries_100, vis_records, evidence, target_cause=actions[0].root_cause)
    assert replay["is_simulation"] is True
    assert replay["total_queries"] == 100


def test_empty_visibility_pipeline_records_honest_unmeasured_state(monkeypatch):
    eng = build_engine(Settings(database_url="sqlite://"))
    Base.metadata.create_all(eng)
    SessionLocal = sessionmaker(bind=eng, autoflush=False, autocommit=False)

    monkeypatch.setattr("app.agents.visibility.configured_gemini_api_keys", lambda *a, **kw: [])
    monkeypatch.setattr("app.services.pipeline.configured_gemini_api_keys", lambda *a, **kw: [])
    monkeypatch.setattr("app.agents.intent.configured_gemini_api_keys", lambda *a, **kw: [])
    monkeypatch.setattr("app.agents.diagnostics.configured_gemini_api_keys", lambda *a, **kw: [])
    monkeypatch.setattr("app.agents.evidence.configured_gemini_api_keys", lambda *a, **kw: [])

    class NoopEvaluator:
        name = "unavailable"
        def evaluate(self, brand, query):
            return None
        def evaluate_batch(self, brand, queries, deadline):
            return []

    def handler(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /")
        return httpx.Response(
            200,
            text='<html><script type="application/ld+json">{"@type":"Product","name":"Campus Runner","offers":{"price":"1499","priceCurrency":"INR"}}</script><body><h1>Campus Runner</h1></body></html>',
        )

    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as client:
        inv = run_pipeline(
            db,
            resolve_brand("Campus", "https://www.campusshoes.com/products/runner"),
            "running shoes",
            client,
            Settings(database_url="sqlite://"),
            evaluator=NoopEvaluator(),
            target_url="https://www.campusshoes.com/products/runner",
            custom_queries=[
                {"query_text": "best cushioned running shoes under 2000", "intent_type": "price_value"},
                {"query_text": "lightweight everyday running shoes India", "intent_type": "use_case"},
            ],
        )

        def _override_db():
            yield db

        app.dependency_overrides[get_db] = _override_db
        try:
            dash = TestClient(app).get(f"/api/investigations/{inv.id}/dashboard").json()
        finally:
            app.dependency_overrides.clear()

        assert dash["agent_2_visibility"]["summary"]["visibility_mode"] == "unmeasured"
        assert dash["agent_2_visibility"]["summary"]["mention_rate"] is None
        assert dash["agent_2_visibility"]["summary"]["grounded_queries"] == 0
        assert dash["agent_2_visibility"]["records"] == []


def test_key_cooldown_fails_over_immediately_on_429_403_401_without_sleeps(monkeypatch):
    from app.agents import visibility as visibility_mod

    sleep_calls = []
    monkeypatch.setattr(visibility_mod.time, "sleep", lambda s: sleep_calls.append(s))

    call_log = []

    class FakeModels:
        def __init__(self, api_key: str):
            self.api_key = api_key

        def generate_content(self, model, contents, config):
            call_log.append((self.api_key, bool(config.tools)))
            if self.api_key == "key-429":
                raise RuntimeError("429 RESOURCE_EXHAUSTED: quota exceeded")
            if self.api_key == "key-403":
                raise RuntimeError("403 PERMISSION_DENIED: forbidden key")
            if self.api_key == "key-401":
                raise RuntimeError("401 API_KEY_INVALID: unauthorized")
            # Extract query count in prompt cleanly
            lines = contents.split("Queries:\n", 1)[1].splitlines()
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "results": [
                                {
                                    "index": idx,
                                    "recommended_brands": ["Campus"],
                                    "recommendation_snippet": "Campus fits well.",
                                    "attribute_drivers": "Breathable mesh.",
                                }
                                for idx in range(len(lines))
                            ]
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels(api_key)

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)

    queries, _, _ = build_bulk_query_dataset(total_queries=10)
    pool = KeyCooldownPool(["key-429", "key-403", "key-401", "key-healthy"])
    evaluator = LiveGeminiEvaluator(
        api_keys=["key-429", "key-403", "key-401", "key-healthy"],
        category="running shoes",
        runs_per_mode=2,
        cooldown_pool=pool,
    )

    results = evaluator.evaluate_batch("Campus", queries, Deadline(10))

    # 10 queries (2 chunks of 5) x 2 runs x 1 ai_recommendations mode = 20 observations
    assert len(results) == 20
    # Zero backoff sleeps burned on 429 / 403 / 401!
    assert sleep_calls == []
    # Bad/quota keys were each touched at most once per failing scope, NEVER retried in later chunks/runs!
    assert [k for k, _ in call_log].count("key-403") == 1
    assert [k for k, _ in call_log].count("key-401") == 1
    assert [k for k, _ in call_log].count("key-healthy") == 4  # 2 chunks x 2 runs x 1 mode


def test_all_keys_cooled_down_exits_cleanly_without_tight_loops(monkeypatch):
    from app.agents import visibility as visibility_mod

    sleep_calls = []
    monkeypatch.setattr(visibility_mod.time, "sleep", lambda s: sleep_calls.append(s))
    calls = []

    class FakeModels:
        def __init__(self, api_key):
            self.api_key = api_key

        def generate_content(self, model, contents, config):
            calls.append(self.api_key)
            if self.api_key == "k1":
                raise RuntimeError("429 RESOURCE_EXHAUSTED")
            raise RuntimeError("401 API_KEY_INVALID")

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels(api_key)

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)

    queries, _, _ = build_bulk_query_dataset(total_queries=15)
    pool = KeyCooldownPool(["k1", "k2"])
    evaluator = LiveGeminiEvaluator(api_keys=["k1", "k2"], category="running shoes", runs_per_mode=5, cooldown_pool=pool)

    results = evaluator.evaluate_batch("Campus", queries, Deadline(10))
    assert results == []
    assert evaluator.has_incomplete_results is True
    assert sleep_calls == []
    # Bounded failover attempts (no 15x5 loops!)
    assert len(calls) <= 3


def test_shared_cooldown_pool_skipped_across_intent_and_diagnostics(monkeypatch):
    from app.agents import diagnostics as diag_mod
    from app.agents import intent as intent_mod

    attempted = []
    pool = KeyCooldownPool(["bad-401", "exhausted-429"])
    pool.mark_failure("bad-401", RuntimeError("401 API_KEY_INVALID"))
    pool.mark_failure("exhausted-429", RuntimeError("429 RESOURCE_EXHAUSTED"))

    monkeypatch.setattr(intent_mod, "configured_gemini_api_keys", lambda *a, **kw: ["bad-401", "exhausted-429"])
    monkeypatch.setattr(intent_mod, "_generate_via_gemini", lambda cat, key, *a, **kw: attempted.append(key))

    profile = discover_intent_profile("running shoes", brand_name="Campus", cooldown_pool=pool)
    assert len(profile.queries) == 15  # Clean fallback without touching cooled-down keys
    assert attempted == []

    monkeypatch.setattr(
        diag_mod.genai,
        "Client",
        lambda api_key: attempted.append(api_key),
    )
    rec = EvidenceRecord(id=uuid.uuid4(), source_type="official", product_name="Shoe", source_url="https://x", structured_gaps=["material"])
    patches = _generate_jsonld_patches_via_gemini([rec], "running shoes", ["bad-401", "exhausted-429"], cooldown_pool=pool)
    assert patches == {}
    assert attempted == []
    assert classify_gemini_key_error(RuntimeError("403 PERMISSION_DENIED")) == (True, "all", "auth_rejected")


def test_async_mode_create_and_status_polling_offline(monkeypatch):
    from fastapi.testclient import TestClient
    from sqlalchemy.orm import sessionmaker

    import app.api.investigations as inv_api
    from app.config import Settings, get_settings
    from app.database import Base, build_engine, get_db
    from app.main import create_app

    settings = Settings(_env_file=None, database_url="sqlite:///:memory:", gemini_api_key="")
    engine = build_engine(settings)
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    launched = []

    class FakeThread:
        def __init__(self, target=None, args=(), daemon=False):
            self.target = target
            self.args = args

        def start(self):
            launched.append(self.args)

    monkeypatch.setattr(inv_api.threading, "Thread", FakeThread)

    app = create_app()

    def override_db():
        with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_db] = override_db
    app.dependency_overrides[get_settings] = lambda: settings

    client = TestClient(app)
    resp = client.post(
        "/api/investigations?async_mode=true",
        json={
            "brand_name": "Campus",
            "category": "running shoes",
            "target_url": "https://www.campusshoes.com/collections/mens-running-shoes",
        },
    )
    assert resp.status_code == 201
    created = resp.json()
    assert created["status"] == "running"
    assert len(launched) == 1
    inv_id = created["id"]

    status_resp = client.get(f"/api/investigations/{inv_id}/status")
    assert status_resp.status_code == 200
    status_data = status_resp.json()
    assert status_data["status"] == "running"
    assert status_data["brand_name"] == "Campus"
    assert [s["key"] for s in status_data["stages"]] == [
        "website_discovery",
        "product_extraction",
        "structured_data_inspection",
        "ai_visibility_evaluation",
        "report_generation",
    ]


def test_pipeline_vis_budget_deadline_degrades_gracefully_to_partial(monkeypatch):
    import httpx
    from sqlalchemy.orm import sessionmaker

    from app.config import Settings
    from app.database import Base, build_engine
    from app.models import InvestigationStatus
    from app.services.brands import resolve_brand
    from app.services.deadline import DeadlineExceeded
    from app.services.pipeline import run_pipeline

    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.delenv("GEMINI_API_KEYS", raising=False)

    settings = Settings(_env_file=None, database_url="sqlite:///:memory:", gemini_api_key="", max_products=2)
    engine = build_engine(settings)
    Base.metadata.create_all(engine)
    SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)

    pdp_html = (
        '<html><head><script type="application/ld+json">'
        '{"@type":"Product","name":"Campus Nitro Shoe","offers":{"price":"1499","priceCurrency":"INR"}}'
        "</script></head><body><h1>Campus Nitro Shoe</h1><p>Material: Breathable mesh.</p></body></html>"
    )
    collection_html = (
        '<html><body><a href="https://www.campusshoes.com/products/nitro-shoe">Campus Nitro Shoe</a></body></html>'
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /")
        if request.url.path == "/collections/mens-running-shoes":
            return httpx.Response(200, text=collection_html)
        if request.url.path == "/products/nitro-shoe":
            return httpx.Response(200, text=pdp_html)
        return httpx.Response(404)

    class TimeoutBatchEvaluator:
        name = "ai_recommendations:timeout"
        has_incomplete_results = True

        def evaluate_batch(self, brand_name, queries, deadline):
            raise DeadlineExceeded("simulated visibility budget reached")

    brand = resolve_brand("Campus", "https://www.campusshoes.com/collections/mens-running-shoes")
    with SessionLocal() as db, httpx.Client(transport=httpx.MockTransport(handler)) as http_client:
        inv = run_pipeline(
            db=db,
            brand=brand,
            category="running shoes",
            client=http_client,
            settings=settings,
            evaluator=TimeoutBatchEvaluator(),
            target_url="https://www.campusshoes.com/collections/mens-running-shoes",
        )
        assert inv.status == InvestigationStatus.PARTIAL
        assert any("stage time budget" in w for w in (inv.warnings or []))
        assert len(inv.intent_queries) == 15
        assert len(inv.visibility_records) == 0
        assert len(inv.evidence_records) == 1
        assert len(inv.diagnostic_actions) >= 1


def test_diagnostics_varies_lead_queries_across_causes_and_notes_collection_pages():
    from decimal import Decimal

    from app.agents.diagnostics import diagnose
    from app.models import AIVisibilityRecord, EvidenceRecord, IntentQuery, SourceType

    q1 = IntentQuery(id=uuid.uuid4(), query_text="best breathable mesh running shoes under ₹2,000", intent_type="material")
    q2 = IntentQuery(id=uuid.uuid4(), query_text="lightweight marathon shoes for wide feet", intent_type="comfort")
    q3 = IntentQuery(id=uuid.uuid4(), query_text="budget running shoes under ₹900", intent_type="price")
    vis = [
        AIVisibilityRecord(
            query_id=q1.id, brand_mentioned=False, evaluator="ai_recommendations:gemini-3.5-flash-lite",
            evaluation_mode="ai_recommendations", competitors_mentioned=["Nike"], omission_reason="Nike highlights engineered mesh.",
        ),
        AIVisibilityRecord(
            query_id=q2.id, brand_mentioned=False, evaluator="ai_recommendations:gemini-3.5-flash-lite",
            evaluation_mode="ai_recommendations", competitors_mentioned=["Asics"], omission_reason="Asics highlights wide forefoot fit.",
        ),
        AIVisibilityRecord(
            query_id=q3.id, brand_mentioned=False, evaluator="ai_recommendations:gemini-3.5-flash-lite",
            evaluation_mode="ai_recommendations", competitors_mentioned=["Bata"], omission_reason="Bata lists options under 900 INR.",
        ),
    ]
    prod = EvidenceRecord(
        id=uuid.uuid4(), source_type=SourceType.OFFICIAL, product_name="Campus AirMesh",
        source_url="https://www.campusshoes.com/products/airmesh", price=Decimal("1799.00"),
        structured_gaps=["material", "warranty"],
        schema_audit_labels={"material": "Material: Present in text, missing from JSON-LD schema", "warranty": "Missing warranty"},
        extracted_specs={"material": "Breathable mesh"},
    )
    col = EvidenceRecord(
        id=uuid.uuid4(), source_type=SourceType.OFFICIAL, product_name="Mens Running Collection",
        source_url="https://www.campusshoes.com/collections/mens-running-shoes",
        structured_data={"page_role": "official_collection"},
        structured_gaps=[],
    )
    actions = diagnose(
        [q1, q2, q3],
        vis,
        [prod, col],
        category="running shoes",
        discovery_diagnostics={"sitemap": {"status": "success", "candidate_urls": 5}},
        product_target=8,
    )
    by_cause = {a.root_cause: a for a in actions}
    assert {"markup gap", "content gap", "catalog gap"} <= set(by_cause)
    assert "collection page(s) inspected" in by_cause["catalog gap"].description
    # Markup gap and content gap should not lead with identical example quotes
    assert by_cause["markup gap"].description != by_cause["content gap"].description


def test_diagnostics_caps_attribute_dumps_and_skips_schema_when_zero_pages():
    from app.agents.diagnostics import diagnose
    from app.models import EvidenceRecord, IntentQuery, SourceType

    # 1. Many missing attributes are capped cleanly in descriptions and summaries
    gaps_40 = [f"attr_{i}" for i in range(40)]
    prod = EvidenceRecord(
        id=uuid.uuid4(),
        source_type=SourceType.OFFICIAL,
        product_name="MegaSpec Shoe",
        source_url="https://www.campusshoes.com/products/megaspec",
        structured_gaps=gaps_40,
    )
    q = IntentQuery(id=uuid.uuid4(), query_text="lightweight running shoes", intent_type="comfort")
    actions = diagnose([q], [], [prod], category="running shoes", product_target=1)
    assert len(actions) >= 1
    assert "(+36 more)" in actions[0].description
    assert "attr_39" not in actions[0].description

    # 2. Zero inspectable pages -> never invents markup/content template fixes
    failed = EvidenceRecord(
        id=uuid.uuid4(),
        source_type=SourceType.OFFICIAL,
        product_name="blocked",
        source_url="https://www.campusshoes.com/products/blocked",
        fetch_status="fetch_failed",
        structured_gaps=["material", "cushioning_spec"],
    )
    blocked_actions = diagnose(
        [q],
        [],
        [failed],
        category="running shoes",
        discovery_diagnostics={"robots": {"status": "blocked_or_unavailable"}},
        product_target=8,
    )
    causes = {a.root_cause for a in blocked_actions}
    assert "markup gap" not in causes
    assert "content gap" not in causes
    assert "unexplained" in causes



