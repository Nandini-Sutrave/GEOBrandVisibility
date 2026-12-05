"""FastAPI application factory.

No startup hooks, schedulers, threads or polling. The lifespan only releases
database connections on shutdown. Create tables with: python -m app.init_db
"""
import logging
import uuid
from contextlib import asynccontextmanager
from typing import AsyncIterator, Awaitable, Callable

from fastapi import FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware

from app.api.investigations import router as investigations_router
from app.config import get_settings
from app.database import dispose_engine
from app.errors import error_response, register_error_handlers

logger = logging.getLogger("geo")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    yield
    dispose_engine()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(title="GEO Brand Visibility API", version="0.1.0", lifespan=lifespan)

    @app.middleware("http")
    async def request_context(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request.state.request_id = uuid.uuid4().hex
        try:
            response = await call_next(request)
        except Exception:  # last line of defence: log it, leak nothing
            logger.exception("unhandled error [%s]", request.state.request_id)
            response = error_response(
                request, 500, "internal_error", "An unexpected error occurred."
            )
        response.headers["X-Request-ID"] = request.state.request_id
        return response

    # Added last so it is outermost and error responses also carry CORS headers.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )
    register_error_handlers(app)
    app.include_router(investigations_router)
    return app


app = create_app()
