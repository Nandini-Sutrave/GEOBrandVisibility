# SearchShift – Agent 2: Visibility & Retrieval Agent

SearchShift is an explainable multi-agent framework designed to analyze and optimize brand visibility in AI-powered search engines.

SearchShift consists of four modular agents:
1. **Agent 1 – Query & Intent Agent**: Generates benchmark queries with user intent, category, use case, budget, and location.
2. **Agent 2 – Visibility & Retrieval Agent (THIS MODULE)**: Collects AI responses from Google Gemini, performs brand mention extraction, recommendation classification, first-mention position tracking, explicit recommendation ranking, and citation grounding extraction, and computes brand visibility metrics.
3. **Agent 3 – Evidence & Freshness Agent**: Receives raw responses and extracted information from Agent 2 to independently verify external sources, crawl evidence, and assess freshness.
4. **Agent 4 – Diagnosis & Recommendation Agent**: Combines outputs from Agent 1, Agent 2, and Agent 3 to diagnose brand visibility gaps and generate strategic recommendations.

---

## Multi-Agent Integration Architecture & Data Flow

```
Agent 1 (Query & Intent)
       │
       ▼
Agent 2 (Visibility & Retrieval) ──► Agent 3 (Evidence & Freshness)
       │                                     │
       └─────────────────┬───────────────────┘
                         │
                         ▼
        Agent 4 (Diagnosis & Recommendation)
```

1. **Agent 1 → Agent 2**: Agent 2 accepts benchmark query arrays or envelopes from Agent 1, strictly preserving `query_id`, text, and all intent attributes.
2. **Agent 2 → Agent 3**: Agent 2 provides standardized response records containing raw AI output, extracted brand mentions, recommendations, and source citations (`GET /api/integrations/agent3/{analysis_id}`).
3. **Agents 1 + 2 + 3 → Agent 4**: Agent 2 provides its standardized visibility metrics, competitor benchmarks, and query-level analysis (`GET /api/integrations/agent4/{analysis_id}`). Agent 4 combines all three inputs.

---

## Technology Stack

### Backend
- **Python**: 3.11+
- **FastAPI**: Modern, high-performance web framework
- **Pydantic v2**: Strict schema validation with backward-compatible extra fields
- **SQLAlchemy 2.x**: ORM supporting SQLite and PostgreSQL
- **Google GenAI SDK (`google-genai`)**: Official Gemini API client with Google Search Grounding
- **Uvicorn**: ASGI web server
- **Pytest**: Automated testing suite

### Frontend
- **React 18** + **Vite 6**
- **Tailwind CSS**: Glassmorphic dark UI design system
- **Recharts**: Interactive comparison visualizations
- **Lucide React**: Modern icons
- **Axios**: API communication layer

---

## Directory Structure

