import re
from typing import List, Dict, Optional, Tuple
from dataclasses import dataclass


@dataclass
class PositionResult:
    canonical_brand_name: str
    first_mention_position: Optional[int]  # 1-based order of first appearance among tracked brands
    character_start: Optional[int]
    character_end: Optional[int]
    explicit_rank: Optional[int]  # Only present when an explicit numbered/ranked list exists


class PositionExtractor:
    def __init__(self, tracked_brands: List[str]):
        # Keep canonical names
        self.tracked_brands = [b.strip() for b in tracked_brands if b.strip()]

    def extract_positions(self, raw_text: str) -> Dict[str, PositionResult]:
        """
        Calculates:
        1. First mention position (1, 2, 3...) based on character index order of distinct tracked brands.
        2. Explicit recommendation ranking (1, 2, 3...) ONLY if the response contains an explicit
           numbered or ranked recommendation list. Otherwise explicit_rank is None (null).
        """
        results: Dict[str, PositionResult] = {}
        if not raw_text:
            for b in self.tracked_brands:
                results[b] = PositionResult(
                    canonical_brand_name=b,
                    first_mention_position=None,
                    character_start=None,
                    character_end=None,
                    explicit_rank=None
                )
            return results

        # 1. Find the earliest mention span of each tracked brand
        earliest_spans: Dict[str, Tuple[int, int]] = {}
        for brand in self.tracked_brands:
            escaped = re.escape(brand)
            match = re.search(rf'\b{escaped}\b', raw_text, re.IGNORECASE)
            if match:
                earliest_spans[brand] = match.span()

        # Sort brands that appeared by their start position
        sorted_by_appearance = sorted(earliest_spans.keys(), key=lambda b: earliest_spans[b][0])
        first_mention_positions: Dict[str, int] = {
            brand: idx + 1 for idx, brand in enumerate(sorted_by_appearance)
        }

        # 2. Extract Explicit Recommendation Ranking
        # Check for patterns like:
        # 1. Nike
        # 2. Puma
        # or "Rank 1: Nike"
        explicit_rankings = self._extract_explicit_rankings(raw_text)

        # Build final PositionResult for each tracked brand
        for brand in self.tracked_brands:
            span = earliest_spans.get(brand)
            results[brand] = PositionResult(
                canonical_brand_name=brand,
                first_mention_position=first_mention_positions.get(brand),
                character_start=span[0] if span else None,
                character_end=span[1] if span else None,
                explicit_rank=explicit_rankings.get(brand)  # None if not explicitly ranked
            )

        return results

    def _extract_explicit_rankings(self, raw_text: str) -> Dict[str, int]:
        """
        Parses explicit ranked lists from the text.
        Returns a dictionary mapping canonical_brand_name -> int rank.
        Only counts as explicit ranking if there are structured numbered entries (1., 2., or Rank 1).
        """
        rankings: Dict[str, int] = {}

        # Pattern 1: Numbered lines: e.g. "^1. [**]Nike" or "1) Nike"
        line_pattern = re.compile(
            r'^\s*(\d+)[\.\)]\s*(?:\*\*)?(?:\[)?([A-Za-z0-9\s\-]+?)(?:\]|\:|\*\*|\-|\n|$)',
            re.MULTILINE
        )

        for match in line_pattern.finditer(raw_text):
            rank_num = int(match.group(1))
            brand_candidate = match.group(2).strip()
            for brand in self.tracked_brands:
                if re.search(rf'\b{re.escape(brand)}\b', brand_candidate, re.IGNORECASE):
                    if brand not in rankings:
                        rankings[brand] = rank_num

        # Pattern 2: "Rank 1: Nike" or "Rank #1: Nike"
        rank_pattern = re.compile(
            r'\b(?:rank|position|place)\s*#?(\d+)[:\s\-]+(?:\*\*)?([A-Za-z0-9\s\-]+?)(?:\*\*|\.|\n|$)',
            re.IGNORECASE
        )
        for match in rank_pattern.finditer(raw_text):
            rank_num = int(match.group(1))
            brand_candidate = match.group(2).strip()
            for brand in self.tracked_brands:
                if re.search(rf'\b{re.escape(brand)}\b', brand_candidate, re.IGNORECASE):
                    if brand not in rankings:
                        rankings[brand] = rank_num

        return rankings
