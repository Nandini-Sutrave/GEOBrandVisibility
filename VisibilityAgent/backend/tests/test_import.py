import pytest
from services.query_service import QueryService
from schemas import BenchmarkQueryInput, ImportQueriesRequest


def test_import_single_query(db_session):
    q = BenchmarkQueryInput(
        query_id="Q001",
        text="Best running shoes under 5000 in Mumbai",
        category="footwear",
        intent="commercial",
        use_case="running",
        target_audience="young adults",
        budget_or_tier="under 5000",
        location="Mumbai"
    )
    req = ImportQueriesRequest(
        target_brand="Bata",
        competitor_brands=["Nike", "Puma"],
        queries=[q]
    )
    res = QueryService.process_import(db_session, req)
    assert res.imported_query_count == 1
    assert "Q001" in res.query_ids
    assert res.target_brand == "Bata"
    assert res.competitors == ["Nike", "Puma"]
    assert len(res.validation_errors) == 0


def test_import_multiple_queries_with_extra_fields(db_session):
    queries = [
        BenchmarkQueryInput(
            query_id="Q001",
            text="Query 1",
            custom_extra_param="custom_value_agent1"
        ),
        BenchmarkQueryInput(
            query_id="Q002",
            query_text="Query 2 using query_text field",
            category="footwear"
        )
    ]
    req = ImportQueriesRequest(
        target_brand="Bata",
        competitor_brands=["Nike", "Adidas"],
        queries=queries
    )
    res = QueryService.process_import(db_session, req)
    assert res.imported_query_count == 2
    assert res.query_ids == ["Q001", "Q002"]


def test_duplicate_query_ids_detected(db_session):
    queries = [
        BenchmarkQueryInput(query_id="Q001", text="Query 1"),
        BenchmarkQueryInput(query_id="Q001", text="Duplicate Query 1")
    ]
    req = ImportQueriesRequest(
        target_brand="Bata",
        competitor_brands=["Nike"],
        queries=queries
    )
    res = QueryService.process_import(db_session, req)
    assert "Q001" in res.duplicate_info
    assert any("Duplicate query_id" in err for err in res.validation_errors)
    assert res.imported_query_count == 1


def test_target_brand_cannot_be_competitor():
    with pytest.raises(ValueError, match="cannot also be listed as a competitor"):
        ImportQueriesRequest(
            target_brand="Bata",
            competitor_brands=["Nike", "Bata"]
        )


def test_empty_target_brand_rejected():
    with pytest.raises(ValueError, match="Target brand name cannot be empty"):
        ImportQueriesRequest(
            target_brand="   ",
            competitor_brands=["Nike"]
        )
