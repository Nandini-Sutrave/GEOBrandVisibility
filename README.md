# SearchShift – An Explainable Multi-Agent Framework for Brand Visibility Optimization in AI-Powered Search

SearchShift consists of four independent agents:
- **Agent 1 – Query & Intent Agent**
- **Agent 2 – Visibility & Retrieval Agent (COMPLETED & READY)**
- **Agent 3 – Evidence & Freshness Agent**
- **Agent 4 – Diagnosis & Recommendation Agent**

## Agent 2: Visibility & Retrieval Agent

Agent 2 has been implemented independently in `VisibilityAgent/` following strict integration contracts:
- Receives benchmark queries from Agent 1.
- Retrieves AI search responses from Google Gemini.
- Performs brand extraction, recommendation classification, first-mention position tracking, explicit ranking extraction, and citation extraction.
- Calculates deterministic brand visibility metrics (Mention Rate, Recommendation Rate, Average Mention Position, Share of Voice, Citation Rate).
- Provides standardized REST APIs and JSON contracts for Agent 3 (`GET /api/integrations/agent3/{analysis_id}`) and Agent 4 (`GET /api/integrations/agent4/{analysis_id}`).

### Quick Launch Instructions (PowerShell)

#### 1. Backend Server
```powershell
python run_backend.py
```
Backend API will be running on `http://127.0.0.1:8000` (Swagger docs at `/docs`).

#### 2. Frontend Dashboard
```powershell
cd VisibilityAgent/frontend
npm run dev
```
Dashboard will be available at `http://localhost:5173`.

#### 3. Run Backend Pytest Suite
```powershell
python -m pytest VisibilityAgent/backend/tests -v
```

See [VisibilityAgent/README.md](file:///c:/Users/KAJAL%20KUMARI/Desktop/FYP_PROJECT/VisibilityAgent/README.md) for full architecture and technical documentation.
