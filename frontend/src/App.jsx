import { useEffect, useRef, useState } from 'react'
import { createInvestigation, getDashboard, getInvestigationStatus } from './api.js'
import AlertBanner from './components/AlertBanner.jsx'
import AuditProgressView from './components/AuditProgressView.jsx'
import DashboardView from './components/DashboardView.jsx'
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
import { applyTheme, getInitialTheme } from './lib/theme.js'

export default function App() {
  const [theme, setTheme] = useState(() => getInitialTheme())
  const [view, setView] = useState('dashboard') // dashboard | new | progress | report | history
  const [progressPhase, setProgressPhase] = useState('running') // running | loading | ready | error
  const [auditMeta, setAuditMeta] = useState(null)
  const [completedDashboard, setCompletedDashboard] = useState(null)
  const [liveStatus, setLiveStatus] = useState(null)
  const [dashboard, setDashboard] = useState(null)
  const [history, setHistory] = useState(() => loadHistory())
  const [error, setError] = useState(null)
  const [recoverableId, setRecoverableId] = useState(null)
  const [prefill, setPrefill] = useState(null)
  const inFlight = useRef(false)

  useEffect(() => {
    applyTheme(theme)
  }, [theme])

  function toggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }

  const busy = view === 'progress' && (progressPhase === 'running' || progressPhase === 'loading')

  async function loadReport(id, metaHint = null) {
    setError(null)
    setRecoverableId(id)
    setCompletedDashboard(null)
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
    setCompletedDashboard(null)
    setLiveStatus(null)
    setRecoverableId(null)
    setAuditMeta({ ...values, startedAt: new Date().toISOString() })
    setPrefill(values)
    setView('progress')
    setProgressPhase('running')

    try {
      let created
      try {
        created = await createInvestigation({ ...values, asyncMode: true })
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

      if (created?.status === 'running' || created?.status === 'pending') {
        const pollStart = Date.now()
        while (Date.now() - pollStart < 300_000) {
          await new Promise((resolve) => setTimeout(resolve, 1500))
          const snap = await getInvestigationStatus(created.id)
          setLiveStatus(snap)
          if (snap?.status && snap.status !== 'running' && snap.status !== 'pending') {
            break
          }
        }
      }

      setProgressPhase('loading')
      const data = await getDashboard(created.id)
      setDashboard(data)
      setCompletedDashboard(data)
      setHistory(saveAuditFromDashboard(data))
      setRecoverableId(null)
      setProgressPhase('ready')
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
    if (nextView === 'dashboard' || nextView === 'new') {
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
    <div className="app-backdrop min-h-screen text-[#172033] transition-colors duration-200 antialiased dark:text-[#F8FAFC]">
      <TopNav
        activeView={view === 'progress' ? 'new' : view}
        hasReport={Boolean(dashboard)}
        historyCount={history.length}
        busy={busy}
        theme={theme}
        onToggleTheme={toggleTheme}
        onNavigate={handleNavigate}
      />

      <main className="mx-auto max-w-6xl px-4 py-7 sm:px-6 lg:py-9">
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

        {view === 'dashboard' && (
          <DashboardView
            history={history}
            busy={busy}
            onStartNewAudit={() => handleNavigate('new')}
            onOpenReport={handleOpenFromHistory}
            onOpenHistory={() => handleNavigate('history')}
          />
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
            completedDashboard={completedDashboard}
            liveStatus={liveStatus}
            error={error}
            recoverableId={recoverableId}
            onViewReport={() => setView('report')}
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
            onRunAgainFromHistory={handleRunAgain}
            onStartNewAudit={() => handleNavigate('new')}
          />
        )}
      </main>
    </div>
  )
}
