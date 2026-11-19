from abc import ABC, abstractmethod
from typing import Optional, Dict, Any, List
from dataclasses import dataclass, field


@dataclass
class GroundingSource:
    url: str
    title: Optional[str] = None
    domain: Optional[str] = None
    snippet: Optional[str] = None


@dataclass
class ProviderResult:
    success: bool
    raw_text: Optional[str] = None
    provider_name: str = "gemini"
    grounding_used: bool = False
    grounding_sources: List[GroundingSource] = field(default_factory=list)
    raw_grounding_metadata: Optional[Dict[str, Any]] = None
    error_type: Optional[str] = None
    error_message: Optional[str] = None


class AIProvider(ABC):
    @abstractmethod
    def generate_response(self, query_text: str) -> ProviderResult:
        """Submit query to AI provider and return result with grounding metadata."""
        pass
