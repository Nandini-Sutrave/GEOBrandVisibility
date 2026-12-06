"""Pydantic request and response contracts."""
import ipaddress
import uuid
from datetime import date, datetime
from typing import Any, Dict, List, Optional
from urllib.parse import urlsplit
from app.services.brands import normalize_target_url

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.models import ActionType, InvestigationStatus, SourceType

_BLOCKED_HOST_SUFFIXES = (".local", ".localhost", ".internal", ".arpa")
class InvestigationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    brand_name: str = Field(..., min_length=1, max_length=80)
    category: str = Field(..., min_length=2, max_length=60, pattern=r"^[A-Za-z0-9][A-Za-z0-9 '&+/-]*$")
    target_url: Optional[str] = Field(default=None, max_length=2048)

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


class IntentOut(ORMModel):
    id: uuid.UUID
    query_text: str
    intent_type: str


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


class VisibilitySummary(BaseModel):
    total_queries: int
    mentioned: int
    mention_rate: Optional[float]
    simulated: bool
    live_queries: int = 0
    grounded_queries: int = 0
    model_only_queries: int = 0
    mean_confidence: float = 0.0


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


DiagnosticActionOut = ActionOut


class DashboardOut(BaseModel):
    investigation: InvestigationOut
    is_stale: bool  # still "pending"/"running" long after the time budget
    agent_1_intents: List[IntentOut]
    agent_2_visibility: VisibilityBlock
    agent_3_evidence: List[EvidenceOut]
    agent_4_actions: List[ActionOut]
    coverage: AuditCoverage
    previous_run: Optional[PreviousRunSummary] = None
