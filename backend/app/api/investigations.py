"""HTTP routes. Handlers are plain `def`, so FastAPI runs the blocking pipeline in
its thread pool and the event loop stays responsive."""
import threading
import uuid
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Iterator, List

import httpx
from fastapi import APIRouter, Depends, Query, Response
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.config import Settings, get_settings
from app.database import get_db, get_sessionmaker
from app.errors import CapacityError, NotFoundError
from dataclasses import asdict
from app.agents.diagnostics import simulate_replay
from app.agents.intent import discover_intent_profile
from app.agents.visibility import (
    is_search_grounded_evaluation,
    is_successful_evaluation,
)
from app.models import Investigation, InvestigationStatus, SourceType
from app.schemas import (
    AuditCoverage,
    AuditStageOut,
    DashboardOut,
    InvestigationCreate,
    InvestigationCreated,
    InvestigationOut,
    InvestigationStatusOut,
    InvestigationSummaryOut,
    PreviousRunSummary,
    QueryPreviewOut,
    QueryPreviewRequest,
    ReplayOut,
    ReplayRequest,
    VisibilityBlock,
    VisibilitySummary,
)
from app.services.brands import resolve_brand
from app.services.pipeline import run_pipeline, run_pipeline_background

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


def _load_investigation_full(db: Session, investigation_id: uuid.UUID) -> Investigation:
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
    return inv


def _build_visibility_mode(
    records: List[object],
    all_records: List[object],
) -> tuple:
    grounded_records = [r for r in records if is_search_grounded_evaluation(r)]
    model_only_count = len({r.query_id for r in records if not is_search_grounded_evaluation(r)})
    simulated = not records and any(
        "simulated" in str(getattr(row, "evaluator", "") or "").lower()
        for row in all_records
    )
    if grounded_records:
        mode = "ai_recommendations"
        disclaimer = "Evaluated across unbranded shopper queries using Gemini AI recommendations."
    elif model_only_count > 0:
        mode = "ai_recommendations"
        disclaimer = "Evaluated across unbranded shopper queries using Gemini AI recommendations."
    else:
        mode = "unmeasured"
        disclaimer = (
            "Simulated preview data is excluded from visibility scores."
            if simulated
            else "No Gemini recommendation evaluations were available for this run."
        )
    return grounded_records, model_only_count, simulated, mode, disclaimer


