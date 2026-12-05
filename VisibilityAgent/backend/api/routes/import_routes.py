import json
from typing import Union, List, Dict, Any, Optional
from fastapi import APIRouter, Depends, HTTPException, UploadFile, File, Body
from sqlalchemy.orm import Session
from database import get_db
from schemas import (
    ImportQueriesRequest,
    ImportQueriesResponse,
    BenchmarkQueryInput
)
from services.query_service import QueryService

router = APIRouter(prefix="/api", tags=["Query Import"])


@router.post("/import-queries", response_model=ImportQueriesResponse)
def import_queries(
    payload: Dict[str, Any] = Body(...),
    db: Session = Depends(get_db)
):
    """
    Imports Agent 1 benchmark queries along with brand configuration.
    Supports:
    - Standard envelope: {"target_brand": "...", "competitor_brands": [...], "queries": [...]}
    - Array of queries or envelope with 'queries' key
    - Single query object
    """
    try:
        # Check if payload is an envelope with brand configuration
        if "target_brand" in payload:
            target_brand = payload.get("target_brand", "")
            competitor_brands = payload.get("competitor_brands", [])
            provider = payload.get("provider", "gemini")
            raw_queries = payload.get("queries", [])
        else:
            # Fallback if queries directly supplied or different envelope
            target_brand = payload.get("target_brand", "TargetBrand")
            competitor_brands = payload.get("competitors", [])
            provider = payload.get("provider", "gemini")
            raw_queries = payload.get("queries", [])
            if not raw_queries and "query_id" in payload:
                raw_queries = [payload]

        if not target_brand or not str(target_brand).strip():
            raise HTTPException(status_code=400, detail="target_brand is required and cannot be empty")

        parsed_queries: List[BenchmarkQueryInput] = []
        for item in raw_queries:
            if isinstance(item, dict):
                parsed_queries.append(BenchmarkQueryInput(**item))

        req = ImportQueriesRequest(
            target_brand=target_brand,
            competitor_brands=competitor_brands,
            provider=provider,
            queries=parsed_queries
        )

        return QueryService.process_import(db, req)

    except ValueError as ve:
        raise HTTPException(status_code=422, detail=str(ve))
    except HTTPException:
        raise
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to process query import: {str(e)}")


@router.post("/import-queries/upload", response_model=ImportQueriesResponse)
async def import_queries_file(
    file: UploadFile = File(...),
    target_brand: Optional[str] = None,
    competitors: Optional[str] = None,  # comma-separated if passed as query/form
    provider: Optional[str] = "gemini",
    db: Session = Depends(get_db)
):
    """
    Accepts JSON file upload containing Agent 1 benchmark queries.
    """
    try:
        content = await file.read()
        data = json.loads(content.decode("utf-8"))

        if isinstance(data, list):
            # Array of queries
            raw_queries = data
            final_target = target_brand or "TargetBrand"
            comp_list = [c.strip() for c in (competitors or "").split(",") if c.strip()]
        elif isinstance(data, dict):
            final_target = target_brand or data.get("target_brand") or "TargetBrand"
            comp_list = data.get("competitor_brands") or data.get("competitors") or []
            if competitors:
                comp_list = [c.strip() for c in competitors.split(",") if c.strip()]
            raw_queries = data.get("queries") or ([data] if "query_id" in data else [])
        else:
            raise HTTPException(status_code=400, detail="Invalid JSON file format. Must be an object or array.")

        parsed_queries = [BenchmarkQueryInput(**q) for q in raw_queries if isinstance(q, dict)]

        req = ImportQueriesRequest(
            target_brand=final_target,
            competitor_brands=comp_list,
            provider=provider or "gemini",
            queries=parsed_queries
        )

        return QueryService.process_import(db, req)

    except json.JSONDecodeError:
        raise HTTPException(status_code=400, detail="Uploaded file is not valid JSON")
    except ValueError as ve:
        raise HTTPException(status_code=422, detail=str(ve))
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"File import failed: {str(e)}")
