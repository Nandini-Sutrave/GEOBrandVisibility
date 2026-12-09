import threading
import uuid

import httpx
import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError

from app.agents.evidence import EvidenceResult
from app.agents.intent import Intent, IntentProfile
from app.agents.visibility import Evaluation, LiveGeminiEvaluator, SimulatedEvaluator
from app.api import investigations as routes
from app.config import get_settings
from app.database import dispose_engine
from app.models import AIVisibilityRecord, IntentQuery, Investigation, InvestigationStatus

BODY = {"brand_name": "Campus", "category": "Running Shoes"}


def dashboard(client, investigation_id):
    response = client.get("/api/investigations/{}/dashboard".format(investigation_id))
    assert response.status_code == 200, response.text
    return response.json()


def test_full_pipeline_and_dashboard(make_client):
    client = make_client()
    created = client.post("/api/investigations", json=BODY)
    assert created.status_code == 201, created.text
    assert created.json()["status"] == "completed", created.json()["warnings"]
    data = client.get(created.headers["location"]).json()
    assert len(data["agent_1_intents"]) == 15
    assert data["agent_2_visibility"]["records"] == []
    assert data["agent_2_visibility"]["summary"]["total_queries"] == 0
    assert data["agent_2_visibility"]["summary"]["simulated"] is True
    evidence = {e["product_name"]: e for e in data["agent_3_evidence"]}
    assert evidence["Runner A"]["price"] == 2999
    assert evidence["Runner A"]["material"] == "mesh"
    assert evidence["Runner A"]["cushioning_spec"] == "memory foam"
    assert evidence["Runner B"]["price"] == 1499
    assert "product_jsonld" in evidence["Runner B"]["structured_gaps"]
    actions = data["agent_4_actions"]
    assert actions and [a["priority"] for a in actions] == list(range(1, len(actions) + 1))
    assert {a["linked_evidence_id"] for a in actions} <= {e["id"] for e in evidence.values()}


