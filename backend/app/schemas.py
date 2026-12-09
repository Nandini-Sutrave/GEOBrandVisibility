"""Pydantic request and response contracts."""
import ipaddress
import uuid
from datetime import date, datetime
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit
from app.services.brands import normalize_target_url

from pydantic import BaseModel, ConfigDict, Field, computed_field, field_validator

from app.models import ActionType, InvestigationStatus, SourceType

_BLOCKED_HOST_SUFFIXES = (".local", ".localhost", ".internal", ".arpa")
class CustomQueryIn(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    query_text: str = Field(..., min_length=4, max_length=300)
    intent_type: str = Field(default="discovery", max_length=64)
    criteria: List[str] = Field(default_factory=list)
    constraints: Dict[str, Any] = Field(default_factory=dict)
    eligible_products: List[str] = Field(default_factory=list)
    price_band: Optional[Dict[str, Any]] = None


class QueryPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    brand_name: str = Field(..., min_length=1, max_length=80)
    category: str = Field(..., min_length=2, max_length=60, pattern=r"^[A-Za-z0-9][A-Za-z0-9 '&+/-]*$")
    target_url: Optional[str] = Field(default=None, max_length=2048)

    @field_validator("category")
    @classmethod
    def normalise_category(cls, value: str) -> str:
        return " ".join(value.lower().split())


class QueryPreviewOut(BaseModel):
    queries: List[Dict[str, Any]] = Field(default_factory=list)
    intent_pillars: List[str] = Field(default_factory=list)
    expected_attributes: List[str] = Field(default_factory=list)


class ReplayRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    target_cause: Optional[str] = Field(default=None, max_length=64)


class ReplayOut(BaseModel):
    is_simulation: bool = True
    label: str
    fix_cause: str
    before_causes: List[str] = Field(default_factory=list)
    after_causes: List[str] = Field(default_factory=list)
    resolved_causes: List[str] = Field(default_factory=list)
    before_supported_queries: int
    after_supported_queries: int
    total_queries: int
    projected_readiness_gain: int
    query_comparisons: List[Dict[str, Any]] = Field(default_factory=list)


class InvestigationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    brand_name: str = Field(..., min_length=1, max_length=80)
    category: str = Field(..., min_length=2, max_length=60, pattern=r"^[A-Za-z0-9][A-Za-z0-9 '&+/-]*$")
    target_url: Optional[str] = Field(default=None, max_length=2048)
    custom_queries: Optional[List[CustomQueryIn]] = Field(default=None, max_length=20)

    @field_validator("category")
    @classmethod
    def normalise_category(cls, value: str) -> str:
        return " ".join(value.lower().split())

    @field_validator("target_url")
    @classmethod
    def validate_target_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None or value == "":
            return None
        try:
            parts = urlsplit(value)
            port = parts.port
        except ValueError as exc:
            raise ValueError("Target URL is not valid.") from exc
        if parts.scheme.lower() != "https":
            raise ValueError("Target URL must use https://.")
        if parts.username is not None or parts.password is not None:
            raise ValueError("Target URL must not include credentials.")
        if port not in (None, 443):
            raise ValueError("Target URL must use the default HTTPS port.")
        hostname = (parts.hostname or "").lower().rstrip(".")
        if not hostname or "." not in hostname or hostname.endswith(_BLOCKED_HOST_SUFFIXES):
            raise ValueError("Target URL must use a valid public domain name.")
        try:
            ip = ipaddress.ip_address(hostname)
        except ValueError:
            ip = None
        if ip is not None and not ip.is_global:
            raise ValueError("Target URL must not point to a private or reserved IP address.")
        return normalize_target_url(value)


class ORMModel(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class InvestigationOut(ORMModel):
    id: uuid.UUID
    brand_name: str
    category: str
    target_url: Optional[str] = None
    status: InvestigationStatus
    created_at: datetime
    warnings: List[str]
    discovery_diagnostics: Dict[str, Any] = Field(default_factory=dict)
    error_message: Optional[str]
    expected_attributes: List[str] = Field(default_factory=list)
    intent_pillars: List[str] = Field(default_factory=list)
    intent_profile_reused: bool = False


class InvestigationCreated(InvestigationOut):
    dashboard_url: str


class AuditStageOut(BaseModel):
    stage_number: int
    key: str
    title: str
    status: str  # pending | in_progress | completed | failed
    message: str
    counts: Dict[str, int] = Field(default_factory=dict)


class InvestigationStatusOut(ORMModel):
    id: uuid.UUID
    brand_name: str
    category: str
    target_url: Optional[str] = None
    status: InvestigationStatus
    created_at: datetime
    is_stale: bool
    error_message: Optional[str] = None
    stages: List[AuditStageOut] = Field(default_factory=list)


class InvestigationSummaryOut(BaseModel):
    id: uuid.UUID
    brand: str
    brand_name: str
    category: str
    target_url: Optional[str] = None
    created_at: datetime
    status: InvestigationStatus
    pages_analyzed_count: int
    readiness_score: Optional[float] = None


class IntentOut(ORMModel):
    id: uuid.UUID
    query_text: str
    intent_type: str
    criteria: List[str] = Field(default_factory=list)
    constraints: Dict[str, Any] = Field(default_factory=dict)
    eligible_products: List[str] = Field(default_factory=list)
    price_band: Optional[Dict[str, Any]] = None


class VisibilityOut(ORMModel):
    id: uuid.UUID
    query_id: uuid.UUID
    llm_output_snippet: str
    brand_mentioned: bool
    serp_rank: Optional[int]
    evaluator: str
    competitors_mentioned: List[str] = Field(default_factory=list)
    omission_reason: Optional[str] = None
    cited_urls: List[str] = Field(default_factory=list)
    confidence: float = 0.0
    run_index: int = 1
    evaluation_mode: str = "search_grounded"
    raw_answer: str = ""
    criteria: List[str] = Field(default_factory=list)
    winners: List[Dict[str, Any]] = Field(default_factory=list)
    quoted_sentences: List[str] = Field(default_factory=list)

    @computed_field
    @property
    def search_grounded(self) -> bool:
        mode = (self.evaluation_mode or "").strip().lower()
        if mode in ("ai_recommendations", "search_grounded"):
            return True
        if mode in ("model_only", "ungrounded", "no_search", "without_search"):
            return False
        ev = (self.evaluator or "").strip().lower().replace("-", "_").replace(" ", "_")
        if ev.startswith("model_only:") or any(
            marker in ev for marker in ("simulated", "fallback", "ungrounded", "no_search", "without_search")
        ):
            return False
        return ev.startswith(("ai_recommendations:", "grounded:", "search_grounded:", "gemini_"))

    @computed_field
    @property
    def model_only(self) -> bool:
        ev = (self.evaluator or "").strip().lower().replace("-", "_").replace(" ", "_")
        return ev.startswith("model_only:")


class VisibilitySummary(BaseModel):
    total_queries: int
    mentioned: int
    mention_rate: Optional[float]
    simulated: bool
    live_queries: int = 0
    grounded_queries: int = 0
    model_only_queries: int = 0
    mean_confidence: float = 0.0
    search_grounded: bool = False
    model_only: bool = False
    visibility_mode: str = "unmeasured"  # ai_recommendations | model_preview | unmeasured
    disclaimer: str = "No Gemini recommendation evaluations were available for this run."
    search_mention_rate: Optional[float] = None
    model_only_mention_rate: Optional[float] = None
    search_run_count: int = 0
    model_only_run_count: int = 0


class VisibilityBlock(BaseModel):
    summary: VisibilitySummary
    records: List[VisibilityOut]


class AuditCoverage(BaseModel):
    intent_queries: int
    visibility_results: int
    products_audited: int
    product_target: int
    collection_warnings: int
    mean_product_confidence: float = 0.0


class PreviousRunSummary(BaseModel):
    id: uuid.UUID
    created_at: datetime
    status: InvestigationStatus
    visibility_rate: Optional[float]
    products_audited: int
    schema_gaps: int


class EvidenceOut(ORMModel):
    id: uuid.UUID
    source_type: SourceType
    source_url: str
    product_name: str
    price: Optional[float]  # serialised as a JSON number; stored as NUMERIC(12,2)
    material: Optional[str]
    cushioning_spec: Optional[str]
    freshness_date: date
    structured_gaps: List[str]
    extracted_specs: Dict[str, Any] = Field(default_factory=dict)
    schema_audit_labels: Dict[str, str] = Field(default_factory=dict)
    evidence_method: str = "jsonld"
    confidence: float = 0.0
    visible_text: str = ""
    hidden_text: str = ""
    structured_data: Dict[str, Any] = Field(default_factory=dict)
    criteria_results: List[Dict[str, Any]] = Field(default_factory=list)
    fetch_status: str = "clear"

    @computed_field
    @property
    def store_link(self) -> str:
        return self.source_url

    @computed_field
    @property
    def missing_attributes(self) -> List[str]:
        return list(self.structured_gaps or [])

    @computed_field
    @property
    def extracted_attributes(self) -> List[str]:
        found: List[str] = []
        if self.price is not None:
            found.append("price")
        if self.material:
            found.append("material")
        if self.cushioning_spec:
            found.append("cushioning_spec")
        for key, value in (self.extracted_specs or {}).items():
            if value is not None and str(value).strip() and key not in found:
                found.append(key)
        return found


class ActionOut(ORMModel):
    id: uuid.UUID
    action_type: ActionType
    description: str
    priority: int
    linked_evidence_id: Optional[uuid.UUID]
    competitor_gap_summary: Optional[str] = None
    jsonld_patch: Optional[str] = None
    impact_score: float = 0.0
    effort: str = "medium"
    validation_step: str = "Re-run the audit and confirm the issue is resolved."
    confidence: float = 0.7
    root_cause: str = "unexplained"
    affected_product_ids: List[str] = Field(default_factory=list)
    affected_query_ids: List[str] = Field(default_factory=list)
    evidence_ids: List[str] = Field(default_factory=list)
    trade_off: str = ""
    follow_up_measure: str = ""

    @computed_field
    @property
    def true_geo_breaking_point(self) -> bool:
        return "True GEO / Schema Breaking Point" in (self.competitor_gap_summary or "")

    @computed_field
    @property
    def gap_classification(self) -> Optional[str]:
        summary = self.competitor_gap_summary or ""
        if "True GEO / Schema Breaking Point" in summary:
            return "True GEO / Schema Breaking Point"
        if "Assortment / Price-Tier Mismatch" in summary:
            return "Assortment / Price-Tier Mismatch"
        return None


DiagnosticActionOut = ActionOut


class DashboardOut(BaseModel):
    investigation: InvestigationOut
    is_stale: bool  # still "pending"/"running" long after the time budget
    stages: List[AuditStageOut] = Field(default_factory=list)
    agent_1_intents: List[IntentOut]
    agent_2_visibility: VisibilityBlock
    agent_3_evidence: List[EvidenceOut]
    agent_4_actions: List[ActionOut]
    coverage: AuditCoverage
    previous_run: Optional[PreviousRunSummary] = None
