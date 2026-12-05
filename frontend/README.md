# GEO Analytics Console (React, Vite, Tailwind CSS v4)

Needs Node 22.22.2 or newer.

    npm ci
    npm run dev       # http://localhost:5173
    npm test
    npm run build     # static files in dist/

Start the backend separately on port 8000. To use another address, copy `.env.example`
to `.env`. A different dashboard origin must be added to the backend's `GEO_CORS_ORIGINS`.

## Layout

    src/App.jsx                  request flow and error recovery
    src/api.js                   fetch client and timeouts
    src/lib/insights.js          business-language recommendations, summaries and messages
    src/components/Dashboard.jsx report header, coverage notes, section order
    src/components/ShareOfVoice.jsx, IntentMatrix.jsx, ProductCatalog.jsx, Playbook.jsx
    src/components/ui.jsx        cards, badges, links

## Behaviour

- Requests happen only on user actions. There is no polling, auto-retry or load on startup.
- If a report fails to load after an audit, retrying repeats only the GET.
- Reloading the page clears the view; there is no audit history screen.
- Share-of-Voice is shown only when live search-grounded results exist; otherwise the report says visibility was not measured.
- Simulated results are preview-only and are excluded from query findings, comparisons and visibility-based recommendations.
- Previous-run visibility is compared only when both audits have live results over the same intent query set.
- Visibility levels: Strong 70% or more, Moderate 40% to 69%, Low under 40%.

## Keep in step with the backend

- `GAP_INTENTS` in `insights.js` mirrors `app/agents/diagnostics.py`.
- Price recommendations read the two prices from the backend's action description.
- Coverage notes match the wording of backend warnings; unknown ones show a general message.
- Brand suggestions and the category rule mirror the backend.
