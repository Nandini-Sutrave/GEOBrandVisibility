import { useState } from 'react'
import { formatDateTime, titleCase } from '../format.js'
import { checkComparability } from '../lib/insights.js'
import { Badge, Card, EmptyState, primaryButton, secondaryButton } from './ui.jsx'

const STATUS_CHIP = {
  completed: ['Audit complete', 'emerald'],
  partial: ['Partially complete', 'amber'],
  failed: ['Incomplete audit', 'rose'],
  running: ['In progress', 'indigo'],
  pending: ['Queued', 'slate'],
}

function formatVisibilityCell(item) {
  if (item.visibility_mode === 'grounded' && item.mention_rate !== null && item.mention_rate !== undefined) {
    return `${Math.round(item.mention_rate * 100)}% Share-of-Voice`
  }
  if (item.visibility_mode === 'model_preview') {
    return 'Gemini preview · no live Search'
  }
  return 'Not measured'
}

export default function PastAuditsView({
  history,
  activeReportId,
  busy,
  onOpenReport,
  onStartNewAudit,
}) {
  const [compareIds, setCompareIds] = useState([])

  function toggleCompare(id) {
    setCompareIds((current) => {
      if (current.includes(id)) return current.filter((item) => item !== id)
      if (current.length >= 2) return [current[1], id]
      return [...current, id]
    })
  }

  const runA = history.find((item) => item.id === compareIds[0]) ?? null
  const runB = history.find((item) => item.id === compareIds[1]) ?? null
  const comparison = compareIds.length === 2 ? checkComparability(runA, runB) : null

  // Chronological order for comparison: older -> newer
  const [older, newer] =
    runA && runB
      ? new Date(runA.created_at) <= new Date(runB.created_at)
        ? [runA, runB]
        : [runB, runA]
      : [null, null]

  return (
    <div className="animate-fade-in-up space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-extrabold tracking-widest text-indigo-600 uppercase">
            Audit history
          </p>
          <h1 className="mt-1 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
            Past audits
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Reopen any previous report or compare two runs when their brand and category match.
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            onStartNewAudit()
            window.scrollTo?.({ top: 0, behavior: 'smooth' })
          }}
          className={primaryButton}
        >
          New audit
        </button>
      </div>

      {comparison && (
        <section
          aria-label="Run comparison"
          className={`rounded-2xl border p-5 ${
            comparison.comparable
              ? 'border-indigo-200 bg-indigo-50/70'
              : 'border-amber-200 bg-amber-50/80'
          }`}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-xs font-bold tracking-wider text-slate-500 uppercase">
                Run comparison
              </p>
              {comparison.comparable && older && newer ? (
                <>
                  <h2 className="mt-1 text-base font-bold text-slate-900">
                    {older.brand_name} · {titleCase(older.category)}
                  </h2>
                  <p className="mt-0.5 text-xs text-slate-600">
                    {formatDateTime(older.created_at)} → {formatDateTime(newer.created_at)}
                  </p>
                </>
              ) : (
                <p className="mt-1 text-sm font-semibold text-amber-950">{comparison.reason}</p>
              )}
            </div>
            <button
              type="button"
              onClick={() => setCompareIds([])}
              className={secondaryButton}
            >
              Clear selection
            </button>
          </div>

          {comparison.comparable && older && newer && (
            <div className="mt-4 grid gap-3 sm:grid-cols-3">
              <div className="rounded-xl bg-white/90 p-3.5 ring-1 ring-slate-200/70">
                <p className="text-xs font-semibold text-slate-500">Product pages checked</p>
                <p className="mt-1 text-xl font-extrabold tabular-nums text-slate-900">
                  {older.products_audited} → {newer.products_audited}
                </p>
              </div>
              <div className="rounded-xl bg-white/90 p-3.5 ring-1 ring-slate-200/70">
                <p className="text-xs font-semibold text-slate-500">Pages needing attention</p>
                <p className="mt-1 text-xl font-extrabold tabular-nums text-slate-900">
                  {older.pages_with_gaps} → {newer.pages_with_gaps}
                </p>
              </div>
              <div className="rounded-xl bg-white/90 p-3.5 ring-1 ring-slate-200/70">
                <p className="text-xs font-semibold text-slate-500">AI visibility</p>
                <p className="mt-1 text-sm font-bold text-slate-900">
                  {formatVisibilityCell(older)} → {formatVisibilityCell(newer)}
                </p>
              </div>
            </div>
          )}
        </section>
      )}

      <Card
        title="Saved reports on this browser"
        description={
          history.length > 1
            ? 'Select any two runs with “Compare” to check progress across comparable audits.'
            : undefined
        }
      >
        {history.length === 0 ? (
          <EmptyState
            title="No past audits yet"
            action={
              <button
                type="button"
                onClick={() => {
                  onStartNewAudit()
                  window.scrollTo?.({ top: 0, behavior: 'smooth' })
                }}
                className={primaryButton}
              >
                Start your first audit
              </button>
            }
          >
            No past audits saved on this browser yet. Run your first audit on Campus or boAt above, or load our quick-fill presets!
          </EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100">
            {history.map((item) => {
              const [statusLabel, statusTone] = STATUS_CHIP[item.status] ?? ['Unknown', 'slate']
              const isSelectedForCompare = compareIds.includes(item.id)
              const isCurrent = item.id === activeReportId

              return (
                <li
                  key={item.id}
                  className={`flex flex-wrap items-center justify-between gap-4 px-6 py-4 transition-colors ${
                    isCurrent ? 'bg-indigo-50/40' : 'hover:bg-slate-50/70'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-slate-900">
                        {item.brand_name}
                      </span>
                      <span className="text-sm font-medium text-slate-500">
                        · {titleCase(item.category)}
                      </span>
                      <Badge tone={statusTone}>{statusLabel}</Badge>
                      {isCurrent && <Badge tone="indigo">Open now</Badge>}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      {formatDateTime(item.created_at)} · {item.products_audited} product{' '}
                      {item.products_audited === 1 ? 'page' : 'pages'} checked ·{' '}
                      {formatVisibilityCell(item)}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {history.length > 1 && (
                      <button
                        type="button"
                        aria-pressed={isSelectedForCompare}
                        onClick={() => toggleCompare(item.id)}
                        className={
                          isSelectedForCompare
                            ? 'inline-flex items-center rounded-xl border border-indigo-600 bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white'
                            : `${secondaryButton} px-3 py-1.5 text-xs`
                        }
                      >
                        {isSelectedForCompare ? 'Selected' : 'Compare'}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onOpenReport(item.id)}
                      className={`${secondaryButton} px-3.5 py-1.5 text-xs font-semibold`}
                    >
                      Open report
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </Card>
    </div>
  )
}
