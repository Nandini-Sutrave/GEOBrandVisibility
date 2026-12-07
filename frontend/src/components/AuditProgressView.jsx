import { useEffect, useState } from 'react'
import { titleCase } from '../format.js'
import { describeError } from '../lib/insights.js'
import Spinner from './Spinner.jsx'
import { Badge, primaryButton, secondaryButton } from './ui.jsx'

const STEPS = [
  {
    title: 'Preparing shopper questions',
    runningNote: 'Building everyday shopper questions for this product category.',
    waitingNote: 'Waiting to start.',
  },
  {
    title: 'Finding product pages',
    runningNote: 'Locating official product pages from the store and public listings.',
    waitingNote: 'Queued after shopper questions.',
  },
  {
    title: 'Checking product information',
    runningNote: 'Comparing visible page details against structured product information.',
    waitingNote: 'Queued after product pages are found.',
  },
  {
    title: 'Preparing recommendations',
    runningNote: 'Checking what Gemini can answer and organizing your top fixes.',
    waitingNote: 'Finalizing report summary.',
  },
]

function StepIcon({ state }) {
  if (state === 'done') {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-xs font-bold text-emerald-700">
        ✓
      </span>
    )
  }
  if (state === 'active') {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-indigo-50 text-indigo-600 ring-1 ring-indigo-200">
        <Spinner className="size-4" />
      </span>
    )
  }
  if (state === 'partial' || state === 'unavailable') {
    return (
      <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-100 text-xs font-bold text-amber-800">
        !
      </span>
    )
  }
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-xs font-semibold text-slate-400">
      ·
    </span>
  )
}

export default function AuditProgressView({
  auditMeta,
  phase, // running | loading | error
  error,
  recoverableId,
  onOpenSaved,
  onOpenHistory,
  onBackToNew,
}) {
  const [elapsedSec, setElapsedSec] = useState(0)

  useEffect(() => {
    if (phase === 'error') return undefined
    setElapsedSec(0)
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [phase, auditMeta?.brandName, auditMeta?.category])

  // Honest stage pacing while the single synchronous POST /api/investigations runs.
  const activeIndex = phase === 'loading'
    ? 3
    : elapsedSec < 4
      ? 0
      : elapsedSec < 12
        ? 1
        : elapsedSec < 24
          ? 2
          : 3

  const errCopy = error ? describeError(error) : null
  const isRecoverable = Boolean(recoverableId)
  const isTimeout = error?.code === 'client_timeout'

  return (
    <div className="animate-fade-in-up mx-auto max-w-2xl py-6 sm:py-10">
      <div className="overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm">
        <div className="border-b border-slate-100 bg-slate-50/70 px-6 py-5 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold tracking-widest text-indigo-600 uppercase">
              {auditMeta?.brandName || 'Store'} · {titleCase(auditMeta?.category || 'Audit')}
            </p>
            {phase === 'error' ? (
              <Badge tone={isRecoverable ? 'amber' : 'rose'}>
                {isRecoverable ? 'Partial results saved' : 'Audit paused'}
              </Badge>
            ) : (
              <Badge tone="indigo">
                {phase === 'loading' ? 'Opening report' : `Running · ${elapsedSec}s`}
              </Badge>
            )}
          </div>
          <h2 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900">
            {phase === 'error'
              ? errCopy.title
              : phase === 'loading'
                ? 'Loading your finished report'
                : 'Reviewing your store and AI answers'}
          </h2>
          <p className="mt-1.5 text-sm text-slate-600">
            {phase === 'error'
              ? [errCopy.message, ...errCopy.hints].join(' ')
              : elapsedSec >= 25 && phase === 'running'
                ? 'Checking product pages and Gemini responses can take up to 45 seconds. Hang tight—your report is nearly ready.'
                : 'Each step runs in order. If a page or live search check is unavailable, we will explain it plainly in your report.'}
          </p>
        </div>

        <ol className="divide-y divide-slate-100 px-6 py-2 sm:px-8" aria-live="polite">
          {STEPS.map((step, index) => {
            let state = 'pending'
            let caption = step.waitingNote

            if (phase === 'error') {
              if (isRecoverable && index < 3) {
                state = 'done'
                caption = 'Completed before the audit paused.'
              } else if (isRecoverable && index === 3) {
                state = 'partial'
                caption = 'Paused here — saved findings from earlier steps are ready to view.'
              } else if (isTimeout && index === 3) {
                state = 'partial'
                caption = 'Timed out waiting for the final response; the server may still finish saving it.'
              } else if (index === activeIndex) {
                state = 'unavailable'
                caption = 'Could not finish this step.'
              } else if (index < activeIndex) {
                state = 'done'
                caption = 'Completed.'
              } else {
                state = 'unavailable'
                caption = 'Not reached.'
              }
            } else if (phase === 'loading') {
              state = 'done'
              caption = index === 3 ? 'Finalizing your report view…' : 'Completed.'
            } else if (index < activeIndex) {
              state = 'done'
              caption = 'Completed.'
            } else if (index === activeIndex) {
              state = 'active'
              caption = step.runningNote
            }

            return (
              <li key={step.title} className="flex items-start gap-4 py-4">
                <StepIcon state={state} />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p
                      className={`text-sm font-semibold ${
                        state === 'pending' ? 'text-slate-400' : 'text-slate-900'
                      }`}
                    >
                      {index + 1}. {step.title}
                    </p>
                    {state === 'partial' && <Badge tone="amber">Partial</Badge>}
                    {state === 'unavailable' && <Badge tone="slate">Unavailable</Badge>}
                  </div>
                  <p className="mt-0.5 text-xs leading-5 text-slate-500">{caption}</p>
                </div>
              </li>
            )
          })}
        </ol>

        {phase === 'error' && (
          <div className="border-t border-slate-100 bg-slate-50/70 px-6 py-5 sm:px-8">
            {errCopy.reference && (
              <p className="mb-3 text-xs text-slate-500">
                Reference ID: <span className="font-mono">{errCopy.reference}</span>
              </p>
            )}
            <div className="flex flex-wrap items-center gap-3">
              {recoverableId && (
                <button
                  type="button"
                  onClick={() => onOpenSaved(recoverableId)}
                  className={primaryButton}
                >
                  {error?.details?.investigation_id ? 'View saved results' : 'Retry loading report'}
                </button>
              )}
              <button type="button" onClick={onBackToNew} className={secondaryButton}>
                Start another audit
              </button>
              {onOpenHistory && (
                <button type="button" onClick={onOpenHistory} className={secondaryButton}>
                  Open audit history
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
