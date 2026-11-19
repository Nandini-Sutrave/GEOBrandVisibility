import re
from typing import Dict, Any, Optional
from dataclasses import dataclass


@dataclass
class ClassificationResult:
    brand_name: str
    canonical_brand_name: str
    mention_status: str  # "mentioned" or "not_mentioned"
    recommendation_status: str  # "explicitly_recommended", "not_recommended", "unclear"
    sentiment: str  # "positive", "negative", "neutral", "mixed"
    evidence_excerpt: str
    context: str


class RecommendationClassifier:
    """
    Explainable brand recommendation and sentiment classifier with strict rules:
    - Mentioned != Recommended
    - Positive != Recommended
    - Neutral mentions are not recommendations
    - Explicit recommendations require concrete suggesting/recommending phrases
    - Verbatim evidence excerpts are preserved directly from source response
    """

    RECOMMENDATION_TRIGGERS = [
        r'\b(?:we\s+)?recommend(?:ed|s)?\b',
        r'\bhigher?\s+recommend(?:ation)?\b',
        r'\btop\s+pick\b',
        r'\bbest\s+(?:choice|option|running\s+shoe|pick|alternative)\b',
        r'\bideal\s+(?:choice|option|selection)\b',
        r'\bour\s+suggestion\b',
        r'\byou\s+should\s+(?:consider|buy|opt\s+for|choose|go\s+for)\b',
        r'\bgreatest\s+value\b',
        r'\bstandout\s+choice\b'
    ]

    POSITIVE_WORDS = [
        "excellent", "great", "dependable", "durable", "cushioning", "comfortable",
        "popular", "standout", "superior", "reliable", "quality", "loved", "favored",
        "affordable", "budget-friendly", "exceptional", "top-tier", "versatile"
    ]

    NEGATIVE_WORDS = [
        "expensive", "uncomfortable", "poor", "overpriced", "lacks", "durability issues",
        "stiff", "heavy", "inferior", "narrow", "outdated", "disappointing", "avoid"
    ]

    CONTRAST_WORDS = ["although", "however", "but", "though", "while", "yet", "nevertheless"]

    def classify(self, raw_response: str, canonical_name: str, sentence_excerpt: str) -> ClassificationResult:
        if not sentence_excerpt:
            return ClassificationResult(
                brand_name=canonical_name,
                canonical_brand_name=canonical_name,
                mention_status="not_mentioned",
                recommendation_status="not_recommended",
                sentiment="neutral",
                evidence_excerpt="",
                context=f"The brand {canonical_name} is not mentioned in the response."
            )

        excerpt_lower = sentence_excerpt.lower()
        full_lower = raw_response.lower()

        # 1. Determine Sentiment
        has_positive = any(re.search(rf'\b{re.escape(w)}\b', excerpt_lower) for w in self.POSITIVE_WORDS)
        has_negative = any(re.search(rf'\b{re.escape(w)}\b', excerpt_lower) for w in self.NEGATIVE_WORDS)
        has_contrast = any(re.search(rf'\b{re.escape(w)}\b', excerpt_lower) for w in self.CONTRAST_WORDS)

        if (has_positive and has_negative) or (has_positive and has_contrast and has_negative):
            sentiment = "mixed"
        elif has_positive and not has_negative:
            sentiment = "positive"
        elif has_negative and not has_positive:
            sentiment = "negative"
        else:
            sentiment = "neutral"

        # 2. Determine Recommendation Status
        # An explicit recommendation requires directive suggesting phrases targeted at this brand
        is_explicitly_recommended = False
        target_name_lower = canonical_name.lower()

        # Check if the sentence or adjacent clause containing the brand has recommendation trigger
        for trigger in self.RECOMMENDATION_TRIGGERS:
            # Pattern checking trigger near brand name
            pattern = rf'{trigger}.{{0,70}}\b{re.escape(target_name_lower)}\b|\b{re.escape(target_name_lower)}\b.{{0,70}}{trigger}'
            if re.search(pattern, excerpt_lower):
                is_explicitly_recommended = True
                break

        # Also check whole response for direct recommendations mentioning this brand
        if not is_explicitly_recommended:
            for trigger in self.RECOMMENDATION_TRIGGERS:
                pattern = rf'{trigger}.{{0,50}}\b{re.escape(target_name_lower)}\b|\b{re.escape(target_name_lower)}\b.{{0,50}}{trigger}'
                if re.search(pattern, full_lower):
                    is_explicitly_recommended = True
                    break

        if is_explicitly_recommended:
            recommendation_status = "explicitly_recommended"
            context = f"{canonical_name} is explicitly recommended as a suggested option with {sentiment} sentiment."
        elif sentiment == "negative":
            recommendation_status = "not_recommended"
            context = f"{canonical_name} is mentioned with negative critique and is not recommended."
        elif sentiment == "mixed":
            recommendation_status = "unclear"
            context = f"{canonical_name} is presented with mixed feedback; recommendation is context-dependent."
        else:
            recommendation_status = "not_recommended"
            context = f"{canonical_name} is mentioned in an informative/descriptive capacity without explicit recommendation."

        return ClassificationResult(
            brand_name=canonical_name,
            canonical_brand_name=canonical_name,
            mention_status="mentioned",
            recommendation_status=recommendation_status,
            sentiment=sentiment,
            evidence_excerpt=sentence_excerpt.strip(),
            context=context
        )