def test_reused_intents_still_run_live_visibility_for_all_queries(make_client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    pillars = ["performance", "comfort", "value", "fit", "durability"]
    profile = IntentProfile(
        queries=[
            Intent("{} running shoes query {}".format(pillar, i), pillar)
            for pillar in pillars
            for i in range(3)
        ],
        intent_pillars=pillars,
        expected_attributes=["material", "cushioning"],
    )
    monkeypatch.setattr(
        "app.services.pipeline.discover_intent_profile",
        lambda category, brand_name=None, catalog_context=None: profile,
    )
    monkeypatch.setattr("app.services.pipeline.collect_official_evidence", lambda *args, **kwargs: EvidenceResult())
    batch_sizes = []

    def evaluate_batch(self, brand, queries, deadline):
        batch_sizes.append(len(queries))
        return [
            (query, Evaluation("Grounded result", False, None, evaluator=self.name))
            for query in queries
        ]

    monkeypatch.setattr(LiveGeminiEvaluator, "evaluate_batch", evaluate_batch)
    client = make_client()

    first = client.post("/api/investigations", json=BODY)
    assert first.status_code == 201, first.text
    second = client.post("/api/investigations", json=BODY)
    assert second.status_code == 201, second.text

    data = dashboard(client, second.json()["id"])
    assert batch_sizes == [15, 15]
    assert data["investigation"]["intent_profile_reused"] is True
    assert data["agent_2_visibility"]["summary"]["total_queries"] == 15
    assert data["agent_2_visibility"]["summary"]["simulated"] is False


def test_gemini_service_unavailable_keeps_partial_visibility_results(make_client, monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    profile = IntentProfile(
        queries=[
            Intent("running shoes query {}".format(i), "performance")
            for i in range(15)
        ],
        intent_pillars=["performance"],
        expected_attributes=["material"],
    )
    monkeypatch.setattr(
        "app.services.pipeline.discover_intent_profile",
        lambda category, brand_name=None, catalog_context=None: profile,
    )
    monkeypatch.setattr(
        "app.services.pipeline.collect_official_evidence",
        lambda *args, **kwargs: EvidenceResult(),
    )

    def evaluate_batch(self, brand, queries, deadline):
        self._has_incomplete_results = True
        return [
            (query, Evaluation("Grounded result", False, None, evaluator="grounded:test"))
            for query in queries
        ]

    monkeypatch.setattr(LiveGeminiEvaluator, "evaluate_batch", evaluate_batch)
    response = make_client().post("/api/investigations", json=BODY)

    assert response.status_code == 201, response.text
    assert response.json()["status"] == "partial"
    assert "visibility evaluation was incomplete" in response.json()["warnings"][0]


def test_site_outage_gives_partial_result(make_client):
    client = make_client(lambda request: httpx.Response(503))
    created = client.post("/api/investigations", json=BODY).json()
    assert created["status"] == "partial"
    data = dashboard(client, created["id"])
    assert data["agent_3_evidence"] == [] and data["agent_4_actions"] == []
    assert "robots.txt" in data["investigation"]["warnings"][0]


def test_dashboard_visibility_aggregates_only_successful_evaluations(make_client, db):
    investigation = Investigation(
        brand_name="Campus",
        category="Running Shoes",
        status=InvestigationStatus.PARTIAL,
    )
    db.add(investigation)
    db.flush()
    queries = [
        IntentQuery(
            investigation_id=investigation.id,
            query_text="running shoes query {}".format(i),
            intent_type="performance",
        )
        for i in range(4)
    ]
    db.add_all(queries)
    db.flush()
    db.add_all(
        [
            AIVisibilityRecord(
                investigation_id=investigation.id,
                query_id=queries[0].id,
                llm_output_snippet="Campus is recommended.",
                brand_mentioned=True,
                evaluator="grounded:gemini-3.5-flash-lite",
                confidence=0.9,
            ),
            AIVisibilityRecord(
                investigation_id=investigation.id,
                query_id=queries[1].id,
                llm_output_snippet="Puma is recommended.",
                brand_mentioned=False,
                evaluator="model_only:gemini-3.5-flash-lite",
                confidence=0.7,
            ),
            AIVisibilityRecord(
                investigation_id=investigation.id,
                query_id=queries[2].id,
                llm_output_snippet="[SIMULATED] Campus is recommended.",
                brand_mentioned=True,
                evaluator="simulated",
            ),
            AIVisibilityRecord(
                investigation_id=investigation.id,
                query_id=queries[3].id,
                llm_output_snippet="Evaluated via fallback.",
                brand_mentioned=True,
                evaluator="fallback",
            ),
        ]
    )
    db.commit()

    response = make_client().get(
        "/api/investigations/{}/dashboard".format(investigation.id)
    )
    assert response.status_code == 200, response.text
    data = response.json()
    summary = data["agent_2_visibility"]["summary"]
    assert summary["total_queries"] == summary["grounded_queries"] == 1
    assert summary["live_queries"] == 2
    assert summary["grounded_queries"] == 1
    assert summary["model_only_queries"] == 1
    assert summary["mentioned"] == 1
    assert summary["mention_rate"] == 1.0
    assert summary["mean_confidence"] == 0.9
    assert summary["simulated"] is False
    assert len(data["agent_2_visibility"]["records"]) == 2
    assert data["coverage"]["visibility_results"] == 2


def test_network_timeout_gives_partial_result(make_client):
    def slow(request):
        raise httpx.ReadTimeout("slow", request=request)

    created = make_client(slow).post("/api/investigations", json=BODY)
    assert created.status_code == 201 and created.json()["status"] == "partial"


def test_agent_crash_is_recorded(make_client, monkeypatch):
    def boom(self, brand, query):
        raise RuntimeError("secret internal detail")

    monkeypatch.setattr(SimulatedEvaluator, "evaluate", boom)
    client = make_client()
    response = client.post("/api/investigations", json=BODY)
    assert response.status_code == 500 and "secret" not in response.text
    details = response.json()["error"]["details"]
    assert details["failure_recorded"] is True
    data = dashboard(client, details["investigation_id"])
    assert data["investigation"]["status"] == "failed"
    assert len(data["agent_1_intents"]) == 15  # earlier stage preserved


def test_pipeline_deadline(make_client, monkeypatch):
    monkeypatch.setenv("GEO_PIPELINE_TIMEOUT_S", "0.000001")
    get_settings.cache_clear()
    response = make_client().post("/api/investigations", json=BODY)
    assert response.status_code == 504, response.text
    assert response.json()["error"]["details"]["failure_recorded"] is True


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"brand_name": "Campus", "category": "<script>"},
        dict(BODY, url="https://x.example"),
        dict(BODY, target_url="http://in.puma.com/shop"),
        dict(BODY, target_url="https://127.0.0.1/shop"),
    ],
)
def test_validation(make_client, body):
    response = make_client().post("/api/investigations", json=body)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"


