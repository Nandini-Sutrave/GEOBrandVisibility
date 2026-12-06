import { useState } from 'react'
import { formatDateTime, safeHttpUrl, titleCase } from '../format.js'
import { buildQueryRows, buildRecommendations, competitorDisplacement, describeWarnings, intentPerformance } from '../lib/insights.js'
import IntentMatrix from './IntentMatrix.jsx'
import Playbook from './Playbook.jsx'
import ProductCatalog from './ProductCatalog.jsx'
import ShareOfVoice from './ShareOfVoice.jsx'
import { Badge, focusRing, secondaryButton } from './ui.jsx'

const REPORT_STATUS = {
  completed: ['Audit complete', 'emerald'],
  partial: ['Partial coverage', 'amber'],
  failed: ['Audit incomplete', 'rose'],
  running: ['In progress', 'indigo'],
  pending: ['Queued', 'slate'],
}

function Notices({ investigation, isStale }) {
  const { status } = investigation
  const notes = describeWarnings(investigation.warnings)
  let headline = null
  if (status === 'failed') {
    headline = 'This audit stopped before finishing. Some sections may be incomplete.'
  } else if (isStale) {
    headline = 'This audit did not finish and is unlikely to. Please run a new one.'
  } else if (status === 'running' || status === 'pending') {
    headline = 'This audit is still in progress. Refresh the report to check again.'
  }
  return (
    <>
      {headline && (
        <p className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-3 text-sm font-medium text-rose-900">
          {headline}
        </p>
      )}
      {notes.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-5 py-3 text-sm text-amber-900">
          <p className="font-semibold">Coverage notes</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {notes.map(({ message, count }) => (
              <li key={message}>
                {message}
                {count > 1 && ` (${count} instances)`}
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

export default function Dashboard({ data, onRefresh }) {
  const {
    investigation,
    is_stale: isStale,
    agent_1_intents: intents,
    agent_2_visibility: visibility,
    agent_3_evidence: products,
    agent_4_actions: actions,
    coverage,
    previous_run: previousRun,
  } = data
  // The nonce lets a repeat click scroll to the same product again.
  const [selection, setSelection] = useState({ id: null, nonce: 0 })
  const viewProduct = (id) => setSelection(({ nonce }) => ({ id, nonce: nonce + 1 }))

  const measuredRecords = visibility.records.filter((record) => record.evaluator !== 'simulated')
  const rows = buildQueryRows(intents, measuredRecords)
  const [statusLabel, statusTone] = REPORT_STATUS[investigation.status] ?? ['Unknown', 'slate']
  const auditedUrl = safeHttpUrl(investigation.target_url)

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-2xl border border-slate-200/80 bg-white px-6 py-5 shadow-sm">
        <div>
          <p className="text-sm font-medium text-slate-500">Visibility report</p>
          <div className="mt-1 flex flex-wrap items-center gap-2.5">
            <h2 className="text-2xl font-semibold tracking-tight">{investigation.brand_name}</h2>
            <Badge tone="indigo">{titleCase(investigation.category)}</Badge>
            <Badge tone={statusTone}>{statusLabel}</Badge>
            {auditedUrl && (
              <a
                href={auditedUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Audited storefront URL"
                className={`inline-flex items-center gap-1 rounded-full bg-slate-100 px-3 py-0.5 text-xs font-medium text-indigo-700 ring-1 ring-inset ring-slate-500/15 hover:bg-indigo-50 hover:underline ${focusRing}`}
              >
                <span className="text-slate-500">Storefront:</span>
                <span className="max-w-xs truncate">{auditedUrl}</span>
                <span aria-hidden="true">↗</span>
              </a>
            )}
          </div>
          <p className="mt-1.5 text-sm text-slate-500">
            Generated {formatDateTime(investigation.created_at)}
            {investigation.intent_profile_reused && ' · same intent query set reused for comparison'}
          </p>
        </div>
        <button type="button" onClick={onRefresh} className={secondaryButton}>
          Refresh report
        </button>
      </div>

      <Notices investigation={investigation} isStale={isStale} />

      <section aria-label="Audit coverage" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {[
          ['Intent set', `${coverage.intent_queries}`, investigation.intent_profile_reused ? 'stable query set reused from prior audit' : 'consumer queries generated'],
          [
            'Live visibility',
            `${visibility.summary.live_queries} / ${coverage.intent_queries}`,
            visibility.summary.simulated
              ? 'preview data; not used as a finding'
              : visibility.summary.live_queries === 0
                ? 'no successful live query evaluations'
              : visibility.summary.model_only_queries > 0
                ? `${visibility.summary.grounded_queries} search-grounded · ${visibility.summary.model_only_queries} model-only (no live search)`
                : 'queries measured with live search grounding',
          ],
          ['Product evidence', `${coverage.products_audited} / ${coverage.product_target}`, `${coverage.collection_warnings} coverage notes · pages confirmed for the requested category`],
        ].map(([label, value, detail]) => (
          <div key={label} className="rounded-xl border border-slate-200/80 bg-white px-4 py-3 shadow-sm">
            <p className="text-xs font-medium text-slate-500">{label}</p>
            <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
            <p className="mt-1 text-xs text-slate-500">{detail}</p>
          </div>
        ))}
      </section>
      <DiscoveryDiagnostics diagnostics={investigation.discovery_diagnostics ?? {}} />

      {previousRun && !visibility.summary.simulated && (
        <section aria-label="Comparison with previous audit" className="rounded-xl border border-indigo-200 bg-indigo-50/70 px-5 py-4">
          <h3 className="text-sm font-semibold text-indigo-950">Compared with the previous {investigation.category} audit</h3>
          <p className="mt-1 text-sm text-indigo-900">
            Visibility {previousRun.visibility_rate == null ? 'was not measured' : `${Math.round(previousRun.visibility_rate * 100)}%`}
            {' → '}{visibility.summary.mention_rate == null ? 'not measured' : `${Math.round(visibility.summary.mention_rate * 100)}%`}
            {' · Products audited '}{previousRun.products_audited}{' → '}{products.length}
            {' · Schema gaps '}{previousRun.schema_gaps}{' → '}{products.reduce((sum, product) => sum + (product.structured_gaps?.length ?? 0), 0)}
          </p>
          <p className="mt-1 text-xs text-indigo-800">Previous audit: {formatDateTime(previousRun.created_at)}. Compare as directional signals when query coverage differs.</p>
        </section>
      )}

      <ShareOfVoice
        brand={investigation.brand_name}
        summary={visibility.summary}
        performance={intentPerformance(rows)}
        displacement={competitorDisplacement(visibility.records, actions)}
      />
      <IntentMatrix rows={rows} />
      <ProductCatalog products={products} selection={selection} />
      <Playbook
        recommendations={buildRecommendations(actions, products, rows)}
        hasProducts={products.length > 0}
        simulated={visibility.summary.simulated}
        onViewProduct={viewProduct}
      />
    </div>
  )
}

function DiscoveryDiagnostics({ diagnostics }) {
  const stages = [
    ['robots', 'Robots access'], ['sitemap', 'Sitemap discovery'],
    ['search_grounding', 'Search grounding'], ['static_crawl', 'Static crawl'],
    ['rendered_crawl', 'Rendered crawl'], ['category_filter', 'Category verification'],
  ]
  const entries = stages.map(([key, label]) => [key, label, diagnostics[key] ?? { status: 'not_recorded' }])
  const statusLabel = (value) => String(value.status ?? 'unknown').replace(/_/g, ' ')
  const detail = (value) => {
    if (value.reason) return value.reason
    if (value.http_status) return `HTTP ${value.http_status}`
    if (value.urls_found !== undefined) return `${value.urls_found} candidate URLs found`
    if (value.links_found !== undefined) return `${value.links_found} links found`
    if (value.verified !== undefined) return `${value.verified} verified · ${value.excluded_unverified ?? value.excluded_unverified_or_off_category ?? 0} excluded`
    if (value.product_pages_attempted !== undefined) return `${value.product_pages_fetched ?? 0} / ${value.product_pages_attempted} product pages fetched${value.product_pages_failed ? ` · ${value.product_pages_failed} rendered failures` : ''}`
    return ''
  }
  return (
    <details className="rounded-xl border border-slate-200/80 bg-white px-5 py-3 shadow-sm">
      <summary className="cursor-pointer text-sm font-semibold text-slate-800">Product discovery diagnostics</summary>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map(([key, label, value]) => (
          <li key={key} className="rounded-lg bg-slate-50 px-3 py-2 text-sm">
            <span className="font-medium">{label}: </span>{statusLabel(value)}
            {detail(value) && <p className="mt-1 text-xs text-slate-500">{detail(value)}</p>}
            {Array.isArray(value.attempted) && value.attempted.length > 0 && <p className="mt-1 text-xs text-slate-500">{value.attempted.length} sitemap(s) attempted</p>}
          </li>
        ))}
      </ul>
    </details>
  )
}
