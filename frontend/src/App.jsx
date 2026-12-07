import { useEffect, useRef, useState } from 'react'
import { createInvestigation, getDashboard } from './api.js'
import AlertBanner from './components/AlertBanner.jsx'
import AuditProgressView from './components/AuditProgressView.jsx'
import NewAuditView from './components/NewAuditView.jsx'
import PastAuditsView from './components/PastAuditsView.jsx'
import ReportView from './components/ReportView.jsx'
import TopNav from './components/TopNav.jsx'
import { secondaryButton } from './components/ui.jsx'
import {
  getReportIdFromUrl,
  loadHistory,
  saveAuditFromDashboard,
  saveRecoverableAudit,
  setReportIdInUrl,
} from './lib/history.js'

export default function App() {
  const [view, setView] = useState('new') // new | progress | report | history
  const [progressPhase, setProgressPhase] = useState('running') // running | loading | error
  const [auditMeta, setAuditMeta] = useState(null)
  const [dashboard, setDashboard] = useState(null)
  const [history, setHistory] = useState(() => loadHistory())
  const [error, setError] = useState(null)
  const [recoverableId, setRecoverableId] = useState(null)
  const [prefill, setPrefill] = useState(null)
  const inFlight = useRef(false)

  const busy = view === 'progress' && progressPhase !== 'error'

  async function loadReport(id, metaHint = null) {
    setError(null)
    setRecoverableId(id)
    if (metaHint) setAuditMeta(metaHint)
    setView('progress')
    setProgressPhase('loading')
    try {
      const data = await getDashboard(id)
      setDashboard(data)
      setHistory(saveAuditFromDashboard(data))
      setReportIdInUrl(data.investigation.id)
      setRecoverableId(null)
      setView('report')
    } catch (caught) {
      setError(caught)
      setProgressPhase('error')
    }
  }

  // Open deep-linked report (?report=<id>) on initial load if present.
  useEffect(() => {
    const initialId = getReportIdFromUrl()
    if (!initialId) return
    const saved = loadHistory().find((item) => item.id === initialId)
    loadReport(
      initialId,
      saved
        ? { brandName: saved.brand_name, category: saved.category, targetUrl: saved.target_url ?? '' }
        : { brandName: 'Saved', category: 'Audit', targetUrl: '' },
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function runAudit(values) {
    if (inFlight.current) return
    inFlight.current = true
    setError(null)
    setDashboard(null)
    setRecoverableId(null)
    setAuditMeta(values)
    setPrefill(values)
    setView('progress')
    setProgressPhase('running')

    try {
      let created
      try {
        created = await createInvestigation(values)
      } catch (caught) {
        const failedId = caught?.details?.investigation_id ?? null
        if (failedId) {
          setRecoverableId(failedId)
          setHistory(
            saveRecoverableAudit({
              id: failedId,
              brandName: values.brandName,
              category: values.category,
              targetUrl: values.targetUrl,
              status: 'failed',
            }),
          )
          setReportIdInUrl(failedId)
        }
        throw caught
      }

      // Immediately capture the created ID before fetching the full dashboard.
      setHistory(
        saveRecoverableAudit({
          id: created.id,
          brandName: created.brand_name ?? values.brandName,
          category: created.category ?? values.category,
          targetUrl: created.target_url ?? values.targetUrl,
          status: created.status ?? 'running',
          createdAt: created.created_at,
        }),
      )
      setReportIdInUrl(created.id)
      setRecoverableId(created.id)
      setProgressPhase('loading')

      const data = await getDashboard(created.id)
      setDashboard(data)
      setHistory(saveAuditFromDashboard(data))
      setRecoverableId(null)
      setView('report')
    } catch (caught) {
      setError(caught)
      setProgressPhase('error')
    } finally {
      inFlight.current = false
    }
  }

  function handleNavigate(nextView) {
    if (busy) return
    setError(null)
    if (nextView === 'new') {
      setReportIdInUrl(null)
    } else if (nextView === 'report' && dashboard?.investigation?.id) {
      setReportIdInUrl(dashboard.investigation.id)
    }
    setView(nextView)
  }

  function handleOpenFromHistory(id) {
    if (inFlight.current) return
    const item = history.find((entry) => entry.id === id)
    loadReport(
      id,
      item
        ? { brandName: item.brand_name, category: item.category, targetUrl: item.target_url ?? '' }
        : null,
    )
  }

  function handleRunAgain(investigation) {
    runAudit({
      brandName: investigation.brand_name,
      category: investigation.category,
      targetUrl: investigation.target_url ?? '',
    })
  }

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 antialiased">
      <TopNav
        activeView={view === 'progress' ? 'new' : view}
        hasReport={Boolean(dashboard)}
        historyCount={history.length}
        busy={busy}
        onNavigate={handleNavigate}
      />

      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
        {error && view !== 'progress' && (
          <div className="mb-6">
            <AlertBanner error={error} onDismiss={() => setError(null)}>
              {recoverableId && (
                <button
                  type="button"
                  onClick={() => loadReport(recoverableId)}
                  className={secondaryButton}
                >
                  View saved results
                </button>
              )}
            </AlertBanner>
          </div>
        )}

        {view === 'new' && (
          <NewAuditView
            onSubmit={runAudit}
            busy={busy}
            initialValues={prefill}
            historyCount={history.length}
            onOpenHistory={() => handleNavigate('history')}
          />
        )}

        {view === 'progress' && (
          <AuditProgressView
            auditMeta={auditMeta}
            phase={progressPhase}
            error={error}
            recoverableId={recoverableId}
            onOpenSaved={(id) => loadReport(id, auditMeta)}
            onOpenHistory={() => handleNavigate('history')}
            onBackToNew={() => handleNavigate('new')}
          />
        )}

        {view === 'report' && dashboard && (
          <ReportView
            key={dashboard.investigation.id}
            data={dashboard}
            onRunAgain={handleRunAgain}
          />
        )}

        {view === 'history' && (
          <PastAuditsView
            history={history}
            activeReportId={dashboard?.investigation?.id ?? null}
            busy={busy}
            onOpenReport={handleOpenFromHistory}
            onStartNewAudit={() => handleNavigate('new')}
          />
        )}
      </main>
    </div>
  )
}
