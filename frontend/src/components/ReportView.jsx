import { useState } from 'react'
import { formatDateTime, safeHttpUrl, titleCase } from '../format.js'
import { exportReportMarkdown, printReport } from '../lib/exportReport.js'
import { buildQueryRows, buildRecommendations, classifyVisibility } from '../lib/insights.js'
import AiAnswerSection from './AiAnswerSection.jsx'
import FixesSection from './FixesSection.jsx'
import HowItWorkedSection from './HowItWorkedSection.jsx'
import ProductPagesSection from './ProductPagesSection.jsx'
import { Badge, ExternalLink, focusRing, primaryButton, secondaryButton } from './ui.jsx'

const REPORT_STATUS = {
  completed: ['Audit complete', 'emerald'],
  partial: ['Partially complete', 'amber'],
  failed: ['Incomplete audit', 'rose'],
  running: ['In progress', 'indigo'],
  pending: ['Queued', 'slate'],
}

const SECTION_LINKS = [
  ['section-results', 'Results'],
  ['section-fixes', 'Fixes'],
  ['section-products', 'Product pages'],
  ['section-ai-answers', 'AI answers'],
  ['section-how-it-worked', 'How it worked'],
]

export default function ReportView({ data, onRunAgain }) {
  const {
    investigation,
    is_stale: isStale,
    agent_1_intents: intents = [],
    agent_2_visibility: visibility = { summary: {}, records: [] },
    agent_3_evidence: products = [],
    agent_4_actions: actions = [],
    previous_run: previousRun = null,
  } = data

  const [selection, setSelection] = useState({ id: null, nonce: 0 })
  const [copiedLink, setCopiedLink] = useState(false)

  const viewProduct = (id) => setSelection(({ nonce }) => ({ id, nonce: nonce + 1 }))

  const rows = buildQueryRows(intents, visibility.records ?? [])
  const recommendations = buildRecommendations(actions, products, rows)
  const vis = classifyVisibility(data, investigation.brand_name)

  const [statusLabel, statusTone] = REPORT_STATUS[investigation.status] ?? ['Unknown', 'slate']
  const auditedUrl = safeHttpUrl(investigation.target_url)

  const pagesChecked = products.length
  const pagesWithGaps = products.filter((p) => (p.structured_gaps?.length ?? 0) > 0).length
  const gapProducts = products.filter((p) => (p.structured_gaps?.length ?? 0) > 0)

  const verdictLine =
    pagesChecked === 0
      ? 'We could not confirm matching product pages for this category during this run.'
      : pagesWithGaps > 0
        ? `We reviewed ${pagesChecked} product ${pagesChecked === 1 ? 'page' : 'pages'} and found ${pagesWithGaps} with details to fix.`
        : `We reviewed ${pagesChecked} product ${pagesChecked === 1 ? 'page' : 'pages'} and verified structured details on every page.`

  const nextBestAction =
    recommendations[0] ?? null

  async function handleShare() {
    try {
      const shareUrl = window.location.href
      await navigator.clipboard?.writeText(shareUrl)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2200)
    } catch {
      setCopiedLink(false)
    }
  }

  function scrollToSection(id) {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="animate-fade-in-up space-y-6">
      {/* Sticky section navigator */}
      <nav
        aria-label="Report sections"
        className="print-hide sticky top-[61px] z-20 -mx-2 flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-slate-200/80 bg-white/95 px-3 py-2 shadow-xs backdrop-blur-md"
      >
        <span className="hidden px-2 text-xs font-bold tracking-wider text-slate-400 uppercase sm:inline">
          Jump to
        </span>
        {SECTION_LINKS.map(([id, label]) => (
          <a
            key={id}
            href={`#${id}`}
            className={`rounded-lg px-3 py-1 text-xs font-semibold whitespace-nowrap text-slate-600 transition-colors hover:bg-slate-100 hover:text-slate-900 ${focusRing}`}
          >
            {label}
          </a>
        ))}
      </nav>

      {/* Editorial Opening Hero + YOUR RESULTS */}
      <section
        id="section-results"
        aria-label="Your results"
        className="print-surface overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm"
      >
        <div className="h-1.5 bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-500" />
        <div className="p-6 sm:p-8">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2.5">
                <p className="text-xs font-extrabold tracking-widest text-indigo-600 uppercase">
                  {investigation.brand_name} · {titleCase(investigation.category)}
                </p>
                <Badge tone={statusTone}>{statusLabel}</Badge>
              </div>
              <h1 className="mt-2 text-2xl font-extrabold tracking-tight text-slate-900 sm:text-3xl">
                Your store’s AI-readiness report
              </h1>
              <p className="mt-2 max-w-2xl text-base text-slate-600">{verdictLine}</p>

              <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                {auditedUrl && (
                  <ExternalLink href={auditedUrl} label="Open audited store URL" className="text-xs">
                    {auditedUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                  </ExternalLink>
                )}
                {auditedUrl && <span aria-hidden="true">·</span>}
                <span>Run {formatDateTime(investigation.created_at)}</span>
              </div>
            </div>

            <div className="print-hide flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onRunAgain(investigation)}
                className={secondaryButton}
              >
                Run again
              </button>
              <button
                type="button"
                onClick={() => exportReportMarkdown(data)}
                className={secondaryButton}
              >
                Download .md
              </button>
              <button
                type="button"
                onClick={printReport}
                className={secondaryButton}
              >
                Print / PDF
              </button>
              <button
                type="button"
                onClick={handleShare}
                className={secondaryButton}
              >
                {copiedLink ? 'Link copied' : 'Share'}
              </button>
            </div>
          </div>

          {(investigation.status === 'failed' || isStale) && (
            <div className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-900">
              {investigation.status === 'failed'
                ? 'This audit stopped before finishing. Partial findings captured before it stopped are shown below.'
                : 'This audit took longer than expected and did not finish cleanly. Consider running a fresh audit.'}
            </div>
          )}

          {/* 3 Big Readable Proof Counts */}
          <div className="mt-7">
            <p className="text-xs font-extrabold tracking-widest text-slate-400 uppercase">
              Your results
            </p>
            <div className="mt-3 grid gap-4 sm:grid-cols-3">
              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5">
                <p className="text-xs font-semibold text-slate-500">Product pages checked</p>
                <p className="mt-1.5 text-4xl font-extrabold tracking-tight tabular-nums text-slate-900">
                  {pagesChecked}
                </p>
                <p className="mt-1.5 text-xs text-slate-500">
                  {pagesChecked > 0
                    ? `Confirmed pages for ${titleCase(investigation.category)}`
                    : 'No matching product pages confirmed'}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5">
                <p className="text-xs font-semibold text-slate-500">Need attention</p>
                <p
                  className={`mt-1.5 text-4xl font-extrabold tracking-tight tabular-nums ${
                    pagesWithGaps > 0 ? 'text-amber-700' : 'text-emerald-700'
                  }`}
                >
                  {pagesWithGaps}
                </p>
                <p className="mt-1.5 text-xs text-slate-500">
                  {pagesWithGaps > 0
                    ? `${pagesWithGaps} ${pagesWithGaps === 1 ? 'page has' : 'pages have'} structured-data gaps`
                    : 'No structured-data gaps detected'}
                </p>
              </div>

              <div className="rounded-2xl border border-slate-200/80 bg-slate-50/70 p-5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-slate-500">AI visibility</p>
                  <Badge
                    tone={
                      vis.mode === 'grounded'
                        ? 'emerald'
                        : vis.mode === 'model_preview'
                          ? 'amber'
                          : 'slate'
                    }
                  >
                    {vis.mode === 'grounded'
                      ? 'Search-grounded'
                      : vis.mode === 'model_preview'
                        ? 'Preview only'
                        : 'Not measured'}
                  </Badge>
                </div>
                {vis.showPercentage ? (
                  <p className="mt-1.5 text-4xl font-extrabold tracking-tight tabular-nums text-slate-900">
                    {Math.round(vis.mentionRate * 100)}%
                  </p>
                ) : (
                  <p className="mt-2 text-lg font-bold leading-snug text-slate-900">
                    {vis.shortStatus}
                  </p>
                )}
                <p className="mt-1.5 text-xs text-slate-500">{vis.headline}</p>
              </div>
            </div>
          </div>

          {/* YOUR NEXT BEST ACTION callout */}
          <div className="mt-6 rounded-2xl border border-indigo-200/80 bg-indigo-50/60 p-5 sm:p-6">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="max-w-2xl">
                <p className="text-xs font-extrabold tracking-widest text-indigo-700 uppercase">
                  Your next best action
                </p>
                <h2 className="mt-1 text-lg font-bold text-slate-900">
                  {nextBestAction
                    ? nextBestAction.title
                    : pagesWithGaps > 0
                      ? 'Add clearer structured product details'
                      : 'Keep your structured product information up to date'}
                </h2>
                <p className="mt-1 text-sm text-slate-700">
                  {nextBestAction
                    ? nextBestAction.whatWeFound
                    : pagesWithGaps > 0
                      ? 'We found product facts on your pages that are missing from their structured product information.'
                      : 'All checked pages include verified structured product details. Check the AI answer sample below to see how Gemini responds.'}
                </p>
              </div>
              <div className="print-hide shrink-0">
                {gapProducts.length > 0 ? (
                  <button
                    type="button"
                    onClick={() => scrollToSection('section-products')}
                    className={primaryButton}
                  >
                    Review {gapProducts.length} {gapProducts.length === 1 ? 'product' : 'products'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => scrollToSection('section-ai-answers')}
                    className={primaryButton}
                  >
                    See AI answer sample
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Comparable previous audit banner */}
          {previousRun && vis.mode === 'grounded' && (
            <div className="mt-4 rounded-2xl border border-slate-200 bg-slate-50 px-5 py-3.5 text-sm text-slate-700">
              <span className="font-bold text-slate-900">Compared with your previous {titleCase(investigation.category)} run: </span>
              Visibility{' '}
              {previousRun.visibility_rate == null
                ? 'not measured'
                : `${Math.round(previousRun.visibility_rate * 100)}%`}
              {' → '}
              {vis.mentionRate == null ? 'not measured' : `${Math.round(vis.mentionRate * 100)}%`}
              {' · '}
              Pages checked {previousRun.products_audited} → {pagesChecked}
            </div>
          )}
        </div>
      </section>

      <FixesSection
        recommendations={recommendations}
        hasProducts={pagesChecked > 0}
        onViewProduct={viewProduct}
      />

      <ProductPagesSection products={products} selection={selection} />

      <AiAnswerSection
        brand={investigation.brand_name}
        visibility={visibility}
        rows={rows}
        actions={actions}
      />

      <HowItWorkedSection data={data} recommendations={recommendations} />
    </div>
  )
}