def _build_audit_stages(inv: Investigation) -> List[AuditStageOut]:
    diag = inv.discovery_diagnostics or {}
    intents_count = len(inv.intent_queries)
    products = inv.evidence_records
    products_count = len(products)
    actions_count = len(inv.diagnostic_actions)
    records = [r for r in inv.visibility_records if is_successful_evaluation(r)]
    grounded_count = sum(1 for r in records if is_search_grounded_evaluation(r))
    model_only_count = sum(1 for r in records if not is_search_grounded_evaluation(r))
    missing_fields = sum(len(p.structured_gaps or []) for p in products)

    sitemap_diag = diag.get("sitemap") or {}
    pages_discovered = (
        sitemap_diag.get("candidate_urls")
        or sitemap_diag.get("urls_found")
        or (diag.get("rendered_crawl") or {}).get("links_found")
        or (diag.get("rendered_crawl") or {}).get("product_pages_attempted")
        or (diag.get("static_crawl") or {}).get("candidate_urls")
        or (diag.get("static_crawl") or {}).get("product_pages_attempted")
        or products_count
    )

    unfinished = inv.status in (InvestigationStatus.PENDING, InvestigationStatus.RUNNING)
    failed = inv.status == InvestigationStatus.FAILED
    err_msg = (inv.error_message or "").lower()

    if unfinished:
        s1_status = "completed" if (diag or products_count > 0) else ("in_progress" if inv.status == InvestigationStatus.RUNNING else "pending")
        s2_status = "completed" if products_count > 0 else ("in_progress" if inv.visibility_records else "pending")
        s3_status = "completed" if products_count > 0 else "pending"
        s4_status = "completed" if inv.visibility_records else ("in_progress" if intents_count > 0 and inv.status == InvestigationStatus.RUNNING else "pending")
        s5_status = "in_progress" if actions_count > 0 else "pending"
    elif failed:
        s1_status = "completed" if (diag or products_count > 0 or "agent_4" in err_msg) else ("failed" if "agent_3" in err_msg else "pending")
        s2_status = "completed" if products_count > 0 else ("failed" if "agent_3" in err_msg else "pending")
        s3_status = "completed" if products_count > 0 else ("failed" if "agent_3" in err_msg else "pending")
        s4_status = "completed" if records else ("failed" if ("agent_2" in err_msg or "agent_1" in err_msg) else "pending")
        s5_status = "completed" if actions_count > 0 else "failed"
    else:
        s1_status = "completed"
        s2_status = "completed" if products_count > 0 else "failed"
        s3_status = "completed" if products_count > 0 else "failed"
        s4_status = "completed" if (grounded_count > 0 or model_only_count > 0) else "failed"
        s5_status = "completed"

    return [
        AuditStageOut(
            stage_number=1,
            key="website_discovery",
            title="Website Discovery",
            status=s1_status,
            message=(
                "Discovered {} candidate pages for {}.".format(pages_discovered, inv.brand_name)
                if s1_status == "completed"
                else "Discovering official storefront and product pages."
                if s1_status == "in_progress"
                else "Website discovery did not complete."
                if s1_status == "failed"
                else "Waiting to start website discovery."
            ),
            counts={"pages_discovered": int(pages_discovered)},
        ),
        AuditStageOut(
            stage_number=2,
            key="product_extraction",
            title="Product Information Extraction",
            status=s2_status,
            message=(
                "Extracted {} verified product pages.".format(products_count)
                if products_count > 0
                else "No matching category product pages could be extracted."
                if s2_status == "failed"
                else "Extracting visible product details."
                if s2_status == "in_progress"
                else "Waiting for website discovery."
            ),
            counts={"products_extracted": products_count},
        ),
        AuditStageOut(
            stage_number=3,
            key="structured_data_inspection",
            title="Structured Data Inspection",
            status=s3_status,
            message=(
                "Inspected {} products and found {} missing structured attributes.".format(
                    products_count, missing_fields
                )
                if products_count > 0
                else "Structured data inspection unavailable without extracted product pages."
                if s3_status == "failed"
                else "Waiting for product extraction."
            ),
            counts={"products_inspected": products_count, "missing_fields": missing_fields},
        ),
        AuditStageOut(
            stage_number=4,
            key="ai_visibility_evaluation",
            title="AI Visibility Evaluation",
            status=s4_status,
            message=(
                "Evaluated {} AI recommendation responses across shopper queries.".format(grounded_count + model_only_count)
                if (grounded_count + model_only_count) > 0
                else "AI visibility evaluation was unavailable or unconfigured."
                if s4_status == "failed"
                else "Evaluating shopper queries across Gemini."
                if s4_status == "in_progress"
                else "Waiting to evaluate shopper queries."
            ),
            counts={
                "queries_processed": intents_count,
                "grounded_responses": grounded_count,
                "model_only_responses": model_only_count,
            },
        ),
        AuditStageOut(
            stage_number=5,
            key="report_generation",
            title="Report Generation",
            status=s5_status,
            message=(
                "Generated {} prioritized recommendations.".format(actions_count)
                if s5_status == "completed"
                else "Finalizing report and recommendations."
                if s5_status == "in_progress"
                else "Report generation stopped before completion."
                if s5_status == "failed"
                else "Pending earlier stages."
            ),
            counts={"recommendations_generated": actions_count},
        ),
    ]


@router.get("", response_model=List[InvestigationSummaryOut])
def list_investigations(
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
) -> List[InvestigationSummaryOut]:
    """Return recent investigations sorted newest-first for Audit History & Dashboard."""
    statement = (
        select(Investigation)
        .options(selectinload(Investigation.evidence_records))
        .order_by(Investigation.created_at.desc())
        .limit(limit)
    )
    rows = db.scalars(statement).all()
    summaries: List[InvestigationSummaryOut] = []
    for inv in rows:
        products = inv.evidence_records
        total_pages = len(products)
        ready_pages = sum(1 for p in products if not (p.structured_gaps or []))
        readiness_score = round((ready_pages / total_pages) * 100, 1) if total_pages > 0 else None
        summaries.append(
            InvestigationSummaryOut(
                id=inv.id,
                brand=inv.brand_name,
                brand_name=inv.brand_name,
                category=inv.category,
                target_url=inv.target_url,
                created_at=inv.created_at,
                status=inv.status,
                pages_analyzed_count=total_pages,
                readiness_score=readiness_score,
            )
        )
    return summaries


