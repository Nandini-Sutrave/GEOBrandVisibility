from datetime import datetime, timezone
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from database import get_db
from models import Analysis, VisibilityMetric, AIResponse
from schemas import (
    VisibilityResponseSchema,
    BrandMetricDetailSchema
)

router = APIRouter(prefix="/api", tags=["Visibility Metrics"])

FORMULA_METADATA = {
    "mention_rate": "Mention Rate = (Number of successfully analyzed responses mentioning Brand / N) * 100",
    "recommendation_rate": "Recommendation Rate = (Number of successfully analyzed responses explicitly recommending Brand / N) * 100",
    "average_mention_position": "Average Mention Position = Sum of Brand first-mention positions / Number of successful responses mentioning Brand (null if not mentioned)",
    "share_of_voice": "Share of Voice = (Brand presence count / Total presence counts of target and configured competitors) * 100 (null if denominator 0)",
    "citation_rate": "Citation Rate = (Number of successful responses with >= 1 Brand citation / N) * 100 (0.0 if N > 0 and 0 citations)",
    "denominator_definition": "N = Number of successfully generated AND successfully extracted AI responses. Failed operations are strictly excluded."
}


@router.get("/visibility/{analysis_id}", response_model=VisibilityResponseSchema)
def get_visibility_metrics(
    analysis_id: str,
    db: Session = Depends(get_db)
):
    """
    Returns calculated visibility metrics and competitor comparison for an analysis.
    """
    analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
    if not analysis:
        raise HTTPException(status_code=404, detail=f"Analysis '{analysis_id}' not found")

    metrics = db.query(VisibilityMetric).filter(VisibilityMetric.analysis_id == analysis_id).all()
    if not metrics:
        raise HTTPException(
            status_code=404,
            detail=f"Visibility metrics have not been calculated yet for analysis '{analysis_id}'. Run the analysis first."
        )

    target_metric = next((m for m in metrics if m.is_target_brand), None)
    competitor_metrics = [m for m in metrics if not m.is_target_brand]

    def _to_schema(m: VisibilityMetric) -> BrandMetricDetailSchema:
        return BrandMetricDetailSchema(
            brand_name=m.brand_name,
            is_target_brand=m.is_target_brand,
            mention_rate=m.mention_rate,
            recommendation_rate=m.recommendation_rate,
            average_mention_position=m.average_mention_position,
            share_of_voice=m.share_of_voice,
            citation_rate=m.citation_rate,
            numerator_metadata=m.numerator_metadata,
            denominator_metadata=m.denominator_metadata
        )

    successful_count = db.query(AIResponse).filter(
        AIResponse.analysis_id == analysis_id,
        AIResponse.generation_status == "succeeded",
        AIResponse.extraction_status == "succeeded"
    ).count()

    summary = {
        "total_queries": analysis.total_queries,
        "successful_generations": analysis.generation_success_count,
        "failed_generations": analysis.generation_failure_count,
        "successful_extractions": analysis.extraction_success_count,
        "failed_extractions": analysis.extraction_failure_count,
        "successfully_analyzed_responses": successful_count
    }

    calc_time = (
        metrics[0].calculated_at.isoformat()
        if metrics and metrics[0].calculated_at
        else datetime.now(timezone.utc).isoformat()
    )

    return VisibilityResponseSchema(
        analysis_id=analysis.id,
        target_brand=analysis.target_brand,
        competitors=analysis.competitor_brands or [],
        target_brand_metrics=_to_schema(target_metric) if target_metric else BrandMetricDetailSchema(
            brand_name=analysis.target_brand,
            is_target_brand=True
        ),
        competitor_metrics=[_to_schema(c) for c in competitor_metrics],
        summary=summary,
        formula_metadata=FORMULA_METADATA,
        calculated_at=calc_time
    )
