from datetime import datetime, timezone
import json
from sqlalchemy import (
    Column,
    String,
    Integer,
    Float,
    Boolean,
    Text,
    DateTime,
    ForeignKey,
    UniqueConstraint,
    JSON
)
from sqlalchemy.orm import relationship
from database import Base


def utc_now():
    return datetime.now(timezone.utc)


class Analysis(Base):
    __tablename__ = "analyses"

    id = Column(String(36), primary_key=True, index=True)
    status = Column(String(32), default="pending", nullable=False)  # pending, running, completed, partially_completed, failed
    target_brand = Column(String(100), nullable=False)
    competitor_brands = Column(JSON, nullable=False, default=list)  # list of strings
    provider = Column(String(50), default="gemini", nullable=False)
    total_queries = Column(Integer, default=0, nullable=False)
    generation_success_count = Column(Integer, default=0, nullable=False)
    generation_failure_count = Column(Integer, default=0, nullable=False)
    extraction_success_count = Column(Integer, default=0, nullable=False)
    extraction_failure_count = Column(Integer, default=0, nullable=False)
    created_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)
    updated_at = Column(DateTime(timezone=True), default=utc_now, onupdate=utc_now, nullable=False)

    # Relationships
    imported_queries = relationship("ImportedQuery", back_populates="analysis", cascade="all, delete-orphan")
    ai_responses = relationship("AIResponse", back_populates="analysis", cascade="all, delete-orphan")
    visibility_metrics = relationship("VisibilityMetric", back_populates="analysis", cascade="all, delete-orphan")


class ImportedQuery(Base):
    __tablename__ = "imported_queries"

    id = Column(Integer, primary_key=True, autoincrement=True)
    analysis_id = Column(String(36), ForeignKey("analyses.id", ondelete="CASCADE"), nullable=False, index=True)
    query_id = Column(String(100), nullable=False, index=True)
    original_query_json = Column(JSON, nullable=False)  # Immutable original input from Agent 1
    query_text = Column(Text, nullable=False)
    category = Column(String(100), nullable=True)
    intent = Column(String(100), nullable=True)
    use_case = Column(String(150), nullable=True)
    target_audience = Column(String(150), nullable=True)
    budget_or_tier = Column(String(100), nullable=True)
    location = Column(String(100), nullable=True)
    imported_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    __table_args__ = (
        UniqueConstraint("analysis_id", "query_id", name="uq_analysis_query"),
    )

    analysis = relationship("Analysis", back_populates="imported_queries")


class AIResponse(Base):
    __tablename__ = "ai_responses"

    id = Column(Integer, primary_key=True, autoincrement=True)
    response_id = Column(String(100), unique=True, nullable=False, index=True)
    analysis_id = Column(String(36), ForeignKey("analyses.id", ondelete="CASCADE"), nullable=False, index=True)
    query_id = Column(String(100), nullable=False, index=True)
    provider = Column(String(50), nullable=False, default="gemini")
    raw_response = Column(Text, nullable=True)
    timestamp = Column(DateTime(timezone=True), default=utc_now, nullable=False)
    grounding_used = Column(Boolean, default=False, nullable=False)
    generation_status = Column(String(20), default="pending", nullable=False)  # pending, succeeded, failed
    extraction_status = Column(String(20), default="pending", nullable=False)  # pending, succeeded, failed
    error_type = Column(String(100), nullable=True)
    error_message = Column(Text, nullable=True)

    analysis = relationship("Analysis", back_populates="ai_responses")
    brand_mentions = relationship("BrandMention", back_populates="ai_response", cascade="all, delete-orphan")
    citations = relationship("Citation", back_populates="ai_response", cascade="all, delete-orphan")


class BrandMention(Base):
    __tablename__ = "brand_mentions"

    id = Column(Integer, primary_key=True, autoincrement=True)
    response_id = Column(String(100), ForeignKey("ai_responses.response_id", ondelete="CASCADE"), nullable=False, index=True)
    brand_name = Column(String(100), nullable=False)
    canonical_brand_name = Column(String(100), nullable=False)
    mention_status = Column(String(30), nullable=False)  # mentioned, not_mentioned
    recommendation_status = Column(String(30), nullable=False)  # explicitly_recommended, not_recommended, unclear
    sentiment = Column(String(20), nullable=False)  # positive, negative, neutral, mixed
    first_mention_position = Column(Integer, nullable=True)
    character_start = Column(Integer, nullable=True)
    character_end = Column(Integer, nullable=True)
    explicit_rank = Column(Integer, nullable=True)  # explicit ranking only when 1, 2, 3 list provided, else null
    evidence_excerpt = Column(Text, nullable=True)  # verbatim sentence/text from AI response
    context = Column(Text, nullable=True)

    ai_response = relationship("AIResponse", back_populates="brand_mentions")


class Citation(Base):
    __tablename__ = "citations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    response_id = Column(String(100), ForeignKey("ai_responses.response_id", ondelete="CASCADE"), nullable=False, index=True)
    query_id = Column(String(100), nullable=False, index=True)
    url = Column(Text, nullable=False)
    title = Column(Text, nullable=True)
    domain = Column(String(255), nullable=True)
    source_provider = Column(String(50), default="Gemini", nullable=False)
    references_target_brand = Column(Boolean, default=False, nullable=False)
    metadata_json = Column(JSON, nullable=True)

    ai_response = relationship("AIResponse", back_populates="citations")


class VisibilityMetric(Base):
    __tablename__ = "visibility_metrics"

    id = Column(Integer, primary_key=True, autoincrement=True)
    analysis_id = Column(String(36), ForeignKey("analyses.id", ondelete="CASCADE"), nullable=False, index=True)
    brand_name = Column(String(100), nullable=False)
    is_target_brand = Column(Boolean, default=False, nullable=False)
    mention_rate = Column(Float, nullable=True)
    recommendation_rate = Column(Float, nullable=True)
    average_mention_position = Column(Float, nullable=True)
    share_of_voice = Column(Float, nullable=True)
    citation_rate = Column(Float, nullable=True)
    numerator_metadata = Column(JSON, nullable=True)
    denominator_metadata = Column(JSON, nullable=True)
    calculated_at = Column(DateTime(timezone=True), default=utc_now, nullable=False)

    analysis = relationship("Analysis", back_populates="visibility_metrics")
