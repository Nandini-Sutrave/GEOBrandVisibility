# GEO backend: Layer 1 (Python 3.9, FastAPI, PostgreSQL)

## Run

    python3.9 -m venv .venv && . .venv/bin/activate
    pip install -r requirements.txt
    python -m playwright install chromium
    cp .env.example .env              # set GEO_DATABASE_URL and a Gemini API key
    python -m app.init_db             # explicit; the server never creates tables
    uvicorn app.main:app --port 8000  # API docs at /docs

    curl -X POST localhost:8000/api/investigations \
      -H 'Content-Type: application/json' \
      -d '{"brand_name":"Campus","category":"running shoes"}'

## Test (the target database's GEO tables are dropped and recreated)

    pip install -r requirements-dev.txt
    GEO_TEST_DATABASE_URL=postgresql+psycopg2://user:pass@localhost:5432/geo_test pytest

## API behaviour

Set `GEMINI_API_KEY` for the existing single-key setup, or `GEMINI_API_KEYS` to a
comma-separated list. The backend rotates to the next configured key after an
authentication or quota error; if Search grounding is unavailable for every key,
it can still return clearly labeled model-only previews. Only Search-grounded
    results count toward visibility scores. Gemini quotas are project-scoped, so
multiple keys from one project do not increase that project's quota.

| Response | Meaning |
|---|---|
| 201 `completed` / `partial` | Pipeline finished; `partial` carries `warnings` |
| 404 / 422 | Unknown investigation / invalid input or unsupported brand |
| 429 | All pipeline slots in this process are busy |
| 500 / 503 / 504 | Agent failure / database unavailable / time budget exceeded |

Errors share one shape: `{"error": {"code", "message", "request_id", "details"}}`.
Pipeline errors include `details.investigation_id`, so the failed run can be opened.

## Columns added beyond the spec

- `investigations`: warnings, discovery diagnostics, category attributes and reusable intent profiles
- `ai_visibility_records`: evaluator provenance and evidence confidence
- `evidence_records`: source URL, extraction method and structured gaps
- `diagnostic_actions`: priority, estimated effort and validation step

## Limits

- Without a Gemini API key, live visibility is reported as not measured. Model-only previews are excluded from visibility scores and competitor diagnosis. Simulation is opt-in with `GEO_ENABLE_SIMULATED_VISIBILITY=true` and is never treated as measured evidence.
- Product candidates must pass a category check. If AI assessment is unavailable, the conservative local gate may return fewer than eight products rather than include unverified items.
- Brand profiles cover Campus, Bata, Puma India, Decathlon India and Woodland India. Reports include robots, sitemap, grounding, static/rendered crawl and category-filter diagnostics.
- No marketplace collector exists, so `price_harmonization` cannot fire from live data.
- Official storefront access varies by region and protection. Review report diagnostics and warnings on each site.
- Bata uses its own product URL pattern instead of `/products/` (`app/services/brands.py`).
- KEEN points at the global store; non-INR prices are discarded.
- Check each site's terms. `robots.txt` is read with Python's parser, which ignores wildcard rules.
- Time budgets are cooperative: DNS lookups, HTML parsing and a single in-flight read can
  overrun slightly. Put a proxy timeout above `GEO_PIPELINE_TIMEOUT_S`.
- The default four-agent pipeline budget is 120 seconds (maximum 240), with per-request
  connect/read timeouts and bounded sitemap/product candidate counts. Set client and proxy
  timeouts above the configured pipeline budget so multi-page audits can finish cleanly.
- A client disconnect does not cancel a run. A killed process leaves it `running`
  (the dashboard reports `is_stale`). Retrying a POST creates a new investigation.
- No authentication or rate limiting per client. Add both before exposing the API.
- The concurrency cap is per worker process.
- Database statements time out after 15 seconds by default. Override with
  `GEO_DB_STATEMENT_TIMEOUT_MS` if the database needs more time; keep it below
  the request/proxy timeout.
- Python 3.9 is past end of life, and pinned packages stay at their last 3.9 releases.
  `pip-audit` (28 Nov 2026) reports 5 advisories for Starlette 0.49.3. Fixed releases are
  1.x; 1.3.1 needs Python 3.10+. They concern `request.url` reconstruction, form parsing,
  `StaticFiles` on Windows and `HTTPEndpoint`; this code uses none of those. Upgrade Python
  before production, and do not base auth checks on `request.url` until then.
