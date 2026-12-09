"""Sequential, synchronous orchestration of the four agents.

Each stage commits on its own, so a failure leaves earlier results inspectable
and no transaction (or pooled connection) is held during network calls.
"""
import logging
import uuid
from dataclasses import asdict
from typing import Any, Callable, Dict, List, Optional, TypeVar
from urllib.parse import urlsplit

import httpx
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.agents.diagnostics import diagnose, request_followup_urls
from app.agents.evidence import (
    _inspect_non_pdp_page,
    _make_fetch_failed_record,
    collect_official_evidence,
    verify_quotes_on_page,
)
from app.agents.intent import (
    Intent,
    IntentProfile,
    assign_catalog_targets,
    build_custom_intent_profile,
    discover_intent_profile,
)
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
    SourceType,
)
from app.services.brands import BrandSource
from app.services.deadline import Deadline, DeadlineExceeded
from app.services.fetcher import FetchError, SafeFetcher
from app.services.gemini_keys import KeyCooldownPool

logger = logging.getLogger("geo.pipeline")
T = TypeVar("T")


def _run_stage_with_retry(
    stage_name: str,
    stage_log: List[Dict[str, Any]],
    fn: Callable[[], T],
    retries: int = 1,
) -> T:
    """Plain-code orchestrator step runner with bounded retries and recorded status."""
    attempts = 0
    last_exc: Optional[Exception] = None
    while attempts <= retries:
        attempts += 1
        try:
            res = fn()
            stage_log.append({"stage": stage_name, "status": "completed", "attempts": attempts})
            return res
        except (DeadlineExceeded, SQLAlchemyError):
            stage_log.append({"stage": stage_name, "status": "failed", "attempts": attempts})
            raise
        except Exception as exc:
            last_exc = exc
            logger.warning("Stage %s attempt %d failed (%s).", stage_name, attempts, exc)
            if attempts > retries:
                stage_log.append({
                    "stage": stage_name,
                    "status": "failed",
                    "attempts": attempts,
                    "error": str(exc)[:200],
                })
                raise
    assert last_exc is not None
    raise last_exc


