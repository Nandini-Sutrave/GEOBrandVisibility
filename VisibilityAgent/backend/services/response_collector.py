import logging
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional
from sqlalchemy.orm import Session
from models import Analysis, ImportedQuery, AIResponse, BrandMention, Citation, VisibilityMetric
from providers.base import AIProvider
from providers.gemini_provider import GeminiProvider
from services.brand_extractor import BrandExtractor
from services.recommendation_classifier import RecommendationClassifier
from services.position_extractor import PositionExtractor
from services.citation_extractor import CitationExtractor
from services.visibility_service import VisibilityService

logger = logging.getLogger(__name__)


def utc_now():
    return datetime.now(timezone.utc)


class ResponseCollector:
    def __init__(self, provider: Optional[AIProvider] = None):
        self.provider = provider or GeminiProvider()

    def run_analysis(
        self,
        db: Session,
        analysis_id: str,
        retry_failed_only: bool = False
    ) -> Analysis:
        """
        Executes full pipeline for an analysis:
        1. Fetch imported queries
        2. Collect AI responses (Gemini)
        3. Extract brands & classify recommendations
        4. Extract first-mention positions and explicit rankings
        5. Extract citations
        6. Calculate visibility metrics
        7. Update analysis status and counters
        """
        analysis = db.query(Analysis).filter(Analysis.id == analysis_id).first()
        if not analysis:
            raise ValueError(f"Analysis '{analysis_id}' not found")

        analysis.status = "running"
        analysis.updated_at = utc_now()
        db.commit()

        target_brand = analysis.target_brand
        competitor_brands = analysis.competitor_brands or []
        tracked_brands = [target_brand] + competitor_brands

        # Extractors
        brand_extractor = BrandExtractor(target_brand, competitor_brands)
        recom_classifier = RecommendationClassifier()
        pos_extractor = PositionExtractor(tracked_brands)
        citation_extractor = CitationExtractor(target_brand)

        # Queries to run
        queries = db.query(ImportedQuery).filter(ImportedQuery.analysis_id == analysis_id).all()

        for q in queries:
            response_id = f"R-{analysis.id}-{q.query_id}"
            existing_resp = db.query(AIResponse).filter(AIResponse.response_id == response_id).first()

            if retry_failed_only and existing_resp:
                # If generation and extraction both succeeded previously, skip
                if existing_resp.generation_status == "succeeded" and existing_resp.extraction_status == "succeeded":
                    continue

            # 1. AI Response Generation
            try:
                gen_result = self.provider.generate_response(q.query_text)
            except Exception as e:
                logger.error(f"Unexpected generation failure for query {q.query_id}: {e}")
                gen_result = None
                gen_error_type = type(e).__name__
                gen_error_msg = str(e)

            if not existing_resp:
                existing_resp = AIResponse(
                    response_id=response_id,
                    analysis_id=analysis.id,
                    query_id=q.query_id,
                    provider=getattr(self.provider, "model", "gemini"),
                    timestamp=utc_now()
                )
                db.add(existing_resp)

            if not gen_result or not gen_result.success:
                existing_resp.generation_status = "failed"
                existing_resp.extraction_status = "pending"
                existing_resp.error_type = gen_result.error_type if gen_result else gen_error_type
                existing_resp.error_message = gen_result.error_message if gen_result else gen_error_msg
                db.flush()
                continue  # Query failure does not crash the complete batch

            # Generation succeeded
            existing_resp.generation_status = "succeeded"
            existing_resp.raw_response = gen_result.raw_text or ""
            existing_resp.provider = gen_result.provider_name
            existing_resp.grounding_used = gen_result.grounding_used
            existing_resp.error_type = None
            existing_resp.error_message = None
            db.flush()

            # 2. Extraction Pipeline
            try:
                # Clear previous mentions/citations if retrying
                db.query(BrandMention).filter(BrandMention.response_id == response_id).delete()
                db.query(Citation).filter(Citation.response_id == response_id).delete()

                raw_text = existing_resp.raw_response or ""

                # A. Extract mentions
                extracted_mentions = brand_extractor.extract_mentions(raw_text)

                # B. Extract positions and explicit ranks
                positions_map = pos_extractor.extract_positions(raw_text)

                # C. Extract citations from grounding sources
                extracted_citations = citation_extractor.extract_citations(
                    gen_result.grounding_sources,
                    raw_text
                )
                for cit in extracted_citations:
                    c_record = Citation(
                        response_id=response_id,
                        query_id=q.query_id,
                        url=cit.url,
                        title=cit.title,
                        domain=cit.domain,
                        source_provider=cit.source_provider,
                        references_target_brand=cit.references_target_brand
                    )
                    db.add(c_record)

                # D. Store Brand Mention classifications
                # We save records for all tracked brands present or mentioned
                mentioned_canonical_set = {m.canonical_brand_name for m in extracted_mentions}

                for b in tracked_brands:
                    pos_info = positions_map.get(b)
                    if b in mentioned_canonical_set:
                        # Find primary mention excerpt
                        excerpt = ""
                        for m in extracted_mentions:
                            if m.canonical_brand_name.lower() == b.lower():
                                excerpt = m.sentence_excerpt
                                break

                        classification = recom_classifier.classify(raw_text, b, excerpt)

                        bm = BrandMention(
                            response_id=response_id,
                            brand_name=b,
                            canonical_brand_name=b,
                            mention_status="mentioned",
                            recommendation_status=classification.recommendation_status,
                            sentiment=classification.sentiment,
                            first_mention_position=pos_info.first_mention_position if pos_info else None,
                            character_start=pos_info.character_start if pos_info else None,
                            character_end=pos_info.character_end if pos_info else None,
                            explicit_rank=pos_info.explicit_rank if pos_info else None,
                            evidence_excerpt=classification.evidence_excerpt,
                            context=classification.context
                        )
                    else:
                        # Brand not mentioned
                        bm = BrandMention(
                            response_id=response_id,
                            brand_name=b,
                            canonical_brand_name=b,
                            mention_status="not_mentioned",
                            recommendation_status="not_recommended",
                            sentiment="neutral",
                            first_mention_position=None,
                            character_start=None,
                            character_end=None,
                            explicit_rank=None,
                            evidence_excerpt="",
                            context=f"{b} is not mentioned in the AI response."
                        )
                    db.add(bm)

                existing_resp.extraction_status = "succeeded"
                db.flush()

            except Exception as ext_err:
                logger.error(f"Extraction failed for response {response_id}: {ext_err}", exc_info=True)
                existing_resp.extraction_status = "failed"
                existing_resp.error_type = type(ext_err).__name__
                existing_resp.error_message = str(ext_err)
                db.flush()

        # 3. Recalculate Aggregates and Visibility Metrics
        all_responses = db.query(AIResponse).filter(AIResponse.analysis_id == analysis_id).all()
        gen_success = sum(1 for r in all_responses if r.generation_status == "succeeded")
        gen_fail = sum(1 for r in all_responses if r.generation_status == "failed")
        ext_success = sum(1 for r in all_responses if r.extraction_status == "succeeded")
        ext_fail = sum(1 for r in all_responses if r.extraction_status == "failed")

        analysis.total_queries = len(queries)
        analysis.generation_success_count = gen_success
        analysis.generation_failure_count = gen_fail
        analysis.extraction_success_count = ext_success
        analysis.extraction_failure_count = ext_fail

        # Prepare successful data for VisibilityService
        successful_data = []
        for r in all_responses:
            if r.generation_status == "succeeded" and r.extraction_status == "succeeded":
                mentions = db.query(BrandMention).filter(BrandMention.response_id == r.response_id).all()
                citations = db.query(Citation).filter(Citation.response_id == r.response_id).all()

                m_brands = [m.canonical_brand_name for m in mentions if m.mention_status == "mentioned"]
                r_brands = [m.canonical_brand_name for m in mentions if m.recommendation_status == "explicitly_recommended"]
                pos_dict = {
                    m.canonical_brand_name: m.first_mention_position
                    for m in mentions if m.first_mention_position is not None
                }

                # Brand citations map: does any citation reference this brand?
                # Target brand has dedicated flag references_target_brand
                brand_cit_map: Dict[str, bool] = {
                    target_brand: any(c.references_target_brand for c in citations)
                }
                for comp in competitor_brands:
                    brand_cit_map[comp] = any(
                        comp.lower() in (c.url + " " + (c.title or "")).lower()
                        for c in citations
                    )

                successful_data.append({
                    "response_id": r.response_id,
                    "mentioned_brands": m_brands,
                    "recommended_brands": r_brands,
                    "positions": pos_dict,
                    "brand_citations": brand_cit_map
                })

        # Calculate metrics using fixed formulas
        metrics_by_brand = VisibilityService.calculate_metrics(
            target_brand=target_brand,
            competitor_brands=competitor_brands,
            successful_responses_data=successful_data
        )

        # Clear old metrics and save new
        db.query(VisibilityMetric).filter(VisibilityMetric.analysis_id == analysis_id).delete()
        for brand_name, m_data in metrics_by_brand.items():
            vm = VisibilityMetric(
                analysis_id=analysis_id,
                brand_name=brand_name,
                is_target_brand=m_data.is_target_brand,
                mention_rate=m_data.mention_rate,
                recommendation_rate=m_data.recommendation_rate,
                average_mention_position=m_data.average_mention_position,
                share_of_voice=m_data.share_of_voice,
                citation_rate=m_data.citation_rate,
                numerator_metadata=m_data.numerator_metadata,
                denominator_metadata=m_data.denominator_metadata,
                calculated_at=utc_now()
            )
            db.add(vm)

        # Determine overall analysis status
        total_q = len(queries)
        if ext_success == total_q and total_q > 0:
            analysis.status = "completed"
        elif ext_success > 0:
            analysis.status = "partially_completed"
        else:
            analysis.status = "failed"

        analysis.updated_at = utc_now()
        db.commit()
        db.refresh(analysis)
        return analysis
