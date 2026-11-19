from datetime import datetime, timezone
from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session
from models import Analysis, AIResponse, BrandMention, Citation, VisibilityMetric
from schemas import Agent3ResponseRecord, Agent4Payload, CitationSchema


class IntegrationService:
    @staticmethod
    def get_agent3_payload(db: Session, analysis_id: str) -> List[Agent3ResponseRecord]:
        """
        Builds standardized response-level records for Agent 3 (Evidence & Freshness Agent).
        Includes only successfully generated responses with raw text and real citations.
        """
        analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
        if not analysis:
            raise ValueError(f"Analysis '{analysis_id}' not found")

        # Query all responses that succeeded in generation
        responses = db.query(AIResponse).filter(
            AIResponse.analysis_id == analysis_id,
            AIResponse.generation_status == "succeeded"
        ).all()

        records: List[Agent3ResponseRecord] = []

        for r in responses:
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

            brand_analysis = [
                {
                    "brand_name": m.canonical_brand_name,
                    "mentioned": (m.mention_status == "mentioned"),
                    "recommended": (m.recommendation_status == "explicitly_recommended"),
                    "sentiment": m.sentiment,
                    "mention_position": m.first_mention_position,
                    "explicit_rank": m.explicit_rank,
                    "evidence_excerpt": m.evidence_excerpt,
                    "context": m.context
                }
                for m in mentions
                if m.mention_status == "mentioned"
            ]

            ts_iso = r.timestamp.isoformat() if r.timestamp else datetime.now(timezone.utc).isoformat()

            records.append(Agent3ResponseRecord(
                query_id=r.query_id,
                response_id=r.response_id,
                target_brand=analysis.target_brand,
                raw_response=r.raw_response or "",
                mentioned_brands=mentioned_brands,
                recommended_brands=recommended_brands,
                citations=cit_schemas,
                provider=r.provider,
                timestamp=ts_iso,
                brand_analysis=brand_analysis
            ))

        return records

    @staticmethod
    def get_agent4_payload(db: Session, analysis_id: str) -> Agent4Payload:
        """
        Builds standardized visibility metrics, competitor comparison, and query-level
        analysis payload for Agent 4 (Diagnosis & Recommendation Agent).
        """
        analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
        if not analysis:
            raise ValueError(f"Analysis '{analysis_id}' not found")

        metrics = db.query(VisibilityMetric).filter(VisibilityMetric.analysis_id == analysis_id).all()
        target_metric = next((m for m in metrics if m.is_target_brand), None)

        visibility_metrics_dict = {
            "mention_rate": target_metric.mention_rate if target_metric else None,
            "recommendation_rate": target_metric.recommendation_rate if target_metric else None,
            "average_mention_position": target_metric.average_mention_position if target_metric else None,
            "share_of_voice": target_metric.share_of_voice if target_metric else None,
            "citation_rate": target_metric.citation_rate if target_metric else None,
        }

        competitor_comparison = [
            {
                "brand_name": m.brand_name,
                "is_target_brand": m.is_target_brand,
                "mention_rate": m.mention_rate,
                "recommendation_rate": m.recommendation_rate,
                "average_mention_position": m.average_mention_position,
                "share_of_voice": m.share_of_voice,
                "citation_rate": m.citation_rate
            }
            for m in metrics
        ]

        # Query-level analysis for successful responses
        responses = db.query(AIResponse).filter(
            AIResponse.analysis_id == analysis_id,
            AIResponse.generation_status == "succeeded",
            AIResponse.extraction_status == "succeeded"
        ).all()

        query_level = []
        for r in responses:
            mentions = db.query(BrandMention).filter(BrandMention.response_id == r.response_id).all()
            citations = db.query(Citation).filter(Citation.response_id == r.response_id).all()

            target_mention = next(
                (m for m in mentions if m.canonical_brand_name.lower() == analysis.target_brand.lower()),
                None
            )

            all_mentioned = [m.canonical_brand_name for m in mentions if m.mention_status == "mentioned"]
            all_recommended = [m.canonical_brand_name for m in mentions if m.recommendation_status == "explicitly_recommended"]

            query_level.append({
                "query_id": r.query_id,
                "response_id": r.response_id,
                "mentioned": bool(target_mention and target_mention.mention_status == "mentioned"),
                "recommended": bool(target_mention and target_mention.recommendation_status == "explicitly_recommended"),
                "mention_position": target_mention.first_mention_position if target_mention else None,
                "explicit_rank": target_mention.explicit_rank if target_mention else None,
                "sentiment": target_mention.sentiment if target_mention else "neutral",
                "evidence_excerpt": target_mention.evidence_excerpt if target_mention else "",
                "mentioned_brands": all_mentioned,
                "recommended_brands": all_recommended,
                "citations": [
                    {
                        "url": c.url,
                        "title": c.title,
                        "domain": c.domain,
                        "source_provider": c.source_provider,
                        "references_target_brand": c.references_target_brand
                    }
                    for c in citations
                ]
            })

        summary = {
            "total_queries": analysis.total_queries,
            "successful_generations": analysis.generation_success_count,
            "failed_generations": analysis.generation_failure_count,
            "successful_extractions": analysis.extraction_success_count,
            "failed_extractions": analysis.extraction_failure_count,
            "successfully_analyzed_responses": len(responses)
        }

        return Agent4Payload(
            analysis_id=analysis.id,
            agent="Agent 2",
            status=analysis.status,
            target_brand=analysis.target_brand,
            competitors=analysis.competitor_brands or [],
            summary=summary,
            visibility_metrics=visibility_metrics_dict,
            competitor_comparison=competitor_comparison,
            query_level_analysis=query_level,
            generated_at=datetime.now(timezone.utc).isoformat()
        )
