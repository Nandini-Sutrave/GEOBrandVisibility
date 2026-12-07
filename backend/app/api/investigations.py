"""HTTP routes. Handlers are plain `def`, so FastAPI runs the blocking pipeline in
its thread pool and the event loop stays responsive."""
import threading
import uuid
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Iterator

import httpx
from fastapi import APIRouter, Depends, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import Settings, get_settings
from app.database import get_db
from app.errors import CapacityError, NotFoundError
from app.agents.visibility import (
    is_search_grounded_evaluation,
    is_successful_evaluation,
)
from app.models import Investigation, InvestigationStatus
from app.schemas import (
    DashboardOut,
    InvestigationCreate,
    InvestigationCreated,
    InvestigationOut,
    VisibilityBlock,
    VisibilitySummary,
    AuditCoverage,
    PreviousRunSummary,
)
from app.services.brands import resolve_brand
from app.services.pipeline import run_pipeline

router = APIRouter(prefix="/api/investigations", tags=["investigations"])


def get_http_client() -> Iterator[httpx.Client]:
    # Redirects are followed manually by SafeFetcher so each hop is validated.
    with httpx.Client(follow_redirects=False) as client:
        yield client


@lru_cache
def _slots(limit: int) -> threading.BoundedSemaphore:
    return threading.BoundedSemaphore(limit)


def pipeline_slot(settings: Settings = Depends(get_settings)) -> Iterator[None]:
    """Reject excess work immediately; nothing is queued."""
    semaphore = _slots(settings.max_concurrent_pipelines)
    if not semaphore.acquire(blocking=False):
        raise CapacityError(
            "Too many audits are running. Try again shortly.", headers={"Retry-After": "15"}
        )
    try:
        yield
    finally:
        semaphore.release()


@router.post("", response_model=InvestigationCreated, status_code=201)
def create_investigation(
    payload: InvestigationCreate,
    response: Response,
    _: None = Depends(pipeline_slot),
    db: Session = Depends(get_db),
    client: httpx.Client = Depends(get_http_client),
    settings: Settings = Depends(get_settings),
) -> InvestigationCreated:
    brand = resolve_brand(payload.brand_name, payload.target_url)
    investigation = run_pipeline(
        db, brand, payload.category, client, settings, target_url=payload.target_url
    )
    url = "/api/investigations/{}/dashboard".format(investigation.id)
    response.headers["Location"] = url
    base = InvestigationOut.model_validate(investigation)
    return InvestigationCreated(**base.model_dump(), dashboard_url=url)


@router.get("/{investigation_id}/dashboard", response_model=DashboardOut)
def get_dashboard(
    investigation_id: uuid.UUID,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DashboardOut:
    """Read-only. Never starts or resumes a pipeline."""
    statement = (
        select(Investigation)
        .where(Investigation.id == investigation_id)
        .options(
            selectinload(Investigation.intent_queries),
            selectinload(Investigation.visibility_records),
            selectinload(Investigation.evidence_records),
            selectinload(Investigation.diagnostic_actions),
        )
    )
    inv = db.scalars(statement).one_or_none()
    if inv is None:
        raise NotFoundError("Investigation not found.")

    all_records = inv.visibility_records
    records = [record for record in all_records if is_successful_evaluation(record)]
    grounded_records = [record for record in records if is_search_grounded_evaluation(record)]
    mentioned = sum(1 for r in grounded_records if r.brand_mentioned)
    unfinished = inv.status in (InvestigationStatus.PENDING, InvestigationStatus.RUNNING)
    age = datetime.now(timezone.utc) - inv.created_at
    previous_stmt = (
        select(Investigation)
        .where(
            Investigation.id != inv.id,
            Investigation.brand_name == inv.brand_name,
            Investigation.category == inv.category,
            Investigation.status.in_([InvestigationStatus.COMPLETED, InvestigationStatus.PARTIAL]),
            Investigation.created_at < inv.created_at,
        )
        .options(
            selectinload(Investigation.visibility_records),
            selectinload(Investigation.evidence_records),
            selectinload(Investigation.intent_queries),
        )
        .order_by(Investigation.created_at.desc())
        .limit(1)
    )
    previous = db.scalars(previous_stmt).first()
    previous_summary = None
    if previous:
        previous_records = [
            row for row in previous.visibility_records if is_successful_evaluation(row)
        ]
        prev_mentions = sum(1 for row in previous_records if row.brand_mentioned)
        prev_total = len(previous_records)
        current_queries = {q.query_text for q in inv.intent_queries}
        prior_queries = {q.query_text for q in previous.intent_queries}
        current_live = (
            len(records) == len(inv.intent_queries)
            and bool(records)
            and all(is_search_grounded_evaluation(row) for row in records)
        )
        prior_live = (
            len(previous_records) == len(previous.intent_queries)
            and bool(previous_records)
            and all(is_search_grounded_evaluation(row) for row in previous_records)
        )
        if current_live and prior_live and current_queries == prior_queries:
            previous_summary = PreviousRunSummary(
                id=previous.id,
                created_at=previous.created_at,
                status=previous.status,
                visibility_rate=round(prev_mentions / prev_total, 3) if prev_total else None,
                products_audited=len(previous.evidence_records),
                schema_gaps=sum(len(row.structured_gaps or []) for row in previous.evidence_records),
            )
    products = inv.evidence_records
    return DashboardOut(
        investigation=InvestigationOut.model_validate(inv),
        is_stale=unfinished and age > timedelta(seconds=settings.pipeline_timeout_s * 2),
        agent_1_intents=inv.intent_queries,
        agent_2_visibility=VisibilityBlock(
            summary=VisibilitySummary(
                # Only Google Search grounded evaluations measure visibility.
                total_queries=len(grounded_records),
                mentioned=mentioned,
                mention_rate=round(mentioned / len(grounded_records), 3) if grounded_records else None,
                simulated=not records and any(
                    "simulated" in str(row.evaluator or "").lower()
                    for row in all_records
                ),
                live_queries=len(records),
                grounded_queries=sum(
                    1 for record in records if is_search_grounded_evaluation(record)
                ),
                model_only_queries=sum(
                    1 for record in records if not is_search_grounded_evaluation(record)
                ),
                mean_confidence=(
                    round(sum(r.confidence or 0 for r in grounded_records) / len(grounded_records), 2)
                    if grounded_records
                    else 0.0
                ),
            ),
            records=records,
        ),
        agent_3_evidence=products,
        agent_4_actions=inv.diagnostic_actions,
        coverage=AuditCoverage(
            intent_queries=len(inv.intent_queries),
            visibility_results=len(records),
            products_audited=len(products),
            product_target=settings.max_products,
            collection_warnings=len(inv.warnings or []),
            mean_product_confidence=round(sum(p.confidence or 0 for p in products) / len(products), 2) if products else 0.0,
        ),
        previous_run=previous_summary,
    )
