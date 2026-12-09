import { useEffect, useState } from 'react'
import { formatDateTime, titleCase } from '../format.js'
import { classifyVisibility, describeError } from '../lib/insights.js'
import Spinner from './Spinner.jsx'
import { Badge, primaryButton, secondaryButton } from './ui.jsx'

const STAGE_DEFS = [
  {
    key: 'agent_1_queries',
    title: 'Agent 1 · Shopper Questions',
    description: 'Generating unbranded shopper questions and price tiers from your URL, category, and brand.',
  },
  {
    key: 'agent_2_visibility',
    title: 'Agent 2 · AI Visibility',
    description: 'Evaluating how AI assistants recommend brands across your shopper questions.',
  },
  {
    key: 'agent_3_evidence',
    title: 'Agent 3 · Storefront & Winner Evidence',
    description: 'Inspecting your product pages, collection pages, and competitor evidence.',
  },
  {
    key: 'agent_4_diagnosis',
    title: 'Agent 4 · Root Cause Diagnosis',
    description: 'Combining queries, visibility omissions, and page evidence into prioritized fixes.',
  },
  {
    key: 'report',
    title: 'Report Assembly',
    description: 'Preparing your clean interactive report, comparisons, and PDF export.',
  },
]

const STATUS_BADGES = {
  Completed: ['Completed', 'emerald', '✓'],
  'Partially Completed': ['Partially Completed', 'amber', '!'],
  'In Progress': ['In Progress', 'violet', '•'],
  Pending: ['Pending', 'slate', '·'],
  Skipped: ['Skipped', 'slate', '–'],
  Failed: ['Failed', 'rose', '✕'],
}

function StageBadge({ status }) {
  const [label, tone, symbol] = STATUS_BADGES[status] ?? STATUS_BADGES.Pending
  return (
    <Badge tone={tone}>
      {status === 'In Progress' ? (
        <Spinner className="size-3" />
      ) : (
        <span aria-hidden="true">{symbol}</span>
      )}
      <span>{label}</span>
    </Badge>
  )
}

function deriveCompletedStages(dashboard) {
  const inv = dashboard?.investigation ?? {}
  const diag = inv.discovery_diagnostics ?? {}
  const products = dashboard?.agent_3_evidence ?? []
  const intents = dashboard?.agent_1_intents ?? []
  const records = dashboard?.agent_2_visibility?.records ?? []
  const actions = dashboard?.agent_4_actions ?? []
  const vis = classifyVisibility(dashboard, inv.brand_name)

  const urlsFound =
    diag.sitemap?.urls_found ?? diag.rendered_crawl?.links_found ?? diag.static_crawl?.product_pages_attempted ?? null
  const pagesDiscovered = urlsFound ?? products.length
  const pagesInspected = products.length
  const missingFieldsTotal = products.reduce((sum, p) => sum + (p.structured_gaps?.length ?? 0), 0)
  const detectedFieldsTotal = products.reduce((sum, p) => {
    let count = Object.keys(p.extracted_specs ?? {}).length
    if (p.price != null) count += 1
    if (p.material) count += 1
    if (p.cushioning_spec) count += 1
    return sum + count
  }, 0)

  const queryStatus = intents.length > 0 ? 'Completed' : inv.status === 'failed' ? 'Failed' : 'Partially Completed'
  const visibilityStatus =
    vis.mode === 'grounded' || vis.mode === 'ai_recommendations'
      ? 'Completed'
      : records.length === 0 && inv.status === 'failed'
        ? 'Failed'
        : 'Skipped'
  const evidenceStatus =
    pagesInspected > 0
      ? diag.robots?.status === 'blocked'
        ? 'Partially Completed'
        : 'Completed'
      : inv.status === 'failed'
        ? 'Failed'
        : 'Partially Completed'
  const diagnosisStatus =
    actions.length > 0 ? 'Completed' : inv.status === 'failed' ? 'Failed' : 'Partially Completed'

  const reportStatus =
    inv.status === 'completed'
      ? 'Completed'
      : inv.status === 'partial'
        ? 'Partially Completed'
        : inv.status === 'failed'
          ? 'Failed'
          : 'In Progress'

  const stages = [
    {
      ...STAGE_DEFS[0],
      status: queryStatus,
      metrics: [
        `Shopper queries generated: ${intents.length}`,
        `Brand: ${inv.brand_name || 'Verified'}`,
        `Category: ${inv.category || 'General'}`,
      ],
    },
    {
      ...STAGE_DEFS[1],
      status: visibilityStatus,
      metrics: [
        `AI provider: ${records[0]?.evaluator || 'Not configured'}`,
        `Evaluated answers: ${records.length}`,
        vis.mode === 'grounded'
          ? `Mode: Live search (${vis.searchGroundedCount})`
          : vis.mode === 'ai_recommendations'
            ? `Mode: AI recommendations (${vis.modelOnlyCount})`
            : 'Visibility not measured for this run',
      ],
    },
    {
      ...STAGE_DEFS[2],
      status: evidenceStatus,
      metrics: [
        `Pages discovered: ${pagesDiscovered}`,
        `Pages inspected: ${pagesInspected}`,
        `Missing attributes checked: ${missingFieldsTotal}`,
      ],
    },
    {
      ...STAGE_DEFS[3],
      status: diagnosisStatus,
      metrics: [
        `Prioritized fixes: ${actions.length}`,
        `Facts detected on pages: ${detectedFieldsTotal}`,
        `Inputs combined: Queries + Visibility + Evidence`,
      ],
    },
    {
      ...STAGE_DEFS[4],
      status: reportStatus,
      metrics: [
        `Products audited: ${products.length}`,
        `Actions ready: ${actions.length}`,
        `Report status: ${inv.status}`,
      ],
    },
  ]

  const completedCount = stages.filter((s) =>
    ['Completed', 'Partially Completed'].includes(s.status),
  ).length
  const failedCount = stages.filter((s) => s.status === 'Failed').length
  const pct = Math.round((completedCount / stages.length) * 100)

  return {
    stages,
    pagesDiscovered,
    pagesInspected,
    completedCount,
    failedCount,
    pct,
  }
}

