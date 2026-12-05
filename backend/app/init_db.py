"""Explicit, one-off table creation: python -m app.init_db

create_all only creates missing tables, and lightweight column checks keep existing
local schemas aligned until Alembic is adopted.
"""
from sqlalchemy import inspect, text

from app import models  # noqa: F401  (registers the tables)
from app.database import Base, get_engine


_COLUMN_MIGRATIONS = {
    "investigations": {
        "target_url": "VARCHAR(2048)",
        "expected_attributes": "JSON NOT NULL DEFAULT '[]'",
        "discovery_diagnostics": "JSON NOT NULL DEFAULT '{}'",
        "intent_pillars": "JSON NOT NULL DEFAULT '[]'",
        "intent_profile_reused": "BOOLEAN NOT NULL DEFAULT FALSE",
    },
    "ai_visibility_records": {
        "competitors_mentioned": "JSON NOT NULL DEFAULT '[]'",
        "omission_reason": "TEXT",
        "cited_urls": "JSON NOT NULL DEFAULT '[]'",
        "confidence": "FLOAT NOT NULL DEFAULT 0",
    },
    "evidence_records": {
        "extracted_specs": "JSON NOT NULL DEFAULT '{}'",
        "schema_audit_labels": "JSON NOT NULL DEFAULT '{}'",
        "evidence_method": "VARCHAR(32) NOT NULL DEFAULT 'jsonld'",
        "confidence": "FLOAT NOT NULL DEFAULT 0",
    },
    "diagnostic_actions": {
        "competitor_gap_summary": "TEXT",
        "jsonld_patch": "TEXT",
        "impact_score": "FLOAT NOT NULL DEFAULT 0",
        "effort": "VARCHAR(16) NOT NULL DEFAULT 'medium'",
        "validation_step": "TEXT NOT NULL DEFAULT 'Re-run the audit and confirm the issue is resolved.'",
    },
}


def main() -> None:
    engine = get_engine()
    Base.metadata.create_all(engine)
    inspector = inspect(engine)
    existing_tables = set(inspector.get_table_names())
    with engine.begin() as conn:
        for table, required_cols in _COLUMN_MIGRATIONS.items():
            if table not in existing_tables:
                continue
            existing_cols = {col["name"] for col in inspector.get_columns(table)}
            for col_name, col_ddl in required_cols.items():
                if col_name not in existing_cols:
                    conn.execute(
                        text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col_name} {col_ddl}")
                    )
        if "intent_queries" in existing_tables:
            conn.execute(text("ALTER TABLE intent_queries DROP CONSTRAINT IF EXISTS intent_type"))
            conn.execute(text("ALTER TABLE intent_queries DROP CONSTRAINT IF EXISTS ck_intent_queries_intent_type"))
            conn.execute(text("ALTER TABLE intent_queries ALTER COLUMN intent_type TYPE VARCHAR(64)"))
    print("Tables ready: " + ", ".join(sorted(Base.metadata.tables)))


if __name__ == "__main__":
    main()
