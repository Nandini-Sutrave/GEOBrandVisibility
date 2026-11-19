from datetime import datetime, timezone
from typing import List, Dict, Any, Optional
from dataclasses import dataclass


@dataclass
class SingleBrandMetrics:
    brand_name: str
    is_target_brand: bool
    mention_rate: Optional[float]
    recommendation_rate: Optional[float]
    average_mention_position: Optional[float]
    share_of_voice: Optional[float]
    citation_rate: Optional[float]
    numerator_metadata: Dict[str, Any]
    denominator_metadata: Dict[str, Any]


class VisibilityService:
    """
    Computes brand visibility metrics according to fixed mathematical formulas:
    - N: count of successfully generated AND successfully extracted responses.
    - Mention Rate = (responses mentioning Brand / N) * 100
    - Recommendation Rate = (responses explicitly recommending Brand / N) * 100
    - Average Mention Position = Sum(positions) / responses mentioning Brand (null if not mentioned)
    - Share of Voice = (Brand presence count / Total presence counts of target + competitors) * 100 (null if denominator 0)
    - Citation Rate = (responses with >= 1 brand citation / N) * 100 (0.0 if N > 0 and 0 citations, null if N == 0)
    """

    @staticmethod
    def calculate_metrics(
        target_brand: str,
        competitor_brands: List[str],
        successful_responses_data: List[Dict[str, Any]]
    ) -> Dict[str, SingleBrandMetrics]:
        """
        successful_responses_data: List of dicts representing each successfully analyzed response:
        [
            {
                "response_id": "...",
                "mentioned_brands": ["Nike", "Bata"],
                "recommended_brands": ["Bata"],
                "positions": {"Nike": 1, "Bata": 2},
                "brand_citations": {"Bata": True, "Nike": False} # whether >=1 citation references this brand
            }
        ]
        """
        N = len(successful_responses_data)
        all_brands = [target_brand] + competitor_brands
        metrics_by_brand: Dict[str, SingleBrandMetrics] = {}

        if N == 0:
            for brand in all_brands:
                is_target = (brand.lower() == target_brand.lower())
                metrics_by_brand[brand] = SingleBrandMetrics(
                    brand_name=brand,
                    is_target_brand=is_target,
                    mention_rate=None,
                    recommendation_rate=None,
                    average_mention_position=None,
                    share_of_voice=None,
                    citation_rate=None,
                    numerator_metadata={"N": 0, "reason": "No successfully analyzed responses"},
                    denominator_metadata={"N": 0}
                )
            return metrics_by_brand

        # 1. Calculate Presence Counts and Share of Voice Denominator
        presence_counts: Dict[str, int] = {b: 0 for b in all_brands}
        for resp in successful_responses_data:
            mentioned = {m.lower() for m in resp.get("mentioned_brands", [])}
            for b in all_brands:
                if b.lower() in mentioned:
                    presence_counts[b] += 1

        total_presence_count = sum(presence_counts.values())

        # 2. Compute individual metrics for each tracked brand
        for brand in all_brands:
            is_target = (brand.lower() == target_brand.lower())
            b_lower = brand.lower()

            # Mention Rate
            responses_mentioning = 0
            # Recommendation Rate
            responses_recommending = 0
            # Average Mention Position
            position_sum = 0
            positions_counted = 0
            # Citation Rate
            responses_with_citation = 0

            for resp in successful_responses_data:
                m_set = {m.lower() for m in resp.get("mentioned_brands", [])}
                r_set = {r.lower() for r in resp.get("recommended_brands", [])}
                pos_map = {k.lower(): v for k, v in resp.get("positions", {}).items()}
                cit_map = {k.lower(): v for k, v in resp.get("brand_citations", {}).items()}

                if b_lower in m_set:
                    responses_mentioning += 1
                    pos = pos_map.get(b_lower)
                    if pos is not None and pos > 0:
                        position_sum += pos
                        positions_counted += 1

                if b_lower in r_set:
                    responses_recommending += 1

                if cit_map.get(b_lower, False):
                    responses_with_citation += 1

            # Mention Rate = (responses_mentioning / N) * 100
            mention_rate = round((responses_mentioning / N) * 100, 2)

            # Recommendation Rate = (responses_recommending / N) * 100
            recommendation_rate = round((responses_recommending / N) * 100, 2)

            # Average Mention Position = position_sum / responses_mentioning
            # If not mentioned in any response, return None (null)
            if responses_mentioning > 0 and positions_counted > 0:
                avg_position = round(position_sum / positions_counted, 2)
            else:
                avg_position = None

            # Share of Voice = (presence / total_presence) * 100
            if total_presence_count > 0:
                share_of_voice = round((presence_counts[brand] / total_presence_count) * 100, 2)
            else:
                share_of_voice = None

            # Citation Rate = (responses_with_citation / N) * 100
            # Return 0.0 if no citations for this brand and N > 0
            citation_rate = round((responses_with_citation / N) * 100, 2)

            metrics_by_brand[brand] = SingleBrandMetrics(
                brand_name=brand,
                is_target_brand=is_target,
                mention_rate=mention_rate,
                recommendation_rate=recommendation_rate,
                average_mention_position=avg_position,
                share_of_voice=share_of_voice,
                citation_rate=citation_rate,
                numerator_metadata={
                    "responses_mentioning": responses_mentioning,
                    "responses_recommending": responses_recommending,
                    "position_sum": position_sum,
                    "positions_counted": positions_counted,
                    "brand_presence": presence_counts[brand],
                    "responses_with_citation": responses_with_citation
                },
                denominator_metadata={
                    "N": N,
                    "total_presence_count": total_presence_count
                }
            )

        return metrics_by_brand
