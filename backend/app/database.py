"""Engine and session management.

The engine is built lazily on the first request that needs it. Importing the app
or starting the server opens no database connection.
"""
from functools import lru_cache
from typing import Iterator

from sqlalchemy import MetaData, create_engine
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from app.config import Settings, get_settings

NAMING_CONVENTION = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s",
    "pk": "pk_%(table_name)s",
}


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING_CONVENTION)


def build_engine(settings: Settings) -> Engine:
    url = settings.database_url
    if url.startswith("sqlite"):
        kwargs = {
            "connect_args": {"check_same_thread": False},
            "pool_pre_ping": True,
        }
        if ":memory:" in url or url.rstrip("/") in ("sqlite:", "sqlite://"):
            from sqlalchemy.pool import StaticPool

            kwargs["poolclass"] = StaticPool
        return create_engine(url, **kwargs)

    server_options = " ".join(
        [
            "-c statement_timeout={}".format(settings.db_statement_timeout_ms),
            "-c lock_timeout={}".format(settings.db_lock_timeout_ms),
            "-c idle_in_transaction_session_timeout={}".format(settings.db_idle_tx_timeout_ms),
            "-c timezone=UTC",
        ]
    )
    return create_engine(
        url,
        pool_size=settings.db_pool_size,
        max_overflow=settings.db_max_overflow,
        pool_timeout=settings.db_pool_timeout_s,
        pool_pre_ping=True,
        pool_recycle=1800,
        connect_args={
            "connect_timeout": settings.db_connect_timeout_s,
            # Note: PgBouncer rejects "options" unless configured to ignore it.
            "options": server_options,
            # Detect a silently dead network path, which server-side timeouts cannot.
            "keepalives": 1,
            "keepalives_idle": 30,
            "keepalives_interval": 5,
            "keepalives_count": 3,
            "tcp_user_timeout": settings.db_statement_timeout_ms + 5000,
        },
    )


@lru_cache
def get_engine() -> Engine:
    return build_engine(get_settings())


@lru_cache
def get_sessionmaker() -> "sessionmaker[Session]":
    # expire_on_commit=False: reading an object after commit must not silently
    # reopen a transaction (and hold a connection) while Agent 3 is on the network.
    return sessionmaker(bind=get_engine(), expire_on_commit=False)


def get_db() -> Iterator[Session]:
    """FastAPI dependency: one session per request, always rolled back on error."""
    session = get_sessionmaker()()
    try:
        yield session
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def dispose_engine() -> None:
    if get_engine.cache_info().currsize:
        get_engine().dispose()
    get_sessionmaker.cache_clear()
    get_engine.cache_clear()
