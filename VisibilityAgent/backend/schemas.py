from typing import List, Optional, Dict, Any, Union
from pydantic import BaseModel, Field, ConfigDict, field_validator


class BenchmarkQueryInput(BaseModel):
    query_id: str
    text: Optional[str] = None
    query_text: Optional[str] = None
    category: Optional[str] = None
    intent: Optional[str] = None
    use_case: Optional[str] = None
    target_audience: Optional[str] = None
    budget_or_tier: Optional[str] = None
    location: Optional[str] = None

    model_config = ConfigDict(extra="allow")

    @property
    def resolved_text(self) -> str:
        return (self.text or self.query_text or "").strip()


class ImportQueriesRequest(BaseModel):
    target_brand: str = Field(..., min_length=1, description="Target brand to optimize and track")
    competitor_brands: List[str] = Field(default_factory=list, description="List of competitor brands")
    provider: Optional[str] = "gemini"
    queries: Optional[List[BenchmarkQueryInput]] = Field(default_factory=list)

    @field_validator("target_brand")
    @classmethod
    def validate_target_brand(cls, v: str) -> str:
        clean = v.strip()
        if not clean:
            raise ValueError("Target brand name cannot be empty")
        return clean

    @field_validator("competitor_brands")
    @classmethod
    def validate_competitors(cls, v: List[str], values) -> List[str]:
        target = values.data.get("target_brand", "").strip().lower()
        seen = set()
        clean_list = []
        for brand in v:
            b_clean = brand.strip()
            if not b_clean:
                continue
            b_lower = b_clean.lower()
            if b_lower == target:
                raise ValueError(f"Target brand '{b_clean}' cannot also be listed as a competitor brand")
            if b_lower not in seen:
                seen.add(b_lower)
                clean_list.append(b_clean)
        return clean_list


class ImportQueriesResponse(BaseModel):
    analysis_id: str
    imported_query_count: int
    query_ids: List[str]
    target_brand: str
    competitors: List[str]
    duplicate_info: List[str] = Field(default_factory=list)
    validation_errors: List[str] = Field(default_factory=list)
    status: str


class RunAnalysisRequest(BaseModel):
    analysis_id: str
    retry_failed_only: Optional[bool] = False


class CitationSchema(BaseModel):
    url: str
    title: Optional[str] = None
    domain: Optional[str] = None
    source_provider: str = "Gemini"
    references_target_brand: bool = False


class BrandMentionSchema(BaseModel):
    brand_name: str
    canonical_brand_name: str
    mention_status: str  # mentioned, not_mentioned
    recommendation_status: str  # explicitly_recommended, not_recommended, unclear
    sentiment: str  # positive, negative, neutral, mixed
    first_mention_position: Optional[int] = None
    character_start: Optional[int] = None
    character_end: Optional[int] = None
    explicit_rank: Optional[int] = None
    evidence_excerpt: Optional[str] = None
    context: Optional[str] = None


class ResponseDetailSchema(BaseModel):
    query_id: str
    response_id: str
    original_query: Dict[str, Any]
    query_text: str
    raw_response: Optional[str] = None
    provider: str
    timestamp: str
    grounding_used: bool = False
    generation_status: str
    extraction_status: str
    error_type: Optional[str] = None
    error_message: Optional[str] = None
    mentioned_brands: List[str] = Field(default_factory=list)
    recommended_brands: List[str] = Field(default_factory=list)
    brand_mentions: List[BrandMentionSchema] = Field(default_factory=list)
    citations: List[CitationSchema] = Field(default_factory=list)


class BrandMetricDetailSchema(BaseModel):
    brand_name: str
    is_target_brand: bool
    mention_rate: Optional[float] = None
    recommendation_rate: Optional[float] = None
    average_mention_position: Optional[float] = None
    share_of_voice: Optional[float] = None
    citation_rate: Optional[float] = None
    numerator_metadata: Optional[Dict[str, Any]] = None
    denominator_metadata: Optional[Dict[str, Any]] = None


class VisibilityResponseSchema(BaseModel):
    analysis_id: str
    target_brand: str
    competitors: List[str]
    target_brand_metrics: BrandMetricDetailSchema
    competitor_metrics: List[BrandMetricDetailSchema]
    summary: Dict[str, int]
    formula_metadata: Dict[str, str]
    calculated_at: str


class AnalysisStatusResponse(BaseModel):
    analysis_id: str
    status: str
    target_brand: str
    competitor_brands: List[str]
    provider: str
    total_queries: int
    generation_success_count: int
    generation_failure_count: int
    extraction_success_count: int
    extraction_failure_count: int
    successfully_analyzed_responses: int
    created_at: str
    updated_at: str


class HealthResponse(BaseModel):
    status: str
    database: str
    gemini_configured: bool
    gemini_model: str
    version: str
    timestamp: str


# --- Agent 3 & Agent 4 Integration Schemas ---

class Agent3ResponseRecord(BaseModel):
    query_id: str
    response_id: str
    target_brand: str
    raw_response: str
    mentioned_brands: List[str]
    recommended_brands: List[str]
    citations: List[CitationSchema]
    provider: str
    timestamp: str
    brand_analysis: Optional[List[Dict[str, Any]]] = None

    model_config = ConfigDict(extra="allow")


class Agent4Payload(BaseModel):
    analysis_id: str
    agent: str = "Agent 2"
    status: str
    target_brand: str
    competitors: List[str]
    summary: Dict[str, int]
    visibility_metrics: Dict[str, Optional[float]]
    competitor_comparison: List[Dict[str, Any]]
    query_level_analysis: List[Dict[str, Any]]
    generated_at: str

    model_config = ConfigDict(extra="allow")