def run_pipeline(
    db: Session,
    brand: BrandSource,
    category: str,
    client: httpx.Client,
    settings: Settings,
    evaluator: Optional[VisibilityEvaluator] = None,
    target_url: Optional[str] = None,
    custom_queries: Optional[List[Dict[str, Any]]] = None,
    existing_investigation_id: Optional[uuid.UUID] = None,
) -> Investigation:
    deadline = Deadline(settings.pipeline_timeout_s)
    resolved_target_url = target_url or (brand.origin if not brand.dynamic else None)

    if existing_investigation_id is not None:
        investigation = db.get(Investigation, existing_investigation_id)
        if investigation is None:
            raise PipelineError("Investigation not found.", 404)
        investigation.status = InvestigationStatus.RUNNING
        db.commit()
    else:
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
    stage_log: List[Dict[str, Any]] = []
    try:
        prior = db.scalars(
            select(Investigation)
            .where(
                Investigation.brand_name == brand.name,
                Investigation.category == category,
                Investigation.id != investigation_id,
                Investigation.status.in_([InvestigationStatus.COMPLETED, InvestigationStatus.PARTIAL]),
            )
            .options(
                selectinload(Investigation.intent_queries),
                selectinload(Investigation.evidence_records),
            )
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
        real_catalog = [
            item for item in (prior.evidence_records if prior else [])
            if str(getattr(item.source_type, "value", item.source_type)) == "official"
            and item.price is not None
            and getattr(item, "fetch_status", "clear") != "fetch_failed"
        ]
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
                    if getattr(item, "fetch_status", "clear") != "fetch_failed"
                ]
            }
        api_keys = configured_gemini_api_keys(settings)
        key_pool = KeyCooldownPool(api_keys)
        if custom_queries:
            profile = _run_stage_with_retry(
                "agent_1_intent",
                stage_log,
                lambda: build_custom_intent_profile(
                    custom_queries, category=category, brand_name=brand.name, catalog_context=catalog_context
                ),
            )
        elif (
            prior
            and len(prior.intent_queries) == 15
            and len(prior.intent_pillars or []) == 5
            and all(count == 3 for count in prior_query_counts.values())
            and prior.expected_attributes
        ):
            prior_pillars = prior.intent_pillars or sorted({q.intent_type for q in prior.intent_queries})
            profile = IntentProfile(
                queries=[Intent(
                    q.query_text, q.intent_type, q.criteria or [], q.constraints or {},
                    q.eligible_products or [], q.price_band,
                ) for q in prior.intent_queries],
                intent_pillars=prior_pillars,
                expected_attributes=list(prior.expected_attributes),
            )
            investigation.intent_profile_reused = True
            stage_log.append({"stage": "agent_1_intent", "status": "completed", "attempts": 1, "reused": True})
        else:
            profile = _run_stage_with_retry(
                "agent_1_intent",
                stage_log,
                lambda: discover_intent_profile(
                    category,
                    brand_name=brand.name,
                    catalog_context=catalog_context,
                    cooldown_pool=key_pool,
                ),
            )
        investigation.expected_attributes = list(profile.expected_attributes)
        investigation.intent_pillars = list(profile.intent_pillars)
        db.commit()
        if evaluator is None:
            if api_keys:
                evaluator = LiveGeminiEvaluator(
                    api_keys=api_keys,
                    category=category,
                    expected_attributes=profile.expected_attributes,
                    cooldown_pool=key_pool,
                )
            elif settings.enable_simulated_visibility:
                evaluator = SimulatedEvaluator()
            else:
                pipeline_warnings.append("Visibility not measured: configure GEMINI_API_KEY or GEMINI_API_KEYS for AI recommendation evaluation.")
        queries = [
            IntentQuery(
                id=uuid.uuid4(),
                investigation_id=investigation_id,
                query_text=i.query_text,
                intent_type=i.intent_type,
                criteria=list(i.criteria or profile.expected_attributes),
                constraints=dict(i.constraints or {}),
                eligible_products=list(i.eligible_products) if i.eligible_products else [
                    item.product_name for item in real_catalog
                    if (i.constraints or {}).get("max_price") is None or float(item.price) <= float(i.constraints["max_price"])
                ],
                price_band=i.price_band or (
                    {"currency": "INR", "min": str(min(item.price for item in real_catalog)), "max": str(max(item.price for item in real_catalog))}
                    if real_catalog else None
                ),
            )
            for i in profile.queries
        ]
        db.add_all(queries)
        db.commit()

        stage = "agent_2_visibility"
        visibility: List[AIVisibilityRecord] = []
        vis_budget = Deadline(
            min(max(12.0, deadline.remaining() * 0.45), max(12.0, deadline.remaining() - settings.pipeline_reserve_s))
        )
        if evaluator is None:
            evaluated = []
            stage_log.append({"stage": "agent_2_visibility", "status": "skipped", "attempts": 0})
        elif hasattr(evaluator, "evaluate_batch"):
            try:
                evaluated = _run_stage_with_retry(
                    "agent_2_visibility",
                    stage_log,
                    lambda: evaluator.evaluate_batch(brand.name, queries, vis_budget),
                )
            except DeadlineExceeded:
                evaluated = []
                pipeline_warnings.append("AI visibility evaluation hit its stage time budget; continuing with storefront evidence.")
        else:
            def _eval_seq():
                out = []
                for query in queries:
                    if vis_budget.remaining() <= 0.5:
                        pipeline_warnings.append("AI visibility evaluation reached its stage budget early; partial answers saved.")
                        break
                    out.append((query, evaluator.evaluate(brand.name, query.query_text)))
                return out

            evaluated = _run_stage_with_retry("agent_2_visibility", stage_log, _eval_seq)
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
        if api_keys and isinstance(evaluator, LiveGeminiEvaluator) and (
            len(visibility) < len(queries) or evaluator.has_incomplete_results
        ):
            pipeline_warnings.append("AI visibility evaluation was incomplete; unavailable responses were left unmeasured.")

        # Pass criteria and winner URLs from Query + Visibility agents directly to Evidence.
        evidence_criteria: List[str] = []
        for q in queries:
            for c in q.criteria or ():
                if c and c not in evidence_criteria:
                    evidence_criteria.append(c)
        for vr in visibility:
            for c in vr.criteria or ():
                if c and c not in evidence_criteria:
                    evidence_criteria.append(c)
        if not evidence_criteria:
            evidence_criteria = list(profile.expected_attributes or ())
        winner_urls: List[str] = []
        for vr in visibility:
            if vr.brand_mentioned:
                continue
            for u in vr.cited_urls or ():
                if u and u not in winner_urls:
                    winner_urls.append(u)

        stage = "agent_3_evidence"
        crawl_budget = max(5.0, deadline.remaining() - settings.pipeline_reserve_s)
        allowed_hosts = list(brand.allowed_hosts)
        fetcher = SafeFetcher(client, settings, allowed_hosts, Deadline(crawl_budget))
        collected = _run_stage_with_retry(
            "agent_3_evidence",
            stage_log,
            lambda: collect_official_evidence(
                fetcher,
                brand,
                category,
                settings,
                target_url=target_url,
                expected_attributes=evidence_criteria,
                criteria=evidence_criteria,
                winner_urls=winner_urls,
                cooldown_pool=key_pool,
            ),
        )
        all_collected_records = list(collected.records or []) + list(collected.auxiliary_records or [])
        evidence = [
            EvidenceRecord(id=uuid.uuid4(), investigation_id=investigation_id, **asdict(r))
            for r in all_collected_records
        ]
        db.add_all(evidence)
        db.commit()

        # Verify visibility quotes against inspected pages when official/winner URLs were fetched
        if evidence and visibility:
            page_text_by_url = {
                str(ev.source_url).rstrip("/").lower(): " ".join([ev.product_name or "", ev.visible_text or ""])
                for ev in evidence
                if getattr(ev, "fetch_status", "clear") != "fetch_failed"
            }
            for vr in visibility:
                if not vr.quoted_sentences:
                    continue
                for u in vr.cited_urls or ():
                    page_blob = page_text_by_url.get(str(u).rstrip("/").lower())
                    if page_blob:
                        verified_q, _rejected_q = verify_quotes_on_page(vr.quoted_sentences, page_blob)
                        vr.quoted_sentences = verified_q
                        break

        # Update queries with real catalog price bands and eligible products when newly crawled
        live_official_catalog = [
            {
                "product_name": ev.product_name,
                "price": float(ev.price) if ev.price is not None else None,
                "visible_text": ev.visible_text,
                "extracted_specs": ev.extracted_specs,
            }
            for ev in evidence
            if ev.source_type == SourceType.OFFICIAL and ev.price is not None and getattr(ev, "fetch_status", "clear") != "fetch_failed"
        ]
        if live_official_catalog:
            updated_targets = assign_catalog_targets(
                [Intent(q.query_text, q.intent_type, q.criteria or [], q.constraints or {}, q.eligible_products or [], q.price_band) for q in queries],
                live_official_catalog,
                evidence_criteria,
            )
            for q_row, target in zip(queries, updated_targets):
                q_row.eligible_products = list(target.eligible_products)
                if target.price_band is not None:
                    q_row.price_band = dict(target.price_band)
            db.commit()

        # Feedback loop: Diagnosis may ask Evidence for another page at most twice.
        feedback_loops_run = 0
        for _ in range(2):
            if deadline.remaining() <= settings.pipeline_reserve_s:
                break
            followup_urls, extra_criteria = request_followup_urls(queries, visibility, evidence, max_urls=2)
            if not followup_urls:
                break
            feedback_loops_run += 1
            loop_criteria = list(dict.fromkeys(evidence_criteria + extra_criteria))
            extra_hosts = set(brand.allowed_hosts)
            for u in followup_urls:
                host = urlsplit(u).netloc.lower()
                if host:
                    extra_hosts.add(host)
            loop_fetcher = SafeFetcher(client, settings, extra_hosts, Deadline(max(0.5, deadline.remaining() - settings.pipeline_reserve_s)))
            new_rows: List[EvidenceRecord] = []
            for f_url in followup_urls:
                try:
                    final_url, body = loop_fetcher.get(f_url)
                    is_official = urlsplit(final_url).netloc.lower() in {h.lower() for h in brand.allowed_hosts}
                    role = "official_collection" if is_official else "winner_page"
                    rec = _inspect_non_pdp_page(
                        final_url, body, loop_criteria, role, SourceType.OFFICIAL if is_official else SourceType.MARKETPLACE
                    )
                    new_rows.append(EvidenceRecord(id=uuid.uuid4(), investigation_id=investigation_id, **asdict(rec)))
                except FetchError as exc:
                    is_official = urlsplit(f_url).netloc.lower() in {h.lower() for h in brand.allowed_hosts}
                    rec = _make_fetch_failed_record(
                        f_url, loop_criteria, "official_collection" if is_official else "winner_page",
                        SourceType.OFFICIAL if is_official else SourceType.MARKETPLACE, str(exc)
                    )
                    new_rows.append(EvidenceRecord(id=uuid.uuid4(), investigation_id=investigation_id, **asdict(rec)))
                except Exception:
                    continue
            if new_rows:
                db.add_all(new_rows)
                db.commit()
                evidence.extend(new_rows)

        collected.diagnostics["feedback_loops_run"] = feedback_loops_run

        stage = "agent_4_diagnostics"
        deadline.check()
        diagnosed_actions = _run_stage_with_retry(
            "agent_4_diagnostics",
            stage_log,
            lambda: diagnose(
                queries,
                visibility,
                evidence,
                category=category,
                expected_attributes=evidence_criteria or profile.expected_attributes,
                discovery_diagnostics=collected.diagnostics,
                product_target=settings.max_products,
                cooldown_pool=key_pool,
            ),
        )
        db.add_all(
            DiagnosticAction(investigation_id=investigation_id, **asdict(action))
            for action in diagnosed_actions
        )
        collected.diagnostics["pipeline_stages"] = stage_log
        collected.diagnostics["key_cooldowns"] = key_pool.status_snapshot()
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


def run_pipeline_background(
    session_factory: Callable[[], Session],
    investigation_id: uuid.UUID,
    brand: BrandSource,
    category: str,
    settings: Settings,
    target_url: Optional[str] = None,
    custom_queries: Optional[List[Dict[str, Any]]] = None,
) -> None:
    """Execute the 4-agent pipeline safely in a worker thread with its own DB & HTTP client."""
    db = session_factory()
    try:
        with httpx.Client(follow_redirects=False) as client:
            run_pipeline(
                db,
                brand,
                category,
                client,
                settings,
                target_url=target_url,
                custom_queries=custom_queries,
                existing_investigation_id=investigation_id,
            )
    except Exception:
        logger.exception("Background audit failed cleanly for %s", investigation_id)
    finally:
        db.close()
