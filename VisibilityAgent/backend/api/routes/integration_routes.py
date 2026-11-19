import json
from typing import List, Optional
from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session
from database import get_db
from schemas import Agent3ResponseRecord, Agent4Payload
from services.integration_service import IntegrationService

router = APIRouter(prefix="/api/integrations", tags=["Multi-Agent Integrations"])


@router.get("/agent3/{analysis_id}", response_model=List[Agent3ResponseRecord])
def get_agent3_integration_data(
    analysis_id: str,
    export: bool = Query(False, description="If true, downloads payload as a JSON file"),
    db: Session = Depends(get_db)
):
    """
    Critical Integration Contract: Agent 2 -> Agent 3 (Evidence & Freshness Agent)
    Delivers standardized response records containing raw AI responses, extracted brand mentions,
    recommendations, and actual citations for independent verification.
    """
    try:
        data = IntegrationService.get_agent3_payload(db, analysis_id)
        if export:
            json_str = json.dumps([r.model_dump() for r in data], indent=2)
            return Response(
                content=json_str,
                media_type="application/json",
                headers={
                    "Content-Disposition": f"attachment; filename=agent2_to_agent3_{analysis_id}.json"
                }
            )
        return data
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Integration export error: {str(e)}")


@router.get("/agent4/{analysis_id}", response_model=Agent4Payload)
def get_agent4_integration_data(
    analysis_id: str,
    export: bool = Query(False, description="If true, downloads payload as a JSON file"),
    db: Session = Depends(get_db)
):
    """
    Critical Integration Contract: Agent 2 -> Agent 4 (Diagnosis & Recommendation Agent)
    Delivers standardized visibility metrics, competitor comparison, summary statistics,
    and query-level explainability for final diagnosis alongside Agent 1 & Agent 3 data.
    """
    try:
        data = IntegrationService.get_agent4_payload(db, analysis_id)
        if export:
            json_str = json.dumps(data.model_dump(), indent=2)
            return Response(
                content=json_str,
                media_type="application/json",
                headers={
                    "Content-Disposition": f"attachment; filename=agent2_to_agent4_{analysis_id}.json"
                }
            )
        return data
    except ValueError as ve:
        raise HTTPException(status_code=404, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Integration export error: {str(e)}")
