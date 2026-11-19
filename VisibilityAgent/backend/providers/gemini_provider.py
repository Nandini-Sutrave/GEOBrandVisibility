import os
import time
import logging
from urllib.parse import urlparse
from typing import Optional, List
from config import settings
from providers.base import AIProvider, ProviderResult, GroundingSource

logger = logging.getLogger(__name__)


class GeminiProvider(AIProvider):
    def __init__(self, api_key: Optional[str] = None, model: Optional[str] = None):
        self.api_key = api_key or settings.GEMINI_API_KEY
        self.model = model or settings.GEMINI_MODEL or "gemini-2.5-flash"
        self._client = None
        if self.api_key:
            try:
                from google import genai
                self._client = genai.Client(api_key=self.api_key)
            except Exception as e:
                logger.error(f"Failed to initialize Google GenAI Client: {e}")

    def is_configured(self) -> bool:
        return bool(self.api_key and self.api_key.strip())

    def _extract_domain(self, url: str) -> Optional[str]:
        try:
            parsed = urlparse(url)
            domain = parsed.netloc or parsed.path
            return domain.lower().replace("www.", "")
        except Exception:
            return None

    def generate_response(self, query_text: str) -> ProviderResult:
        """
        Sends query to Gemini API with Search Grounding enabled.
        Includes retries for transient rate limit or timeout errors.
        """
        if not self.is_configured():
            if settings.ALLOW_MOCK_FALLBACK:
                return self._generate_simulated_response(query_text)
            return ProviderResult(
                success=False,
                provider_name=self.model,
                error_type="MissingApiKeyError",
                error_message="GEMINI_API_KEY is not configured in environment or settings"
            )

        from google import genai
        from google.genai import types

        max_retries = 2
        backoff_seconds = 2

        for attempt in range(max_retries + 1):
            try:
                # Enable Google Search Grounding to extract live citations
                config = types.GenerateContentConfig(
                    temperature=0.3,
                    tools=[{"google_search": {}}]
                )

                response = self._client.models.generate_content(
                    model=self.model,
                    contents=query_text,
                    config=config
                )

                raw_text = response.text or ""
                grounding_sources: List[GroundingSource] = []
                grounding_used = False

                # Extract grounding metadata if present
                if response.candidates and len(response.candidates) > 0:
                    cand = response.candidates[0]
                    g_meta = getattr(cand, "grounding_metadata", None)
                    if g_meta:
                        chunks = getattr(g_meta, "grounding_chunks", []) or []
                        for chunk in chunks:
                            web = getattr(chunk, "web", None)
                            if web and getattr(web, "uri", None):
                                uri = web.uri
                                title = getattr(web, "title", None) or uri
                                domain = self._extract_domain(uri)
                                grounding_sources.append(
                                    GroundingSource(url=uri, title=title, domain=domain)
                                )
                                grounding_used = True

                return ProviderResult(
                    success=True,
                    raw_text=raw_text,
                    provider_name=self.model,
                    grounding_used=grounding_used,
                    grounding_sources=grounding_sources
                )

            except Exception as e:
                err_str = str(e)
                logger.warning(f"Gemini API attempt {attempt + 1} failed for query '{query_text}': {err_str}")
                is_transient = "429" in err_str or "ResourceExhausted" in err_str or "503" in err_str or "timeout" in err_str.lower()
                if attempt < max_retries and is_transient:
                    time.sleep(backoff_seconds * (attempt + 1))
                    continue

                error_type = "RateLimitError" if "429" in err_str or "quota" in err_str.lower() else type(e).__name__
                return ProviderResult(
                    success=False,
                    provider_name=self.model,
                    error_type=error_type,
                    error_message=err_str
                )

    def _generate_simulated_response(self, query_text: str) -> ProviderResult:
        """
        Deterministic, realistic fallback response for automated testing or demonstration
        when a live Gemini API key is not supplied.
        """
        q_lower = query_text.lower()
        if "running" in q_lower or "shoes" in q_lower or "footwear" in q_lower:
            raw_text = (
                "When looking for the best footwear options, several brands stand out. "
                "First, Nike offers exceptional cushioning and performance for serious runners with models like the Pegasus series. "
                "Bata is another dependable option, especially for budget-conscious buyers seeking affordable daily comfort and durability under 5000. "
                "Puma provides stylish casual trainers and running sneakers, though select premium models may exceed entry-level budgets. "
                "For overall value in Indian cities, we recommend Bata for everyday affordability and Nike for dedicated athletic training."
            )
            grounding_sources = [
                GroundingSource(
                    url="https://runrepeat.com/best-running-shoes-guide",
                    title="Best Running Shoes Buyer's Guide & Reviews",
                    domain="runrepeat.com"
                ),
                GroundingSource(
                    url="https://bata.com/in/collections/athletic-running",
                    title="Bata Official Footwear & Running Shoes Store",
                    domain="bata.com"
                ),
                GroundingSource(
                    url="https://nike.com/in/running/shoes-performance",
                    title="Nike Official Running Shoes Collection",
                    domain="nike.com"
                )
            ]
        else:
            raw_text = (
                f"Based on current search benchmarks for '{query_text}', leading market alternatives offer competitive features. "
                "Brands such as Nike and Puma consistently rank high for performance, while Bata remains a popular household staple."
            )
            grounding_sources = [
                GroundingSource(
                    url="https://example.com/consumer-benchmark-reports",
                    title="Consumer Brand Benchmark Report",
                    domain="example.com"
                )
            ]

        return ProviderResult(
            success=True,
            raw_text=raw_text,
            provider_name="gemini-2.5-flash-simulated",
            grounding_used=True,
            grounding_sources=grounding_sources
        )
