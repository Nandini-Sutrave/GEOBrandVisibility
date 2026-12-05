import re
from typing import List, Dict, Any, Optional
from dataclasses import dataclass


@dataclass
class ExtractedMention:
    brand_name: str
    canonical_brand_name: str
    character_start: int
    character_end: int
    matched_text: str
    sentence_excerpt: str
    is_target: bool
    is_competitor: bool


# Canonical brand alias mappings for footwear and standard brands
DEFAULT_ALIASES = {
    "nike": ["nike", "nike air", "nike running", "nike athletic"],
    "puma": ["puma", "puma running", "puma motorsport"],
    "adidas": ["adidas", "adidas originals", "adidas performance"],
    "bata": ["bata", "bata footwear", "bata india", "bata shoes"],
    "campus": ["campus", "campus activewear", "campus shoes"],
    "asian": ["asian", "asian footwear", "asian shoes"],
    "sparx": ["sparx", "sparx shoes"],
    "woodland": ["woodland", "woodland footwear"],
    "reebok": ["reebok", "reebok crossfit"],
    "asics": ["asics", "asics gel"],
    "skechers": ["skechers", "skechers go walk"]
}


class BrandExtractor:
    def __init__(self, target_brand: str, competitor_brands: List[str], custom_aliases: Optional[Dict[str, List[str]]] = None):
        self.target_brand = target_brand.strip()
        self.competitor_brands = [c.strip() for c in competitor_brands if c.strip()]
        self.aliases = dict(DEFAULT_ALIASES)
        if custom_aliases:
            self.aliases.update({k.lower(): v for k, v in custom_aliases.items()})

        # Ensure target and competitor brands have alias entries
        for brand in [self.target_brand] + self.competitor_brands:
            b_lower = brand.lower()
            if b_lower not in self.aliases:
                self.aliases[b_lower] = [b_lower]
            elif b_lower not in self.aliases[b_lower]:
                self.aliases[b_lower].append(b_lower)

    def extract_mentions(self, text: str) -> List[ExtractedMention]:
        """
        Extracts verified brand mentions from response text using dictionary matching
        with word boundaries, alias normalization, and sentence boundary extraction.
        """
        if not text:
            return []

        sentences = re.split(r'(?<=[.!?])\s+', text)
        mentions: List[ExtractedMention] = []

        all_tracked = [self.target_brand] + self.competitor_brands
        brand_map = {b.lower(): b for b in all_tracked}

        # Search for each tracked brand and its aliases
        for canonical_lower, canonical_name in brand_map.items():
            patterns = self.aliases.get(canonical_lower, [canonical_lower])
            # Sort patterns longest first so longer aliases match before sub-parts
            sorted_patterns = sorted(patterns, key=len, reverse=True)

            found_spans = []
            for pat in sorted_patterns:
                escaped = re.escape(pat)
                regex = re.compile(rf'\b{escaped}\b', re.IGNORECASE)
                for match in regex.finditer(text):
                    start, end = match.span()
                    # Check overlap with existing spans for this brand
                    if any(s <= start < e or s < end <= e for s, e in found_spans):
                        continue
                    found_spans.append((start, end))

                    # Find containing sentence for excerpt
                    matched_sentence = ""
                    for s in sentences:
                        if match.group(0) in s:
                            matched_sentence = s.strip()
                            break
                    if not matched_sentence:
                        # Fallback to surrounding character window
                        w_start = max(0, start - 60)
                        w_end = min(len(text), end + 60)
                        matched_sentence = text[w_start:w_end].strip()

                    is_target = (canonical_lower == self.target_brand.lower())
                    is_competitor = (canonical_name in self.competitor_brands)

                    mentions.append(ExtractedMention(
                        brand_name=match.group(0),
                        canonical_brand_name=canonical_name,
                        character_start=start,
                        character_end=end,
                        matched_text=text[start:end],
                        sentence_excerpt=matched_sentence,
                        is_target=is_target,
                        is_competitor=is_competitor
                    ))

        # Sort mentions by character start offset
        mentions.sort(key=lambda m: m.character_start)
        return mentions
