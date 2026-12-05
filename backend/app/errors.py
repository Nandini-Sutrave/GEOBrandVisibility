"""One error envelope for every failure:
{"error": {"code", "message", "request_id", "details"}}
"""
import logging
from typing import Any, Dict, Optional

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import exc as sa_exc
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger("geo.errors")


class AppError(Exception):
    status_code = 500
    code = "internal_error"

    def __init__(
        self,
        message: str,
        details: Any = None,
        headers: Optional[Dict[str, str]] = None,
    ) -> None:
        super().__init__(message)
        self.message = message
        self.details = details
        self.headers = headers


class NotFoundError(AppError):
    status_code = 404
    code = "not_found"


class UnsupportedBrandError(AppError):
    status_code = 422
    code = "unsupported_brand"


class CapacityError(AppError):
    status_code = 429
    code = "pipeline_capacity_reached"


class PipelineError(AppError):
    code = "pipeline_failed"

    def __init__(self, message: str, status_code: int = 500, details: Any = None) -> None:
        super().__init__(message, details)
        self.status_code = status_code


def classify_db_error(exc: sa_exc.SQLAlchemyError) -> "tuple[int, str, str]":
    pgcode = getattr(getattr(exc, "orig", None), "pgcode", None)
    if pgcode == "57014":
        return 504, "database_timeout", "A database statement exceeded its time limit."
    if pgcode == "55P03":
        return 503, "database_busy", "The database could not acquire a lock in time."
    if isinstance(exc, (sa_exc.OperationalError, sa_exc.TimeoutError)):
        return 503, "database_unavailable", "The database is unavailable."
    if isinstance(exc, sa_exc.IntegrityError):
        return 409, "integrity_conflict", "The request conflicts with existing data."
    return 500, "database_error", "A database error occurred."


def error_response(
    request: Request,
    status_code: int,
    code: str,
    message: str,
    details: Any = None,
    headers: Optional[Dict[str, str]] = None,
) -> JSONResponse:
    body = {
        "error": {
            "code": code,
            "message": message,
            "request_id": getattr(request.state, "request_id", None),
            "details": details,
        }
    }
    return JSONResponse(body, status_code=status_code, headers=headers)


def register_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        return error_response(
            request, exc.status_code, exc.code, exc.message, exc.details, exc.headers
        )

    @app.exception_handler(RequestValidationError)
    async def handle_validation(request: Request, exc: RequestValidationError) -> JSONResponse:
        # Only location, message and type: never echo raw input back.
        details = [{k: e.get(k) for k in ("loc", "msg", "type")} for e in exc.errors()]
        return error_response(
            request, 422, "validation_error", "Request validation failed.", details
        )

    @app.exception_handler(StarletteHTTPException)
    async def handle_http(request: Request, exc: StarletteHTTPException) -> JSONResponse:
        return error_response(
            request, exc.status_code, "http_error", str(exc.detail), headers=exc.headers
        )

    @app.exception_handler(sa_exc.SQLAlchemyError)
    async def handle_database(request: Request, exc: sa_exc.SQLAlchemyError) -> JSONResponse:
        status_code, code, message = classify_db_error(exc)
        logger.error("database error [%s]", getattr(request.state, "request_id", "-"), exc_info=exc)
        return error_response(request, status_code, code, message)
