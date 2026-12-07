"""Sequential, synchronous orchestration of the four agents.

Each stage commits on its own, so a failure leaves earlier results inspectable
and no transaction (or pooled connection) is held during network calls.
"""
import logging
import uuid
from dataclasses import asdict
from typing import List, Optional

import httpx
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.agents.diagnostics import diagnose
from app.agents.evidence import collect_official_evidence
from app.agents.intent import Intent, IntentProfile, discover_intent_profile
from app.agents.visibility import LiveGeminiEvaluator, SimulatedEvaluator, VisibilityEvaluator
from app.config import Settings, configured_gemini_api_keys
from app.errors import PipelineError, classify_db_error
from app.models import (
    AIVisibilityRecord,
    DiagnosticAction,
    EvidenceRecord,
    IntentQuery,
    Investigation,
    InvestigationStatus,
)
from app.services.brands import BrandSource
from app.services.deadline import Deadline, DeadlineExceeded
from app.services.fetcher import SafeFetcher

logger = logging.getLogger("geo.pipeline")


def run_pipeline(
    db: Session,
    brand: BrandSource,
    category: str,
    client: httpx.Client,
    settings: Settings,
    evaluator: Optional[VisibilityEvaluator] = None,
    target_url: Optional[str] = None,
) -> Investigation:
    deadline = Deadline(settings.pipeline_timeout_s)
    resolved_target_url = target_url or (brand.origin if not brand.dynamic else None)

    investigation = Investigation(
        brand_name=brand.name,
        category=category,
        target_url=resolved_target_url,
        status=InvestigationStatus.RUNNING,
        warnings=[],
    )
    db.add(investigation)
    db.commit()
    # Capture the id now: after a rollback, attribute access could hit a dead DB.
    investigation_id = investigation.id
    stage = "agent_1_intent"
    pipeline_warnings: List[str] = []
    try:
        prior = db.scalars(
            select(Investigation)
            .where(
                Investigation.brand_name == brand.name,
                Investigation.category == category,
                Investigation.id != investigation_id,
                Investigation.status.in_([InvestigationStatus.COMPLETED, InvestigationStatus.PARTIAL]),
            )
            .options(selectinload(Investigation.intent_queries))
            .order_by(Investigation.created_at.desc())
            .limit(1)
        ).first()
        prior_query_counts = (
            {
                pillar: sum(query.intent_type == pillar for query in prior.intent_queries)
                for pillar in (prior.intent_pillars or [])
            }
            if prior
            else {}
        )
        if (
            prior
            and len(prior.intent_queries) == 15
            and len(prior.intent_pillars or []) == 5
            and all(count == 3 for count in prior_query_counts.values())
            and prior.expected_attributes
        ):
            prior_pillars = prior.intent_pillars or sorted({q.intent_type for q in prior.intent_queries})
            profile = IntentProfile(
                queries=[Intent(q.query_text, q.intent_type) for q in prior.intent_queries],
                intent_pillars=prior_pillars,
                expected_attributes=list(prior.expected_attributes),
            )
            investigation.intent_profile_reused = True
        else:
            profile = discover_intent_profile(category)
        investigation.expected_attributes = list(profile.expected_attributes)
        investigation.intent_pillars = list(profile.intent_pillars)
        db.commit()
        api_keys = configured_gemini_api_keys(settings)
        if evaluator is None:
            if api_keys:
                evaluator = LiveGeminiEvaluator(
                    api_keys=api_keys,
                    category=category,
                    expected_attributes=profile.expected_attributes,
                )
            elif settings.enable_simulated_visibility:
                evaluator = SimulatedEvaluator()
            else:
                pipeline_warnings.append("Visibility not measured: configure GEMINI_API_KEY or GEMINI_API_KEYS for live search-grounded evaluation.")
        queries = [
            IntentQuery(
                id=uuid.uuid4(),
                investigation_id=investigation_id,
                query_text=i.query_text,
                intent_type=i.intent_type,
            )
            for i in profile.queries
        ]
        db.add_all(queries)
        db.commit()

        stage = "agent_2_visibility"
        visibility: List[AIVisibilityRecord] = []
        if evaluator is None:
            evaluated = []
        elif hasattr(evaluator, "evaluate_batch"):
            evaluated = evaluator.evaluate_batch(brand.name, queries, deadline)
        else:
            evaluated = []
            for query in queries:
                deadline.check()
                evaluated.append((query, evaluator.evaluate(brand.name, query.query_text)))
        for query, result in evaluated:
            if result is None:
                continue
            result_data = asdict(result)
            result_data["evaluator"] = result.evaluator or evaluator.name
            visibility.append(
                AIVisibilityRecord(
                    investigation_id=investigation_id,
                    query_id=query.id,
                    **result_data,
                )
            )
        db.add_all(visibility)
        db.commit()
        if api_keys and isinstance(evaluator, LiveGeminiEvaluator) and len(visibility) < len(queries):
            pipeline_warnings.append("Live visibility evaluation was incomplete; unavailable queries were left unmeasured.")

        stage = "agent_3_evidence"
        deadline.check()
        crawl_budget = max(0.0, deadline.remaining() - settings.pipeline_reserve_s)
        allowed_hosts = list(brand.allowed_hosts)
        fetcher = SafeFetcher(client, settings, allowed_hosts, Deadline(crawl_budget))
        collected = collect_official_evidence(
            fetcher,
            brand,
            category,
            settings,
            target_url=target_url,
            expected_attributes=profile.expected_attributes,
        )
        evidence = [
            EvidenceRecord(id=uuid.uuid4(), investigation_id=investigation_id, **asdict(r))
            for r in collected.records
        ]
        db.add_all(evidence)
        db.commit()

        stage = "agent_4_diagnostics"
        deadline.check()
        db.add_all(
            DiagnosticAction(investigation_id=investigation_id, **asdict(action))
            for action in diagnose(
                queries,
                visibility,
                evidence,
                category=category,
                expected_attributes=profile.expected_attributes,
            )
        )
        investigation.discovery_diagnostics = collected.diagnostics
        all_warnings = pipeline_warnings + collected.warnings
        investigation.warnings = all_warnings[:50]
        investigation.status = (
            InvestigationStatus.PARTIAL if all_warnings else InvestigationStatus.COMPLETED
        )
        db.commit()
        return investigation
    except Exception as exc:
        logger.exception("investigation %s failed at %s", investigation_id, stage)
        if isinstance(exc, DeadlineExceeded):
            status_code, reason = 504, "Pipeline time budget exceeded"
        elif isinstance(exc, SQLAlchemyError):
            status_code, reason = classify_db_error(exc)[0], "Database failure"
        else:
            status_code, reason = 500, "Internal agent failure"
        message = "{} during {}.".format(reason, stage)
        recorded = _mark_failed(db, investigation_id, message)
        raise PipelineError(
            message,
            status_code,
            details={
                "investigation_id": str(investigation_id),
                "failure_recorded": recorded,
            },
        ) from exc


def _mark_failed(db: Session, investigation_id: uuid.UUID, message: str) -> bool:
    try:
        db.rollback()
        row = db.get(Investigation, investigation_id)
        if row is None:
            return False
        row.status = InvestigationStatus.FAILED
        row.error_message = message[:300]
        db.commit()
        return True
    except SQLAlchemyError:
        logger.exception("could not record failure for %s", investigation_id)
        db.rollback()
        return False