export default function AuditProgressView({
  auditMeta,
  phase, // running | loading | ready | error
  completedDashboard = null,
  liveStatus = null,
  error,
  recoverableId,
  onViewReport,
  onOpenSaved,
  onOpenHistory,
  onBackToNew,
}) {
  const [elapsedSec, setElapsedSec] = useState(0)

  useEffect(() => {
    if (phase === 'error' || phase === 'ready') return undefined
    setElapsedSec(0)
    const timer = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1)
    }, 1000)
    return () => window.clearInterval(timer)
  }, [phase, auditMeta?.brandName, auditMeta?.category, auditMeta?.targetUrl])

  // Honest stage-based status while the synchronous backend request runs:
  // never simulate completed tasks or arbitrary percentage increments before backend confirmation.
  const isComplete = phase === 'ready' && completedDashboard
  const derived = isComplete ? deriveCompletedStages(completedDashboard) : null

  const liveStages = Array.isArray(liveStatus?.stages) ? liveStatus.stages : null
  const liveCompletedCount = liveStages ? liveStages.filter((s) => s.status === 'completed').length : 0
  const runningStagePct = phase === 'loading' ? 85 : liveStages ? Math.min(85, Math.round((liveCompletedCount / 5) * 100)) : 12
  const displayPct = isComplete ? derived.pct : phase === 'error' ? 0 : runningStagePct

  const errCopy = error ? describeError(error) : null
  const isRecoverable = Boolean(recoverableId)

  const overallBadge = isComplete
    ? completedDashboard.investigation.status === 'completed'
      ? ['Completed', 'emerald']
      : ['Partially Completed', 'amber']
    : phase === 'error'
      ? [isRecoverable ? 'Partially Completed' : 'Failed', isRecoverable ? 'amber' : 'rose']
      : ['In Progress', 'violet']

  return (
    <div className="animate-fade-in-up mx-auto max-w-3xl space-y-6 py-4 sm:py-8">
      {/* 7.1 Page Heading & Metadata */}
      <div className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs dark:border-[#334155] dark:bg-[#151E30]">
        <div className="border-b border-[#E2E8F0] bg-[#EEF2F8]/60 px-6 py-5 sm:px-7 dark:border-[#334155] dark:bg-[#101827]/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Badge tone={overallBadge[1]}>{overallBadge[0]}</Badge>
            {!isComplete && phase !== 'error' && (
              <span className="font-mono text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Elapsed: {elapsedSec}s
              </span>
            )}
          </div>
          <h1 className="mt-2.5 text-2xl font-extrabold tracking-tight text-[#172033] sm:text-3xl dark:text-[#F8FAFC]">
            {isComplete ? 'Your GEO audit is ready' : phase === 'error' ? errCopy.title : 'Analyzing your website'}
          </h1>
          <p className="mt-1.5 text-sm leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
            {isComplete
              ? 'Your website analysis is complete. Explore the findings and recommended improvements.'
              : phase === 'error'
                ? [errCopy.message, ...errCopy.hints].join(' ')
                : 'We are inspecting your website, evaluating structured product information and assessing brand visibility across AI-generated responses.'}
          </p>

          <dl className="mt-4 grid gap-3 rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-xs sm:grid-cols-2 lg:grid-cols-4 dark:border-[#334155] dark:bg-[#151E30]">
            <div>
              <dt className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Website URL</dt>
              <dd className="mt-0.5 truncate font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {completedDashboard?.investigation?.target_url || auditMeta?.targetUrl || 'Official store'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Identified brand</dt>
              <dd className="mt-0.5 font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {completedDashboard?.investigation?.brand_name || auditMeta?.brandName || 'Detecting…'}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Category</dt>
              <dd className="mt-0.5 font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {titleCase(completedDashboard?.investigation?.category || auditMeta?.category || 'General')}
              </dd>
            </div>
            <div>
              <dt className="font-semibold text-[#64748B] dark:text-[#94A3B8]">
                {completedDashboard?.investigation?.id ? 'Audit ID' : 'Started'}
              </dt>
              <dd className="mt-0.5 truncate font-mono text-[#172033] dark:text-[#F8FAFC]">
                {completedDashboard?.investigation?.id ||
                  (auditMeta?.startedAt ? formatDateTime(auditMeta.startedAt) : 'Just now')}
              </dd>
            </div>
          </dl>
        </div>

        {/* 7.2 Overall Progress Indicator */}
        <div className="space-y-4 px-6 py-5 sm:px-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                {isComplete ? 'Audit Stage Summary' : 'Stage-based progress'}
              </p>
              <p className="mt-0.5 text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {isComplete
                  ? `${derived.completedCount} of 5 stages processed`
                  : phase === 'error'
                    ? 'Audit interrupted'
                    : phase === 'loading'
                      ? 'Current stage: Report Generation'
                      : 'Running backend audit pipeline (stage-based progress)'}
              </p>
            </div>
            <span className="text-2xl font-extrabold tabular-nums text-[#7C3AED] dark:text-[#8B5CF6]">
              {displayPct}%
            </span>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EEF2F8] dark:bg-[#1B263A]" aria-hidden="true">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                phase === 'error'
                  ? 'bg-[#EF4444]'
                  : isComplete
                    ? 'bg-[#10B981]'
                    : 'bg-gradient-to-r from-[#7C3AED] to-[#6366F1]'
              }`}
              style={{ width: `${Math.max(displayPct, 8)}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-3 dark:border-[#334155] dark:bg-[#101827]">
              <p className="text-[#64748B] dark:text-[#94A3B8]">Pages discovered</p>
              <p className="mt-1 text-base font-bold tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                {isComplete ? derived.pagesDiscovered : 'Pending'}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-3 dark:border-[#334155] dark:bg-[#101827]">
              <p className="text-[#64748B] dark:text-[#94A3B8]">Pages inspected</p>
              <p className="mt-1 text-base font-bold tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                {isComplete ? derived.pagesInspected : 'Pending'}
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-3 dark:border-[#334155] dark:bg-[#101827]">
              <p className="text-[#64748B] dark:text-[#94A3B8]">Stages completed</p>
              <p className="mt-1 text-base font-bold tabular-nums text-[#059669] dark:text-[#10B981]">
                {isComplete ? derived.completedCount : phase === 'loading' ? 4 : 0} / 5
              </p>
            </div>
            <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-3 dark:border-[#334155] dark:bg-[#101827]">
              <p className="text-[#64748B] dark:text-[#94A3B8]">Failed stages</p>
              <p className="mt-1 text-base font-bold tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                {isComplete ? derived.failedCount : phase === 'error' ? 1 : 0}
              </p>
            </div>
          </div>

          {isComplete && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 dark:border-[#10B981]/30 dark:bg-[#10B981]/10">
              <p className="text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]">
                Report is ready to inspect.
              </p>
              <button
                type="button"
                onClick={onViewReport}
                className={primaryButton}
              >
                View Audit Report
              </button>
            </div>
          )}
        </div>
      </div>

      {/* 7.3 Five-Stage Audit Workflow Visualization */}
      <section
        aria-label="Audit workflow stages"
        className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-7 dark:border-[#334155] dark:bg-[#151E30]"
      >
        <h2 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
          Audit Workflow Progress
        </h2>
        <ol className="mt-4 space-y-4" aria-live="polite">
          {(isComplete ? derived.stages : STAGE_DEFS).map((stage, index) => {
            let status = stage.status
            let metrics = stage.metrics

            if (!isComplete) {
              if (phase === 'error') {
                if (isRecoverable && index < 3) status = 'Completed'
                else if (isRecoverable && index === 3) status = 'Partially Completed'
                else if (index === 0) status = 'Failed'
                else status = 'Skipped'
              } else if (phase === 'loading') {
                status = index < 4 ? 'Completed' : 'In Progress'
              } else if (index === 0) {
                status = 'In Progress'
              } else {
                status = 'Pending'
              }
              metrics = null
            }

            return (
              <li
                key={stage.key}
                className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-4 dark:border-[#334155] dark:bg-[#101827]/70"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                      Stage {index + 1} – {stage.title}
                    </p>
                    <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {stage.description}
                    </p>
                  </div>
                  <StageBadge status={status} />
                </div>

                {metrics && (
                  <ul className="mt-3 flex flex-wrap gap-2 border-t border-[#E2E8F0] pt-3 text-xs text-[#64748B] dark:border-[#334155] dark:text-[#94A3B8]">
                    {metrics.map((line) => (
                      <li
                        key={line}
                        className="rounded-lg bg-white px-2.5 py-1 font-medium text-[#172033] ring-1 ring-[#E2E8F0] dark:bg-[#151E30] dark:text-[#F8FAFC] dark:ring-[#334155]"
                      >
                        {line}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ol>

        {phase === 'error' && (
          <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-[#E2E8F0] pt-5 dark:border-[#334155]">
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
        )}
      </section>
    </div>
  )
}
