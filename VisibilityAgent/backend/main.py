from datetime import datetime, timezone
import logging
from fastapi import FastAPI, Request, Depends
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from config import settings
from database import init_db, engine
from schemas import HealthResponse
from api.routes import (
    import_routes,
    analysis_routes,
    visibility_routes,
    response_routes,
    citation_routes,
    integration_routes
)

logging.basicConfig(
    level=getattr(logging, settings.LOG_LEVEL.upper(), logging.INFO),
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger("SearchShift-Agent2")

# Initialize database tables
try:
    init_db()
    logger.info("Database initialized successfully.")
except Exception as e:
    logger.error(f"Failed to initialize database: {e}")

app = FastAPI(
    title="SearchShift - Agent 2: Visibility & Retrieval Agent",
    description="Explainable Multi-Agent Framework for Brand Visibility Optimization in AI-Powered Search",
    version=settings.APP_VERSION
)

# CORS configuration
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Global Exception Handler
@app.exception_handler(Exception)
async def global_exception_handler(request: Request, exc: Exception):
    logger.error(f"Unhandled exception at {request.url.path}: {exc}", exc_info=True)
    return JSONResponse(
        status_code=500,
        content={"detail": f"Internal server error: {str(exc)}"}
    )

# Include Routers
app.include_router(import_routes.router)
app.include_router(analysis_routes.router)
app.include_router(visibility_routes.router)
app.include_router(response_routes.router)
app.include_router(citation_routes.router)
app.include_router(integration_routes.router)


from sqlalchemy.orm import Session
from sqlalchemy import text
from dependencies import get_db

@app.get("/api/health", response_model=HealthResponse, tags=["Health"])
def health_check(db: Session = Depends(get_db)):
    """
    Returns system health, database connection status, and Gemini API configuration state.
    """
    db_status = "connected"
    try:
        db.execute(text("SELECT 1"))
    except Exception as e:
        db_status = f"error: {str(e)}"

    gemini_configured = bool(settings.GEMINI_API_KEY and settings.GEMINI_API_KEY.strip())

    return HealthResponse(
        status="ok" if db_status == "connected" else "degraded",
        database=db_status,
        gemini_configured=gemini_configured,
        gemini_model=settings.GEMINI_MODEL,
        version=settings.APP_VERSION,
        timestamp=datetime.now(timezone.utc).isoformat()
    )


if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        "main:app",
        host=settings.BACKEND_HOST,
        port=settings.BACKEND_PORT,
        reload=True
    )
