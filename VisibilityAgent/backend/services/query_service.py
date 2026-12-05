import uuid
from typing import List, Dict, Any, Tuple
from sqlalchemy.orm import Session
from models import Analysis, ImportedQuery
from schemas import BenchmarkQueryInput, ImportQueriesRequest, ImportQueriesResponse


class QueryService:
    @staticmethod
    def process_import(
        db: Session,
        req: ImportQueriesRequest
    ) -> ImportQueriesResponse:
        """
        Validates brand configuration, creates Analysis record, and stores
        imported benchmark queries while preserving all original fields and query_id.
        """
        target_brand = req.target_brand.strip()
        competitors = [c.strip() for c in req.competitor_brands if c.strip()]
        queries = req.queries or []

        duplicate_info: List[str] = []
        validation_errors: List[str] = []
        valid_queries: List[BenchmarkQueryInput] = []
        seen_query_ids = set()

        # Check queries
        for idx, q in enumerate(queries):
            qid = (q.query_id or "").strip()
            if not qid:
                validation_errors.append(f"Query at index {idx} has empty query_id")
                continue
            if qid in seen_query_ids:
                duplicate_info.append(qid)
                validation_errors.append(f"Duplicate query_id detected: '{qid}'")
                continue
            seen_query_ids.add(qid)

            text = q.resolved_text
            if not text:
                validation_errors.append(f"Query '{qid}' has empty query text")
                continue

            valid_queries.append(q)

        analysis_id = f"A-{uuid.uuid4().hex[:8]}"

        # Create Analysis record
        analysis = Analysis(
            id=analysis_id,
            status="pending",
            target_brand=target_brand,
            competitor_brands=competitors,
            provider=req.provider or "gemini",
            total_queries=len(valid_queries),
            generation_success_count=0,
            generation_failure_count=0,
            extraction_success_count=0,
            extraction_failure_count=0
        )
        db.add(analysis)
        db.flush()

        saved_query_ids = []
        for q in valid_queries:
            raw_dict = q.model_dump()
            imported_q = ImportedQuery(
                analysis_id=analysis_id,
                query_id=q.query_id.strip(),
                original_query_json=raw_dict,
                query_text=q.resolved_text,
                category=q.category,
                intent=q.intent,
                use_case=q.use_case,
                target_audience=q.target_audience,
                budget_or_tier=q.budget_or_tier,
                location=q.location
            )
            db.add(imported_q)
            saved_query_ids.append(q.query_id.strip())

        db.commit()

        return ImportQueriesResponse(
            analysis_id=analysis_id,
            imported_query_count=len(saved_query_ids),
            query_ids=saved_query_ids,
            target_brand=target_brand,
            competitors=competitors,
            duplicate_info=duplicate_info,
            validation_errors=validation_errors,
            status="pending"
        )
