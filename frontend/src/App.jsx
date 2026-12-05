import { useRef, useState } from 'react'
import { createInvestigation, getDashboard } from './api.js'
import AlertBanner from './components/AlertBanner.jsx'
import Dashboard from './components/Dashboard.jsx'
import InvestigationForm from './components/InvestigationForm.jsx'
import Spinner from './components/Spinner.jsx'
import { secondaryButton } from './components/ui.jsx'

const BUSY_TEXT = {
  running: 'Running your visibility audit. This can take up to about a minute.',
  loading: 'Loading your report…',
}

export default function App() {
  const [phase, setPhase] = useState('idle') // idle | running | loading
  const [dashboard, setDashboard] = useState(null)
  const [error, setError] = useState(null)
  // Set when an investigation exists but its dashboard is not on screen.
  const [recoverableId, setRecoverableId] = useState(null)
  const inFlight = useRef(false) // blocks double submits before React re-renders

  async function exclusively(task) {
    if (inFlight.current) return
    inFlight.current = true
    setError(null)
    try {
      await task()
    } catch (caught) {
      setError(caught)
    } finally {
      inFlight.current = false
      setPhase('idle')
    }
  }

  async function loadDashboard(id) {
    setPhase('loading')
    setRecoverableId(id) // kept if the GET fails, so retrying never re-runs the pipeline
    setDashboard(await getDashboard(id))
    setRecoverableId(null)
  }

  function runInvestigation(values) {
    return exclusively(async () => {
      setPhase('running')
      setDashboard(null)
      setRecoverableId(null)
      let created
      try {
        created = await createInvestigation(values)
      } catch (caught) {
        // A failed pipeline still has a record with the earlier agents' output.
        setRecoverableId(caught.details?.investigation_id ?? null)
        throw caught
      }
      await loadDashboard(created.id)
    })
  }

  const openInvestigation = (id) => exclusively(() => loadDashboard(id))
  const busy = phase !== 'idle'

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 antialiased">
      <header className="border-b border-slate-200/80 bg-white">
        <div className="mx-auto max-w-7xl px-4 py-5 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-10 items-center justify-center rounded-xl bg-indigo-600 text-sm font-bold text-white"
            >
              G
            </span>
            <div>
              <h1 className="text-lg font-semibold tracking-tight">GEO Analytics Console</h1>
              <p className="text-sm text-slate-500">
                Generative Engine Optimization across Indian e-commerce
              </p>
            </div>
          </div>
          <div className="mt-5">
            <InvestigationForm onSubmit={runInvestigation} busy={busy} />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6 lg:px-8">
        {error && (
          <AlertBanner error={error} onDismiss={() => setError(null)}>
            {recoverableId && (
              <button
                type="button"
                onClick={() => openInvestigation(recoverableId)}
                disabled={busy}
                className={secondaryButton}
              >
                {error.details?.investigation_id ? 'View saved results' : 'Retry loading report'}
              </button>
            )}
          </AlertBanner>
        )}

        <div aria-live="polite">
          {busy && (
            <div className="flex items-center justify-center gap-3 rounded-2xl border border-slate-200/80 bg-white px-6 py-20 text-sm text-slate-600 shadow-sm">
              <Spinner className="size-5 text-indigo-600" />
              {BUSY_TEXT[phase]}
            </div>
          )}
        </div>

        {!busy && dashboard && (
          <Dashboard
            key={dashboard.investigation.id}
            data={dashboard}
            onRefresh={() => openInvestigation(dashboard.investigation.id)}
          />
        )}

        {!busy && !dashboard && !error && (
          <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-20 text-center">
            <p className="font-semibold text-slate-800">Start your first visibility audit</p>
            <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">
              Choose a brand, product category and optional storefront URL to see AI search
              visibility, product schema gaps and recommended next steps.
            </p>
          </div>
        )}
      </main>
    </div>
  )
}
