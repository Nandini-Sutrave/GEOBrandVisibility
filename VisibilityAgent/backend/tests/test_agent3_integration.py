from services.query_service import QueryService
from services.response_collector import ResponseCollector
from services.integration_service import IntegrationService
from schemas import BenchmarkQueryInput, ImportQueriesRequest
from providers.base import AIProvider, ProviderResult, GroundingSource


class MockProviderForAgent3(AIProvider):
    def generate_response(self, query_text: str) -> ProviderResult:
        return ProviderResult(
            success=True,
            raw_text="Nike is a durable shoe. We recommend Bata for budget daily running.",
            provider_name="gemini-2.5-flash",
            grounding_used=True,
            grounding_sources=[
                GroundingSource(
                    url="https://bata.in/sports",
                    title="Bata Official Sports",
                    domain="bata.in"
                )
            ]
        )


def test_agent3_integration_contract(db_session):
    queries = [
        BenchmarkQueryInput(
            query_id="Q001",
            text="Best running shoes under 5000 in Mumbai",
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

    collector = ResponseCollector(provider=MockProviderForAgent3())
    collector.run_analysis(db_session, import_res.analysis_id)

    # Fetch Agent 3 payload
    agent3_records = IntegrationService.get_agent3_payload(db_session, import_res.analysis_id)
    assert len(agent3_records) == 1
    rec = agent3_records[0]

    # Required structure validation
    assert rec.query_id == "Q001"
    assert rec.response_id == f"R-{import_res.analysis_id}-Q001"
    assert rec.target_brand == "Bata"
    assert "We recommend Bata" in rec.raw_response
    assert "Nike" in rec.mentioned_brands
    assert "Bata" in rec.mentioned_brands
    assert "Bata" in rec.recommended_brands
    assert len(rec.citations) == 1
    assert rec.citations[0].url == "https://bata.in/sports"
    assert rec.citations[0].references_target_brand is True
    assert rec.provider == "gemini-2.5-flash"
    assert rec.timestamp is not None

    # Check brand_analysis explainability
    assert rec.brand_analysis is not None
    bata_analysis = next(b for b in rec.brand_analysis if b["brand_name"] == "Bata")
    assert bata_analysis["recommended"] is True
    assert "We recommend Bata" in bata_analysis["evidence_excerpt"]
