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
    "intent_queries": {
        "criteria": "JSON NOT NULL DEFAULT '[]'",
        "constraints": "JSON NOT NULL DEFAULT '{}'",
        "eligible_products": "JSON NOT NULL DEFAULT '[]'",
        "price_band": "JSON",
    },
    "ai_visibility_records": {
        "competitors_mentioned": "JSON NOT NULL DEFAULT '[]'",
        "omission_reason": "TEXT",
        "cited_urls": "JSON NOT NULL DEFAULT '[]'",
        "confidence": "FLOAT NOT NULL DEFAULT 0",
        "run_index": "INTEGER NOT NULL DEFAULT 1",
        "evaluation_mode": "VARCHAR(24) NOT NULL DEFAULT 'search_grounded'",
        "raw_answer": "TEXT NOT NULL DEFAULT ''",
        "criteria": "JSON NOT NULL DEFAULT '[]'",
        "winners": "JSON NOT NULL DEFAULT '[]'",
        "quoted_sentences": "JSON NOT NULL DEFAULT '[]'",
    },
    "evidence_records": {
        "extracted_specs": "JSON NOT NULL DEFAULT '{}'",
        "schema_audit_labels": "JSON NOT NULL DEFAULT '{}'",
        "evidence_method": "VARCHAR(32) NOT NULL DEFAULT 'jsonld'",
        "confidence": "FLOAT NOT NULL DEFAULT 0",
        "visible_text": "TEXT NOT NULL DEFAULT ''",
        "hidden_text": "TEXT NOT NULL DEFAULT ''",
        "structured_data": "JSON NOT NULL DEFAULT '{}'",
        "criteria_results": "JSON NOT NULL DEFAULT '[]'",
        "fetch_status": "VARCHAR(24) NOT NULL DEFAULT 'clear'",
    },
    "diagnostic_actions": {
        "competitor_gap_summary": "TEXT",
        "jsonld_patch": "TEXT",
        "impact_score": "FLOAT NOT NULL DEFAULT 0",
        "effort": "VARCHAR(16) NOT NULL DEFAULT 'medium'",
        "validation_step": "TEXT NOT NULL DEFAULT 'Re-run the audit and confirm the issue is resolved.'",
        "confidence": "FLOAT NOT NULL DEFAULT 0.7",
        "root_cause": "VARCHAR(32) NOT NULL DEFAULT 'unexplained'",
        "affected_product_ids": "JSON NOT NULL DEFAULT '[]'",
        "affected_query_ids": "JSON NOT NULL DEFAULT '[]'",
        "evidence_ids": "JSON NOT NULL DEFAULT '[]'",
        "trade_off": "TEXT NOT NULL DEFAULT ''",
        "follow_up_measure": "TEXT NOT NULL DEFAULT ''",
    },
}


def main() -> None:
    engine = get_engine()
    is_sqlite = engine.dialect.name == "sqlite"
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
                    if is_sqlite:
                        ddl = col_ddl.replace("JSONB", "JSON")
                        conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col_name} {ddl}"))
                    else:
                        conn.execute(
                            text(f"ALTER TABLE {table} ADD COLUMN IF NOT EXISTS {col_name} {col_ddl}")
                        )
        if not is_sqlite and "intent_queries" in existing_tables:
            conn.execute(text("ALTER TABLE intent_queries DROP CONSTRAINT IF EXISTS intent_type"))
            conn.execute(text("ALTER TABLE intent_queries DROP CONSTRAINT IF EXISTS ck_intent_queries_intent_type"))
            conn.execute(text("ALTER TABLE intent_queries ALTER COLUMN intent_type TYPE VARCHAR(64)"))
        if "ai_visibility_records" in existing_tables:
            if not is_sqlite:
                # Legacy uniqueness prevented repeat observations for a query.
                conn.execute(text("ALTER TABLE ai_visibility_records DROP CONSTRAINT IF EXISTS uq_ai_visibility_records_query_id"))
                conn.execute(text("ALTER TABLE ai_visibility_records DROP CONSTRAINT IF EXISTS uq_ai_visibility_records_query_id_evaluator"))
                conn.execute(text("ALTER TABLE ai_visibility_records DROP CONSTRAINT IF EXISTS ai_visibility_records_query_id_evaluator_key"))
            conn.execute(text("CREATE UNIQUE INDEX IF NOT EXISTS uq_visibility_query_evaluator_run ON ai_visibility_records (query_id, evaluator, run_index)"))
    print("Tables ready: " + ", ".join(sorted(Base.metadata.tables)))


if __name__ == "__main__":
    main()