@router.post("/preview-queries", response_model=QueryPreviewOut)
def preview_queries(
    payload: QueryPreviewRequest,
    db: Session = Depends(get_db),
) -> QueryPreviewOut:
    """Discover and return unbranded, deduplicated queries for user editing prior to running."""
    prior = db.scalars(
        select(Investigation)
        .where(
            Investigation.brand_name == payload.brand_name,
            Investigation.category == payload.category,
            Investigation.status.in_([InvestigationStatus.COMPLETED, InvestigationStatus.PARTIAL]),
        )
        .options(selectinload(Investigation.evidence_records))
        .order_by(Investigation.created_at.desc())
        .limit(1)
    ).first()
    catalog_context = None
    if prior and prior.evidence_records:
        catalog_context = {
            "audited_products": [
                {
                    "name": item.product_name,
                    "price_inr": float(item.price) if item.price is not None else None,
                    "known_specs": item.extracted_specs or {},
                    "missing_specs": item.structured_gaps or [],
                }
                for item in prior.evidence_records[:12]
                if getattr(item, "source_type", None) == SourceType.OFFICIAL
            ]
        }
    profile = discover_intent_profile(
        payload.category,
        brand_name=payload.brand_name,
        catalog_context=catalog_context,
    )
    return QueryPreviewOut(
        queries=[asdict(q) for q in profile.queries],
        intent_pillars=list(profile.intent_pillars),
        expected_attributes=list(profile.expected_attributes),
    )


@router.post("", response_model=InvestigationCreated, status_code=201)
def create_investigation(
    payload: InvestigationCreate,
    response: Response,
    async_mode: bool = Query(default=False),
    _: None = Depends(pipeline_slot),
    db: Session = Depends(get_db),
    client: httpx.Client = Depends(get_http_client),
    settings: Settings = Depends(get_settings),
) -> InvestigationCreated:
    brand = resolve_brand(payload.brand_name, payload.target_url)
    custom = [q.model_dump() for q in payload.custom_queries] if payload.custom_queries else None
    if async_mode:
        resolved_target_url = payload.target_url or (brand.origin if not brand.dynamic else None)
        investigation = Investigation(
            brand_name=brand.name,
            category=payload.category,
            target_url=resolved_target_url,
            status=InvestigationStatus.RUNNING,
            warnings=[],
        )
        db.add(investigation)
        db.commit()
        session_factory = get_sessionmaker()
        worker = threading.Thread(
            target=run_pipeline_background,
            args=(
                session_factory,
                investigation.id,
                brand,
                payload.category,
                settings,
                payload.target_url,
                custom,
            ),
            daemon=True,
        )
        worker.start()
        url = "/api/investigations/{}/dashboard".format(investigation.id)
        response.headers["Location"] = url
        base = InvestigationOut.model_validate(investigation)
        return InvestigationCreated(**base.model_dump(), dashboard_url=url)

    investigation = run_pipeline(
        db, brand, payload.category, client, settings,
        target_url=payload.target_url, custom_queries=custom,
    )
    url = "/api/investigations/{}/dashboard".format(investigation.id)
    response.headers["Location"] = url
    base = InvestigationOut.model_validate(investigation)
    return InvestigationCreated(**base.model_dump(), dashboard_url=url)


