from fastapi import Depends
from sqlalchemy.orm import Session
from database import get_db
from providers.gemini_provider import GeminiProvider
from services.response_collector import ResponseCollector


def get_gemini_provider() -> GeminiProvider:
    return GeminiProvider()


def get_response_collector(provider: GeminiProvider = Depends(get_gemini_provider)) -> ResponseCollector:
    return ResponseCollector(provider=provider)