```
SearchShift/
├── VisibilityAgent/
│   ├── backend/
│   │   ├── main.py                  # FastAPI application entry point
│   │   ├── config.py                # Environment configuration & settings
│   │   ├── database.py              # SQLAlchemy database engine and session
│   │   ├── models.py                # SQLAlchemy 2.x database models
│   │   ├── schemas.py               # Pydantic v2 request/response schemas
│   │   ├── dependencies.py          # FastAPI dependency injection
│   │   ├── api/
│   │   │   └── routes/
│   │   │       ├── import_routes.py        # POST /api/import-queries
│   │   │       ├── analysis_routes.py      # POST /api/run-analysis, GET status
│   │   │       ├── visibility_routes.py    # GET /api/visibility/{id}
│   │   │       ├── response_routes.py      # GET /api/responses/{id}
│   │   │       ├── citation_routes.py      # GET /api/citations/{id}
│   │   │       └── integration_routes.py   # Agent 3 & Agent 4 contracts
│   │   ├── services/
│   │   │   ├── query_service.py             # Agent 1 query ingestion & validation
│   │   │   ├── response_collector.py        # Gemini retrieval & pipeline coordinator
│   │   │   ├── brand_extractor.py           # Hybrid brand matching & normalization
│   │   │   ├── recommendation_classifier.py # Explainable recommendation classifier
│   │   │   ├── position_extractor.py        # First-mention & explicit rank extractor
│   │   │   ├── citation_extractor.py        # Grounding metadata citation extractor
│   │   │   ├── visibility_service.py        # Fixed visibility mathematical formulas
│   │   │   └── integration_service.py       # Standardized payloads for Agent 3 & 4
│   │   ├── providers/
│   │   │   ├── base.py                      # Abstract AIProvider interface
│   │   │   └── gemini_provider.py           # Google GenAI SDK integration
│   │   ├── tests/
│   │   │   ├── conftest.py
│   │   │   ├── test_import.py
│   │   │   ├── test_response_collection.py
│   │   │   ├── test_brand_extraction.py
│   │   │   ├── test_recommendations.py
│   │   │   ├── test_positions.py
│   │   │   ├── test_citations.py
│   │   │   ├── test_visibility.py
│   │   │   ├── test_agent3_integration.py
│   │   │   ├── test_agent4_integration.py
│   │   │   └── test_api.py
│   │   ├── requirements.txt
│   │   └── .env.example
│   ├── frontend/
│   │   ├── src/
│   │   │   ├── components/
│   │   │   │   ├── BrandConfiguration.jsx
│   │   │   │   ├── QueryImportSection.jsx
│   │   │   │   ├── VisibilityDashboard.jsx
│   │   │   │   ├── CompetitorComparison.jsx
│   │   │   │   ├── ResponseViewer.jsx
│   │   │   │   ├── MetricCard.jsx
│   │   │   │   └── IntegrationExportModal.jsx
│   │   │   ├── services/
│   │   │   │   └── api.js
│   │   │   ├── App.jsx
│   │   │   ├── main.jsx
│   │   │   └── index.css
│   │   ├── package.json
│   │   ├── vite.config.js
│   │   ├── tailwind.config.js
│   │   └── index.html
│   └── README.md
├── run_backend.py
└── README.md
```

---

## Mathematical Metric Definitions

All metrics are computed strictly backend-side over $N$, where:
$$N = \text{Count of successfully generated AND successfully extracted AI responses}$$

Failed queries are excluded from $N$ and never treated as zero-mention results.

1. **Brand Mention Rate**:
   $$\text{Mention Rate} = \left(\frac{\text{Responses mentioning Target Brand } T}{N}\right) \times 100$$

2. **Recommendation Rate**:
   $$\text{Recommendation Rate} = \left(\frac{\text{Responses explicitly recommending Target Brand } T}{N}\right) \times 100$$
   *(Positive or descriptive mentions do NOT qualify as explicit recommendations)*

3. **Average Mention Position**:
   $$\text{Average Mention Position} = \frac{\sum \text{First-mention positions of } T}{\text{Responses mentioning } T}$$
   *(If $T$ is not mentioned in any response, returns `null`)*

4. **Share of Voice (SOV)**:
   $$\text{Share of Voice} = \left(\frac{\text{Presence count of } T}{\text{Total presence count of } T + \sum \text{Competitors}}\right) \times 100$$
   *(Returns `null` if denominator is 0)*

5. **Citation Rate**:
   $$\text{Citation Rate} = \left(\frac{\text{Responses with } \ge 1 \text{ target-brand citation}}{N}\right) \times 100$$
   *(Returns `0.0` if $N > 0$ and no target citations)*

---

## Step-by-Step Setup & Running Instructions

### 1. Prerequisites
- Python 3.11+
- Node.js 18+ and npm

### 2. Backend Setup (PowerShell)
```powershell
# Navigate to backend directory
cd "C:\Users\KAJAL KUMARI\Desktop\FYP_PROJECT\VisibilityAgent\backend"

# Install Python dependencies
pip install -r requirements.txt

# Configure environment variables
# Copy .env.example to .env and set your GEMINI_API_KEY if available
cp .env.example .env

# Run FastAPI backend server (or run python ../../run_backend.py from root)
uvicorn main:app --host 127.0.0.1 --port 8000 --reload
```
The backend API docs will be available at: `http://127.0.0.1:8000/docs`