@router.post("/{investigation_id}/replay", response_model=ReplayOut)
def replay_investigation_fix(
    investigation_id: uuid.UUID,
    payload: ReplayRequest,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> ReplayOut:
    """Compare projected readiness before vs after applying a fix, marked explicitly as a simulation."""
    inv = _load_investigation_full(db, investigation_id)
    sim = simulate_replay(
        inv.intent_queries,
        inv.visibility_records,
        inv.evidence_records,
        target_cause=payload.target_cause,
        category=inv.category,
        expected_attributes=inv.expected_attributes or (),
        discovery_diagnostics=inv.discovery_diagnostics,
        product_target=settings.max_products,
    )
    return ReplayOut(**sim)


@router.get("/{investigation_id}/status", response_model=InvestigationStatusOut)
def get_investigation_status(
    investigation_id: uuid.UUID,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> InvestigationStatusOut:
    """Read-only stage-by-stage progress snapshot for Audit Progress tracking."""
    inv = _load_investigation_full(db, investigation_id)
    unfinished = inv.status in (InvestigationStatus.PENDING, InvestigationStatus.RUNNING)
    created_at = inv.created_at.replace(tzinfo=timezone.utc) if inv.created_at.tzinfo is None else inv.created_at
    age = datetime.now(timezone.utc) - created_at
    return InvestigationStatusOut(
        id=inv.id,
        brand_name=inv.brand_name,
        category=inv.category,
        target_url=inv.target_url,
        status=inv.status,
        created_at=inv.created_at,
        is_stale=unfinished and age > timedelta(seconds=settings.pipeline_timeout_s * 2),
        error_message=inv.error_message,
        stages=_build_audit_stages(inv),
    )


@router.get("/{investigation_id}/dashboard", response_model=DashboardOut)
def get_dashboard(
    investigation_id: uuid.UUID,
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_settings),
) -> DashboardOut:
    """Read-only. Never starts or resumes a pipeline."""
    inv = _load_investigation_full(db, investigation_id)

    all_records = inv.visibility_records
    records = [record for record in all_records if is_successful_evaluation(record)]
    grounded_records, model_only_count, simulated, visibility_mode, visibility_disclaimer = _build_visibility_mode(
        records, all_records
    )
    grounded_by_query = {}
    model_by_query = {}
    for row in records:
        target = grounded_by_query if is_search_grounded_evaluation(row) else model_by_query
        target.setdefault(row.query_id, []).append(row)
    all_by_query = {}
    for row in records:
        all_by_query.setdefault(row.query_id, []).append(row)
    measured_queries = grounded_by_query or all_by_query
    active_pool = grounded_records or records
    mentioned = sum(
        sum(1 for row in rows if row.brand_mentioned) / len(rows)
        for rows in measured_queries.values()
    )
    model_mentioned = sum(
        sum(1 for row in rows if row.brand_mentioned) / len(rows)
        for rows in model_by_query.values()
    )
    search_run_count = sum(len(rows) for rows in grounded_by_query.values())
    model_only_run_count = sum(len(rows) for rows in model_by_query.values())
    search_rate = round(mentioned / len(measured_queries), 3) if measured_queries else None
    model_rate = round(model_mentioned / len(model_by_query), 3) if model_by_query else None
    unfinished = inv.status in (InvestigationStatus.PENDING, InvestigationStatus.RUNNING)
    created_at = inv.created_at.replace(tzinfo=timezone.utc) if inv.created_at.tzinfo is None else inv.created_at
    age = datetime.now(timezone.utc) - created_at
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
        previous_grounded = {}
        for row in previous_records:
            if is_search_grounded_evaluation(row):
                previous_grounded.setdefault(row.query_id, []).append(row)
        prev_mentions = sum(
            sum(bool(row.brand_mentioned) for row in group) / len(group)
            for group in previous_grounded.values()
        )
        prev_total = len(previous_grounded)
        current_queries = {q.query_text for q in inv.intent_queries}
        prior_queries = {q.query_text for q in previous.intent_queries}
        current_live = (len(grounded_by_query) == len(inv.intent_queries) and bool(records))
        prior_live = (
            len({row.query_id for row in previous_records if is_search_grounded_evaluation(row)}) == len(previous.intent_queries)
            and bool(previous_records)
        )
        if current_live and prior_live and current_queries == prior_queries:
            previous_summary = PreviousRunSummary(
                id=previous.id,
                created_at=previous.created_at,
                status=previous.status,
                visibility_rate=round(prev_mentions / len(previous.intent_queries), 3) if previous.intent_queries else None,
                products_audited=len(previous.evidence_records),
                schema_gaps=sum(len(row.structured_gaps or []) for row in previous.evidence_records),
            )
    products = inv.evidence_records
    return DashboardOut(
        investigation=InvestigationOut.model_validate(inv),
        is_stale=unfinished and age > timedelta(seconds=settings.pipeline_timeout_s * 2),
        stages=_build_audit_stages(inv),
        agent_1_intents=inv.intent_queries,
        agent_2_visibility=VisibilityBlock(
            summary=VisibilitySummary(
                # Report active Gemini recommendation coverage honestly.
                total_queries=len(measured_queries),
                mentioned=round(mentioned),
                mention_rate=round(mentioned / len(measured_queries), 3) if measured_queries else None,
                simulated=simulated,
                live_queries=len(records),
                grounded_queries=len(grounded_by_query),
                model_only_queries=len(model_by_query),
                mean_confidence=(
                    round(sum(r.confidence or 0 for r in active_pool) / len(active_pool), 2)
                    if active_pool
                    else 0.0
                ),
                search_grounded=bool(active_pool),
                model_only=not grounded_records and model_only_count > 0,
                visibility_mode=visibility_mode,
                disclaimer=visibility_disclaimer,
                search_mention_rate=search_rate,
                model_only_mention_rate=model_rate,
                search_run_count=search_run_count,
                model_only_run_count=model_only_run_count,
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
