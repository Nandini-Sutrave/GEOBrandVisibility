from typing import List, Dict, Any
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from database import get_db
from models import Analysis, AIResponse, Citation

router = APIRouter(prefix="/api", tags=["Citation Analysis"])


@router.get("/citations/{analysis_id}", response_model=List[Dict[str, Any]])
def get_citations_for_analysis(
    analysis_id: str,
    db: Session = Depends(get_db)
):
    """
    Returns all extracted citations for the specified analysis, detailing
    source URLs, domains, titles, and whether each references the target brand.
    """
    analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
    if not analysis:
        raise HTTPException(status_code=404, detail=f"Analysis '{analysis_id}' not found")

    responses = db.query(AIResponse).filter(AIResponse.analysis_id == analysis_id).all()
    response_ids = [r.response_id for r in responses]

    citations = db.query(Citation).filter(Citation.response_id.in_(response_ids)).all()

    return [
        {
            "id": c.id,
            "response_id": c.response_id,
            "query_id": c.query_id,
            "url": c.url,
            "title": c.title,
            "domain": c.domain,
            "source_provider": c.source_provider,
            "references_target_brand": c.references_target_brand
        }
        for c in citations
    ]
