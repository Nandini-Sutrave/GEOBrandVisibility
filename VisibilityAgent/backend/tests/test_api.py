from main import health_check
from api.routes.import_routes import import_queries
from api.routes.analysis_routes import run_analysis, get_analysis_status
from api.routes.visibility_routes import get_visibility_metrics
from api.routes.response_routes import get_responses_for_analysis
from api.routes.citation_routes import get_citations_for_analysis
from api.routes.integration_routes import get_agent3_integration_data, get_agent4_integration_data
from schemas import RunAnalysisRequest
from services.response_collector import ResponseCollector
from providers.gemini_provider import GeminiProvider


def test_health_endpoint(db_session):
    res = health_check(db=db_session)
    assert res.status in ["ok", "degraded"]
    assert res.database == "connected"
    assert res.version == "1.0.0"


def test_full_api_workflow(db_session):
    # 1. Import Queries Endpoint
    import_payload = {
        "target_brand": "Bata",
        "competitor_brands": ["Nike", "Puma"],
        "provider": "gemini",
        "queries": [
            {
                "query_id": "Q_API_001",
                "text": "Best shoes for running under 5000 in Mumbai",
                "category": "footwear",
                "intent": "commercial"
            }
        ]
    }
    import_res = import_queries(payload=import_payload, db=db_session)
    analysis_id = import_res.analysis_id
    assert import_res.imported_query_count == 1
    assert "Q_API_001" in import_res.query_ids

    # 2. Run Analysis Endpoint
    collector = ResponseCollector(provider=GeminiProvider())
    run_req = RunAnalysisRequest(analysis_id=analysis_id, retry_failed_only=False)
    run_res = run_analysis(req=run_req, db=db_session, collector=collector)
    assert run_res.analysis_id == analysis_id
    assert run_res.status in ["completed", "partially_completed"]

    # 3. Get Analysis Status Endpoint
    status_res = get_analysis_status(analysis_id=analysis_id, db=db_session)
    assert status_res.total_queries == 1

    # 4. Get Visibility Metrics Endpoint
    vis_res = get_visibility_metrics(analysis_id=analysis_id, db=db_session)
    assert vis_res.target_brand == "Bata"
    assert vis_res.target_brand_metrics is not None
    assert len(vis_res.competitor_metrics) == 2

    # 5. Get Responses Endpoint
    resp_res = get_responses_for_analysis(analysis_id=analysis_id, db=db_session)
    assert len(resp_res) == 1
    assert resp_res[0].query_id == "Q_API_001"

    # 6. Get Citations Endpoint
    cit_res = get_citations_for_analysis(analysis_id=analysis_id, db=db_session)
    assert isinstance(cit_res, list)

    # 7. Agent 3 Integration Endpoint
    a3_data = get_agent3_integration_data(analysis_id=analysis_id, export=False, db=db_session)
    assert len(a3_data) == 1
    assert a3_data[0].query_id == "Q_API_001"

    # 8. Agent 3 Export File Endpoint
    a3_file = get_agent3_integration_data(analysis_id=analysis_id, export=True, db=db_session)
    assert a3_file.status_code == 200
    assert "attachment" in a3_file.headers.get("content-disposition", "")

    # 9. Agent 4 Integration Endpoint
    a4_data = get_agent4_integration_data(analysis_id=analysis_id, export=False, db=db_session)
    assert a4_data.agent == "Agent 2"
    assert a4_data.analysis_id == analysis_id

    # 10. Agent 4 Export File Endpoint
    a4_file = get_agent4_integration_data(analysis_id=analysis_id, export=True, db=db_session)
    assert a4_file.status_code == 200
    assert "attachment" in a4_file.headers.get("content-disposition", "")