def test_unknown_brand_is_accepted_without_crawling_guess(make_client, db):
    def unexpected_request(request):
        pytest.fail("unverified dynamic origin must not be crawled: " + str(request.url))

    client = make_client(unexpected_request)
    response = client.post("/api/investigations", json=dict(BODY, brand_name="Acme"))
    assert response.status_code == 201, response.text
    assert response.json()["brand_name"] == "Acme"
    assert response.json()["target_url"] is None
    assert response.json()["status"] == "partial"
    assert len(db.scalars(select(Investigation)).all()) == 1
    missing = client.get("/api/investigations/{}/dashboard".format(uuid.uuid4()))
    assert missing.status_code == 404 and missing.headers["x-request-id"]


def test_target_url_allows_custom_storefront_audit(make_client):
    origin = "https://in.puma.com"
    sitemap = """<?xml version="1.0"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>{o}/in/en/pd/velocity-nitro-running-shoes/377748</loc></url>
    </urlset>""".format(o=origin)
    page = """<html><head><script type="application/ld+json">
    {"@context":"https://schema.org","@type":"Product","name":"Velocity Nitro",
     "offers":{"@type":"Offer","price":"9999.00","priceCurrency":"INR"}}
    </script></head></html>"""

    def puma_site(request: httpx.Request) -> httpx.Response:
        assert request.url.host == "in.puma.com"
        pages = {
            "/robots.txt": "User-agent: *\nSitemap: {}/sitemap.xml".format(origin),
            "/shop": "<html><body><h1>Puma Running Shoes</h1></body></html>",
            "/sitemap.xml": sitemap,
            "/in/en/pd/velocity-nitro-running-shoes/377748": page,
        }
        return httpx.Response(200, text=pages[request.url.path]) if request.url.path in pages else httpx.Response(404)

    client = make_client(puma_site)
    created = client.post(
        "/api/investigations",
        json={"brand_name": "Puma", "category": "Running Shoes", "target_url": "https://in.puma.com/shop"},
    )
    assert created.status_code == 201, created.text
    body = created.json()
    assert body["status"] == "completed"
    assert body["target_url"] == "https://in.puma.com/shop"
    data = dashboard(client, body["id"])
    assert data["investigation"]["target_url"] == "https://in.puma.com/shop"
    assert [e["product_name"] for e in data["agent_3_evidence"]] == ["Velocity Nitro"]


def test_list_status_visibility_mode_and_additive_evidence_fields(make_client, db):
    client = make_client()
    assert client.get("/api/investigations").json() == []

    created = client.post("/api/investigations", json=BODY)
    assert created.status_code == 201, created.text
    inv_id = created.json()["id"]

    # 1. GET /api/investigations/{id}/status returns all 5 stages
    status_resp = client.get("/api/investigations/{}/status".format(inv_id))
    assert status_resp.status_code == 200, status_resp.text
    status_body = status_resp.json()
    assert [s["key"] for s in status_body["stages"]] == [
        "website_discovery",
        "product_extraction",
        "structured_data_inspection",
        "ai_visibility_evaluation",
        "report_generation",
    ]
    assert status_body["stages"][1]["counts"]["products_extracted"] == 2
    assert client.get("/api/investigations/{}/status".format(uuid.uuid4())).status_code == 404

    # 2. Dashboard preserves backward-compatible fields + adds stages, visibility_mode & gap fields
    dash = dashboard(client, inv_id)
    assert len(dash["stages"]) == 5
    vis_sum = dash["agent_2_visibility"]["summary"]
    assert vis_sum["visibility_mode"] == "unmeasured"
    assert vis_sum["search_grounded"] is False
    assert vis_sum["model_only"] is False
    assert "Excluded" in vis_sum["disclaimer"] or "excluded" in vis_sum["disclaimer"]

    runner_a = next(e for e in dash["agent_3_evidence"] if e["product_name"] == "Runner A")
    assert runner_a["store_link"] == runner_a["source_url"]
    assert runner_a["missing_attributes"] == runner_a["structured_gaps"]
    assert "price" in runner_a["extracted_attributes"]
    assert "material" in runner_a["extracted_attributes"]

    # 3. GET /api/investigations returns sorted list with readiness_score
    history = client.get("/api/investigations").json()
    assert len(history) == 1
    assert history[0]["id"] == inv_id
    assert history[0]["brand"] == "Campus"
    assert history[0]["pages_analyzed_count"] == 2
    assert isinstance(history[0]["readiness_score"], float)

    # 4. Model-preview only dashboard sets visibility_mode="model_preview"
    inv_preview = Investigation(
        brand_name="Campus",
        category="Running Shoes",
        status=InvestigationStatus.PARTIAL,
    )
    db.add(inv_preview)
    db.flush()
    q = IntentQuery(
        investigation_id=inv_preview.id,
        query_text="best budget running shoes",
        intent_type="price",
    )
    db.add(q)
    db.flush()
    db.add(
        AIVisibilityRecord(
            investigation_id=inv_preview.id,
            query_id=q.id,
            llm_output_snippet="Campus is a budget choice.",
            brand_mentioned=True,
            evaluator="model_only:gemini-3.5-flash-lite",
            confidence=0.6,
        )
    )
    db.commit()

    preview_dash = dashboard(client, inv_preview.id)
    p_sum = preview_dash["agent_2_visibility"]["summary"]
    assert p_sum["visibility_mode"] == "model_preview"
    assert p_sum["search_grounded"] is False
    assert p_sum["model_only"] is True
    assert p_sum["disclaimer"] == "These are model recommendations, not observed search-grounded results."
    assert preview_dash["agent_2_visibility"]["records"][0]["model_only"] is True
    assert preview_dash["agent_2_visibility"]["records"][0]["search_grounded"] is False


