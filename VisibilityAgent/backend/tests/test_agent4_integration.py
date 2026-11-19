from services.query_service import QueryService
from services.response_collector import ResponseCollector
from services.integration_service import IntegrationService
from schemas import BenchmarkQueryInput, ImportQueriesRequest
from providers.base import AIProvider, ProviderResult, GroundingSource


class MockProviderForAgent4(AIProvider):
    def generate_response(self, query_text: str) -> ProviderResult:
        return ProviderResult(
            success=True,
            raw_text="Top choice: Nike for performance, Bata for budget daily running.",
            provider_name="gemini-2.5-flash",
            grounding_used=True,
            grounding_sources=[
                GroundingSource(url="https://bata.in/guide", title="Bata Guide", domain="bata.in")
            ]
        )


def test_agent4_integration_contract(db_session):
    queries = [
        BenchmarkQueryInput(
            query_id="Q101",
            text="Query 1",
            category="footwear",
            intent="commercial"
        )
    ]
    import_res = QueryService.process_import(
        db_session,
        ImportQueriesRequest(
            target_brand="Bata",
            competitor_brands=["Nike"],
            queries=queries
        )
    )

    collector = ResponseCollector(provider=MockProviderForAgent4())
    collector.run_analysis(db_session, import_res.analysis_id)

    payload = IntegrationService.get_agent4_payload(db_session, import_res.analysis_id)

    assert payload.agent == "Agent 2"
    assert payload.analysis_id == import_res.analysis_id
    assert payload.target_brand == "Bata"
    assert "Nike" in payload.competitors

    # Summary
    assert payload.summary["total_queries"] == 1
    assert payload.summary["successful_generations"] == 1
    assert payload.summary["successfully_analyzed_responses"] == 1

    # Visibility metrics
    assert "mention_rate" in payload.visibility_metrics
    assert "recommendation_rate" in payload.visibility_metrics
    assert "average_mention_position" in payload.visibility_metrics
    assert "share_of_voice" in payload.visibility_metrics
    assert "citation_rate" in payload.visibility_metrics

    # Competitor comparison
    assert len(payload.competitor_comparison) == 2
    target_comp = next(c for c in payload.competitor_comparison if c["is_target_brand"])
    assert target_comp["brand_name"] == "Bata"

    # Query level analysis
    assert len(payload.query_level_analysis) == 1
    ql = payload.query_level_analysis[0]
    assert ql["query_id"] == "Q101"
    assert ql["response_id"] == f"R-{import_res.analysis_id}-Q101"
    assert ql["mentioned"] is True
