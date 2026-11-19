from typing import List
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from database import get_db
from models import Analysis, ImportedQuery, AIResponse, BrandMention, Citation
from schemas import (
    ResponseDetailSchema,
    BrandMentionSchema,
    CitationSchema
)

router = APIRouter(prefix="/api", tags=["Response Viewer"])


@router.get("/responses/{analysis_id}", response_model=List[ResponseDetailSchema])
def get_responses_for_analysis(
    analysis_id: str,
    db: Session = Depends(get_db)
):
    """
    Returns full response records with query details, extracted brands,
    recommendations, evidence excerpts, and citations for an analysis.
    """
    analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
    if not analysis:
        raise HTTPException(status_code=404, detail=f"Analysis '{analysis_id}' not found")

    responses = db.query(AIResponse).filter(AIResponse.analysis_id == analysis_id).all()
    queries = {
        q.query_id: q
        for q in db.query(ImportedQuery).filter(ImportedQuery.analysis_id == analysis_id).all()
    }

    result: List[ResponseDetailSchema] = []

    for r in responses:
        q_obj = queries.get(r.query_id)
        original_q_dict = q_obj.original_query_json if q_obj else {}
        q_text = q_obj.query_text if q_obj else ""

        mentions = db.query(BrandMention).filter(BrandMention.response_id == r.response_id).all()
        citations = db.query(Citation).filter(Citation.response_id == r.response_id).all()

        mentioned_brands = [
            m.canonical_brand_name for m in mentions
            if m.mention_status == "mentioned"
        ]
        recommended_brands = [
            m.canonical_brand_name for m in mentions
            if m.recommendation_status == "explicitly_recommended"
        ]

        bm_schemas = [
            BrandMentionSchema(
                brand_name=m.brand_name,
                canonical_brand_name=m.canonical_brand_name,
                mention_status=m.mention_status,
                recommendation_status=m.recommendation_status,
                sentiment=m.sentiment,
                first_mention_position=m.first_mention_position,
                character_start=m.character_start,
                character_end=m.character_end,
                explicit_rank=m.explicit_rank,
                evidence_excerpt=m.evidence_excerpt,
                context=m.context
            )
            for m in mentions
        ]

        cit_schemas = [
            CitationSchema(
                url=c.url,
                title=c.title,
                domain=c.domain,
                source_provider=c.source_provider,
                references_target_brand=c.references_target_brand
            )
            for c in citations
        ]

        result.append(ResponseDetailSchema(
            query_id=r.query_id,
            response_id=r.response_id,
            original_query=original_q_dict,
            query_text=q_text,
            raw_response=r.raw_response,
            provider=r.provider,
            timestamp=r.timestamp.isoformat() if r.timestamp else "",
            grounding_used=r.grounding_used,
            generation_status=r.generation_status,
            extraction_status=r.extraction_status,
            error_type=r.error_type,
            error_message=r.error_message,
            mentioned_brands=mentioned_brands,
            recommended_brands=recommended_brands,
            brand_mentions=bm_schemas,
            citations=cit_schemas
        ))

    return result