def test_capacity_limit(make_client, monkeypatch):
    semaphore = threading.BoundedSemaphore(1)
    semaphore.acquire()
    monkeypatch.setattr(routes, "_slots", lambda limit: semaphore)
    response = make_client().post("/api/investigations", json=BODY)
    assert response.status_code == 429 and response.headers["retry-after"] == "15"


def test_database_down(make_client, monkeypatch):
    monkeypatch.setenv("GEO_DATABASE_URL", "postgresql+psycopg2://x:x@127.0.0.1:1/x")
    get_settings.cache_clear()
    dispose_engine()
    response = make_client().get("/api/investigations/{}/dashboard".format(uuid.uuid4()))
    assert response.status_code == 503
    assert response.json()["error"]["code"] == "database_unavailable"
    monkeypatch.undo()


def test_statement_timeout_is_enforced(make_client, monkeypatch, db):
    monkeypatch.setenv("GEO_DB_STATEMENT_TIMEOUT_MS", "200")
    monkeypatch.setenv("GEO_DB_LOCK_TIMEOUT_MS", "5000")
    get_settings.cache_clear()
    dispose_engine()
    from app.database import get_engine

    with get_engine().connect() as blocker:
        blocker.execute(text("LOCK TABLE investigations IN ACCESS EXCLUSIVE MODE"))
        response = make_client().get("/api/investigations/{}/dashboard".format(uuid.uuid4()))
        blocker.rollback()
    assert response.status_code == 504, response.text


def test_cross_investigation_link_rejected(db):
    first = Investigation(brand_name="Campus", category="shoes")
    second = Investigation(brand_name="Bata", category="shoes")
    db.add_all([first, second])
    db.flush()
    query = IntentQuery(investigation_id=first.id, query_text="q", intent_type="price")
    db.add(query)
    db.flush()
    db.add(
        AIVisibilityRecord(
            investigation_id=second.id, query_id=query.id, llm_output_snippet="s",
            brand_mentioned=False, evaluator="simulated",
        )
    )
    with pytest.raises(IntegrityError):
        db.flush()


def test_cascade_delete(make_client, db):
    created = make_client().post("/api/investigations", json=BODY).json()
    db.execute(text("DELETE FROM investigations WHERE id = :i"), {"i": created["id"]})
    db.commit()
    for table in ("intent_queries", "ai_visibility_records", "evidence_records", "diagnostic_actions"):
        assert db.execute(text("SELECT count(*) FROM " + table)).scalar() == 0


def test_startup_and_reads_do_no_work(make_client, db):
    before = threading.active_count()
    calls = []
    with make_client(lambda r: calls.append(r) or httpx.Response(500)) as client:
        client.get("/api/investigations/{}/dashboard".format(uuid.uuid4()))
    assert calls == [] and db.scalars(select(Investigation)).all() == []
    assert threading.active_count() <= before + 1  # at most an idle pool worker
