from unittest.mock import MagicMock
from services.query_service import QueryService
from services.response_collector import ResponseCollector
from schemas import BenchmarkQueryInput, ImportQueriesRequest
from providers.base import AIProvider, ProviderResult, GroundingSource
from models import AIResponse


class MockFailingProvider(AIProvider):
    def __init__(self, fail_query_id: str):
        self.fail_query_id = fail_query_id

    def generate_response(self, query_text: str) -> ProviderResult:
        if self.fail_query_id in query_text:
            return ProviderResult(
                success=False,
                error_type="TimeoutError",
                error_message="Gemini connection timed out"
            )
        return ProviderResult(
            success=True,
            raw_text="Nike and Bata are good shoes. We recommend Bata for running.",
            grounding_used=True,
            grounding_sources=[
                GroundingSource(url="https://bata.com/shoes", title="Bata Shoes", domain="bata.com")
            ]
        )


def test_partial_batch_success(db_session):
    queries = [
        BenchmarkQueryInput(query_id="Q001", text="Normal query about shoes"),
        BenchmarkQueryInput(query_id="Q002", text="FAIL_THIS query that will timeout")
    ]
    import_res = QueryService.process_import(
        db_session,
        ImportQueriesRequest(
            target_brand="Bata",
            competitor_brands=["Nike"],
            queries=queries
        )
    )

    collector = ResponseCollector(provider=MockFailingProvider(fail_query_id="FAIL_THIS"))
    analysis = collector.run_analysis(db_session, import_res.analysis_id)

    assert analysis.status == "partially_completed"
    assert analysis.generation_success_count == 1
    assert analysis.generation_failure_count == 1
    assert analysis.extraction_success_count == 1

    # Verify that the successful response was retained and not lost
    resp_q1 = db_session.query(AIResponse).filter(AIResponse.query_id == "Q001").first()
    assert resp_q1.generation_status == "succeeded"
    assert resp_q1.extraction_status == "succeeded"

    resp_q2 = db_session.query(AIResponse).filter(AIResponse.query_id == "Q002").first()
    assert resp_q2.generation_status == "failed"
    assert resp_q2.error_type == "TimeoutError"


def test_retry_failed_query(db_session):
    queries = [
        BenchmarkQueryInput(query_id="Q001", text="FAIL_THIS first time")
    ]
    import_res = QueryService.process_import(
        db_session,
        ImportQueriesRequest(
            target_brand="Bata",
            competitor_brands=["Nike"],
            queries=queries
        )
    )

    # First run fails
    collector_fail = ResponseCollector(provider=MockFailingProvider(fail_query_id="FAIL_THIS"))
    analysis = collector_fail.run_analysis(db_session, import_res.analysis_id)
    assert analysis.status == "failed"

    # Second run with working provider retries failed query
    class MockSucceedingProvider(AIProvider):
        def generate_response(self, query_text: str) -> ProviderResult:
            return ProviderResult(
                success=True,
                raw_text="Now Nike and Bata are available. We recommend Bata.",
                grounding_used=False
            )

    collector_success = ResponseCollector(provider=MockSucceedingProvider())
    updated_analysis = collector_success.run_analysis(
        db_session,
        import_res.analysis_id,
        retry_failed_only=True
    )

    assert updated_analysis.status == "completed"
    assert updated_analysis.generation_success_count == 1
    assert updated_analysis.generation_failure_count == 0