### 3. Frontend Setup (PowerShell)
```powershell
# Open a new PowerShell terminal
cd "C:\Users\KAJAL KUMARI\Desktop\FYP_PROJECT\VisibilityAgent\frontend"

# Install dependencies
npm install

# Start Vite development server
npm run dev
```
Open `http://localhost:5173` in your browser.

---

## Automated Test Execution

Run the complete backend test suite covering all modules, fixed metric formulas, and integration contracts:
```powershell
cd "C:\Users\KAJAL KUMARI\Desktop\FYP_PROJECT"
python -m pytest VisibilityAgent/backend/tests -v
```

---

## Integration Contracts

### Agent 1 Input Contract
Agent 2 accepts benchmark query arrays:
```json
[
  {
    "query_id": "Q001",
    "text": "Best running shoes under 5000 in Mumbai",
    "category": "footwear",
    "intent": "commercial",
    "use_case": "running",
    "target_audience": "young adults",
    "budget_or_tier": "under 5000",
    "location": "Mumbai"
  }
]
```

### Agent 2 → Agent 3 Output Contract (`GET /api/integrations/agent3/{analysis_id}`)
```json
[
  {
    "query_id": "Q001",
    "response_id": "R-A001-Q001",
    "target_brand": "Bata",
    "raw_response": "Original AI-generated response text...",
    "mentioned_brands": ["Nike", "Bata", "Puma"],
    "recommended_brands": ["Bata"],
    "citations": [
      {
        "url": "https://bata.in/sports",
        "title": "Bata Sports Collection",
        "domain": "bata.in",
        "source_provider": "Gemini",
        "references_target_brand": true
      }
    ],
    "provider": "gemini-2.5-flash",
    "timestamp": "2026-11-18T10:00:00Z",
    "brand_analysis": [
      {
        "brand_name": "Bata",
        "mentioned": true,
        "recommended": true,
        "sentiment": "positive",
        "mention_position": 1,
        "explicit_rank": null,
        "evidence_excerpt": "We recommend Bata for everyday running comfort under 5000.",
        "context": "Bata is explicitly recommended as a suggested option with positive sentiment."
      }
    ]
  }
]
```

### Agent 2 → Agent 4 Output Contract (`GET /api/integrations/agent4/{analysis_id}`)
```json
{
  "analysis_id": "A-5b9bcb92",
  "agent": "Agent 2",
  "status": "completed",
  "target_brand": "Bata",
  "competitors": ["Nike", "Puma", "Adidas"],
  "summary": {
    "total_queries": 4,
    "successful_generations": 4,
    "failed_generations": 0,
    "successful_extractions": 4,
    "failed_extractions": 0,
    "successfully_analyzed_responses": 4
  },
  "visibility_metrics": {
    "mention_rate": 75.0,
    "recommendation_rate": 50.0,
    "average_mention_position": 1.67,
    "share_of_voice": 30.0,
    "citation_rate": 25.0
  },
  "competitor_comparison": [
    {
      "brand_name": "Bata",
      "is_target_brand": true,
      "mention_rate": 75.0,
      "recommendation_rate": 50.0,
      "average_mention_position": 1.67,
      "share_of_voice": 30.0,
      "citation_rate": 25.0
    }
  ],
  "query_level_analysis": [
    {
      "query_id": "Q001",
      "response_id": "R-A-5b9bcb92-Q001",
      "mentioned": true,
      "recommended": true,
      "mention_position": 1,
      "explicit_rank": null,
      "sentiment": "positive",
      "evidence_excerpt": "We recommend Bata for everyday running comfort under 5000.",
      "mentioned_brands": ["Bata", "Nike"],
      "recommended_brands": ["Bata"],
      "citations": []
    }
  ],
  "generated_at": "2026-11-18T10:00:00Z"
}
```
