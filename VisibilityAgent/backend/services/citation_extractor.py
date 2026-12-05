import re
from urllib.parse import urlparse
from typing import List, Optional
from providers.base import GroundingSource
from schemas import CitationSchema


class CitationExtractor:
    def __init__(self, target_brand: str):
        self.target_brand = target_brand.strip().lower()

    def _extract_domain(self, url: str) -> Optional[str]:
        try:
            parsed = urlparse(url)
            domain = parsed.netloc or parsed.path
            return domain.lower().replace("www.", "")
        except Exception:
            return None

    def extract_citations(
        self,
        sources: List[GroundingSource],
        raw_response: Optional[str] = None
    ) -> List[CitationSchema]:
        """
        Extracts validated citation records from AI provider grounding sources.
        Identifies whether each citation specifically references the target brand.
        Returns an empty list if no citations exist.
        """
        if not sources:
            return []

        citations: List[CitationSchema] = []
        target_pattern = re.compile(rf'\b{re.escape(self.target_brand)}\b', re.IGNORECASE)

        for src in sources:
            if not src.url or not src.url.strip():
                continue

            url = src.url.strip()
            title = (src.title or "").strip() or None
            domain = src.domain or self._extract_domain(url)

            # Check if this citation specifically references the target brand
            # in its URL path/query, title, or snippet
            text_to_check = f"{url} {title or ''} {src.snippet or ''}".lower()
            references_target = bool(target_pattern.search(text_to_check))

            citations.append(CitationSchema(
                url=url,
                title=title,
                domain=domain,
                source_provider="Gemini",
                references_target_brand=references_target
            ))

        return citations
