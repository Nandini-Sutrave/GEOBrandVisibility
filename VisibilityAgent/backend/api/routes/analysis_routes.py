from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from database import get_db
from dependencies import get_response_collector
from models import Analysis, AIResponse
from schemas import (
    RunAnalysisRequest,
    AnalysisStatusResponse
)
from services.response_collector import ResponseCollector

router = APIRouter(prefix="/api", tags=["Analysis Execution"])


@router.post("/run-analysis", response_model=AnalysisStatusResponse)
def run_analysis(
    req: RunAnalysisRequest,
    db: Session = Depends(get_db),
    collector: ResponseCollector = Depends(get_response_collector)
):
    """
    Executes Agent 2 analysis for the specified analysis_id:
    - Queries Gemini for each imported benchmark query
    - Extracts brand mentions and sentiment
    - Classifies explicit recommendations and verbatim excerpts
    - Calculates first mention position and explicit rankings
    - Extracts source citations
    - Calculates visibility metrics using exact formulas
    """
    try:
        analysis = collector.run_analysis(
            db=db,
            analysis_id=req.analysis_id,
            retry_failed_only=req.retry_failed_only or False
        )
        return _format_status(analysis, db)
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Analysis execution error: {str(e)}")


@router.get("/analysis/{analysis_id}", response_model=AnalysisStatusResponse)
def get_analysis_status(
    analysis_id: str,
    db: Session = Depends(get_db)
):
    """
    Returns live execution status, query counts, generation and extraction stats.
    """
    analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
    if not analysis:
        raise HTTPException(status_code=404, detail=f"Analysis '{analysis_id}' not found")
    return _format_status(analysis, db)


@router.post("/analysis/{analysis_id}/retry", response_model=AnalysisStatusResponse)
def retry_failed_analysis(
    analysis_id: str,
    db: Session = Depends(get_db),
    collector: ResponseCollector = Depends(get_response_collector)
):
    """
    Retries only the failed generation or extraction items in an analysis without duplicating records.
    """
    try:
        analysis = collector.run_analysis(
            db=db,
            analysis_id=analysis_id,
            retry_failed_only=True
        )
        return _format_status(analysis, db)
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Retry execution error: {str(e)}")


def _format_status(analysis: Analysis, db: Session) -> AnalysisStatusResponse:
    successful_analyzed = db.query(AIResponse).filter(
        AIResponse.analysis_id == analysis.id,
        AIResponse.generation_status == "succeeded",
        AIResponse.extraction_status == "succeeded"
    ).count()

    return AnalysisStatusResponse(
        analysis_id=analysis.id,
        status=analysis.status,
        target_brand=analysis.target_brand,
        competitor_brands=analysis.competitor_brands or [],
        provider=analysis.provider,
        total_queries=analysis.total_queries,
        generation_success_count=analysis.generation_success_count,
        generation_failure_count=analysis.generation_failure_count,
        extraction_success_count=analysis.extraction_success_count,
        extraction_failure_count=analysis.extraction_failure_count,
        successfully_analyzed_responses=successful_analyzed,
        created_at=analysis.created_at.isoformat() if analysis.created_at else "",
        updated_at=analysis.updated_at.isoformat() if analysis.updated_at else ""
    )
