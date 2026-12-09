"""SQLAlchemy 2.0 models for the four agents.

Child tables use composite foreign keys so a row can never point at a query or
evidence record that belongs to a different investigation.
"""
import enum
import uuid
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Dict, List, Optional, Type

from sqlalchemy import (
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    ForeignKeyConstraint,
    Integer,
    Float,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    Uuid,
    func,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


class InvestigationStatus(str, enum.Enum):
    PENDING = "pending"
    RUNNING = "running"
    COMPLETED = "completed"
    PARTIAL = "partial"  # finished, but some evidence could not be collected
    FAILED = "failed"


class IntentType(str, enum.Enum):
    DISCOVERY = "discovery"
    PRICE = "price"
    COMFORT = "comfort"
    DURABILITY = "durability"
    OCCASION = "occasion"
    COMPARISON = "comparison"


class SourceType(str, enum.Enum):
    OFFICIAL = "official"
    MARKETPLACE = "marketplace"


class ActionType(str, enum.Enum):
    SCHEMA_PATCH = "schema_patch"
    PRICE_HARMONIZATION = "price_harmonization"


def _enum(enum_cls: Type[enum.Enum], name: str) -> Enum:
    """VARCHAR + CHECK constraint: easier to migrate than a native PG enum."""
    return Enum(
        enum_cls,
        name=name,
        native_enum=False,
        create_constraint=True,
        length=32,
        values_callable=lambda cls: [member.value for member in cls],
    )


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


def _investigation_fk() -> Mapped[uuid.UUID]:
    return mapped_column(
        Uuid, ForeignKey("investigations.id", ondelete="CASCADE"), nullable=False, index=True
    )


class Investigation(Base):
    __tablename__ = "investigations"

    id: Mapped[uuid.UUID] = _pk()
    brand_name: Mapped[str] = mapped_column(String(80), nullable=False, index=True)
    category: Mapped[str] = mapped_column(String(60), nullable=False)
    target_url: Mapped[Optional[str]] = mapped_column(String(2048))
    status: Mapped[InvestigationStatus] = mapped_column(
        _enum(InvestigationStatus, "status"), nullable=False, default=InvestigationStatus.PENDING
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now(), index=True
    )
    warnings: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    discovery_diagnostics: Mapped[Dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    error_message: Mapped[Optional[str]] = mapped_column(String(300))
    expected_attributes: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    intent_pillars: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    intent_profile_reused: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)

    intent_queries: Mapped[List["IntentQuery"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="[IntentQuery.intent_type, IntentQuery.query_text]",
    )
    visibility_records: Mapped[List["AIVisibilityRecord"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="AIVisibilityRecord.query_id"
    )
    evidence_records: Mapped[List["EvidenceRecord"]] = relationship(
        cascade="all, delete-orphan",
        passive_deletes=True,
        order_by="[EvidenceRecord.source_type, EvidenceRecord.product_name]",
    )
    diagnostic_actions: Mapped[List["DiagnosticAction"]] = relationship(
        cascade="all, delete-orphan", passive_deletes=True, order_by="DiagnosticAction.priority"
    )


class IntentQuery(Base):
    """Agent 1 output."""

    __tablename__ = "intent_queries"
    __table_args__ = (
        UniqueConstraint("investigation_id", "id"),  # target of the composite FK
        UniqueConstraint("investigation_id", "query_text"),
    )

    id: Mapped[uuid.UUID] = _pk()
    investigation_id: Mapped[uuid.UUID] = _investigation_fk()
    query_text: Mapped[str] = mapped_column(String(300), nullable=False)
    intent_type: Mapped[str] = mapped_column(String(64), nullable=False)
    criteria: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    constraints: Mapped[Dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    eligible_products: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    price_band: Mapped[Optional[Dict[str, Any]]] = mapped_column(JSON)


class AIVisibilityRecord(Base):
    """Agent 2 output."""

    __tablename__ = "ai_visibility_records"
    __table_args__ = (
        ForeignKeyConstraint(
            ["investigation_id", "query_id"],
            ["intent_queries.investigation_id", "intent_queries.id"],
            ondelete="CASCADE",
        ),
        UniqueConstraint("query_id", "evaluator", "run_index"),
        CheckConstraint("serp_rank IS NULL OR serp_rank >= 1", name="serp_rank_positive"),
    )

    id: Mapped[uuid.UUID] = _pk()
    investigation_id: Mapped[uuid.UUID] = _investigation_fk()
    query_id: Mapped[uuid.UUID] = mapped_column(Uuid, nullable=False, index=True)
    llm_output_snippet: Mapped[str] = mapped_column(Text, nullable=False)
    brand_mentioned: Mapped[bool] = mapped_column(Boolean, nullable=False)
    serp_rank: Mapped[Optional[int]] = mapped_column(Integer)
    evaluator: Mapped[str] = mapped_column(String(40), nullable=False)  # e.g. "simulated"
    competitors_mentioned: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    omission_reason: Mapped[Optional[str]] = mapped_column(Text)
    cited_urls: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    run_index: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    evaluation_mode: Mapped[str] = mapped_column(String(24), nullable=False, default="search_grounded")
    raw_answer: Mapped[str] = mapped_column(Text, nullable=False, default="")
    criteria: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    winners: Mapped[List[Dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    quoted_sentences: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)


class EvidenceRecord(Base):
    """Agent 3 output."""

    __tablename__ = "evidence_records"
    __table_args__ = (
        UniqueConstraint("investigation_id", "id"),
        CheckConstraint("price IS NULL OR price > 0", name="price_positive"),
    )

    id: Mapped[uuid.UUID] = _pk()
    investigation_id: Mapped[uuid.UUID] = _investigation_fk()
    source_type: Mapped[SourceType] = mapped_column(_enum(SourceType, "source_type"), nullable=False)
    source_url: Mapped[str] = mapped_column(String(2048), nullable=False)
    product_name: Mapped[str] = mapped_column(String(300), nullable=False)
    price: Mapped[Optional[Decimal]] = mapped_column(Numeric(12, 2))  # INR only
    material: Mapped[Optional[str]] = mapped_column(String(300))
    cushioning_spec: Mapped[Optional[str]] = mapped_column(String(300))
    freshness_date: Mapped[date] = mapped_column(Date, nullable=False)  # date we observed it
    # Fields absent from the page's JSON-LD, even if recovered from meta tags or text.
    structured_gaps: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    extracted_specs: Mapped[Dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    schema_audit_labels: Mapped[Dict[str, str]] = mapped_column(JSON, nullable=False, default=dict)
    evidence_method: Mapped[str] = mapped_column(String(32), nullable=False, default="jsonld")
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    visible_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    hidden_text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    structured_data: Mapped[Dict[str, Any]] = mapped_column(JSON, nullable=False, default=dict)
    criteria_results: Mapped[List[Dict[str, Any]]] = mapped_column(JSON, nullable=False, default=list)
    fetch_status: Mapped[str] = mapped_column(String(24), nullable=False, default="clear")


class DiagnosticAction(Base):
    """Agent 4 output."""

    __tablename__ = "diagnostic_actions"
    __table_args__ = (
        ForeignKeyConstraint(
            ["investigation_id", "linked_evidence_id"],
            ["evidence_records.investigation_id", "evidence_records.id"],
        ),
        UniqueConstraint("investigation_id", "priority"),
        CheckConstraint("priority >= 1", name="priority_positive"),
    )

    id: Mapped[uuid.UUID] = _pk()
    investigation_id: Mapped[uuid.UUID] = _investigation_fk()
    action_type: Mapped[ActionType] = mapped_column(_enum(ActionType, "action_type"), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    priority: Mapped[int] = mapped_column(Integer, nullable=False)  # 1 = do first
    linked_evidence_id: Mapped[Optional[uuid.UUID]] = mapped_column(Uuid, index=True)
    competitor_gap_summary: Mapped[Optional[str]] = mapped_column(Text)
    jsonld_patch: Mapped[Optional[str]] = mapped_column(Text)
    impact_score: Mapped[float] = mapped_column(Float, nullable=False, default=0.0)
    effort: Mapped[str] = mapped_column(String(16), nullable=False, default="medium")
    validation_step: Mapped[str] = mapped_column(Text, nullable=False, default="Re-run the audit and confirm the issue is resolved.")
    confidence: Mapped[float] = mapped_column(Float, nullable=False, default=0.7)
    root_cause: Mapped[str] = mapped_column(String(32), nullable=False, default="unexplained")
    affected_product_ids: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    affected_query_ids: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    evidence_ids: Mapped[List[str]] = mapped_column(JSON, nullable=False, default=list)
    trade_off: Mapped[str] = mapped_column(Text, nullable=False, default="")
    follow_up_measure: Mapped[str] = mapped_column(Text, nullable=False, default="")
