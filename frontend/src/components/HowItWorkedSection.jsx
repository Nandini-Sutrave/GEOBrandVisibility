import { useState } from 'react'
import { formatDateTime } from '../format.js'
import { classifyVisibility, describeWarnings, summarizeAuditStages } from '../lib/insights.js'
import { IconArrowRight, IconChevronDown, IconCopy } from './Icons.jsx'
import { Badge, focusRing } from './ui.jsx'

function JsonLdBlock({ patch, label }) {
  const [copied, setCopied] = useState(false)

  async function copyPatch() {
    try {
      await navigator.clipboard?.writeText(patch)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <div className="print-break-avoid overflow-hidden rounded-2xl border border-[#334155] bg-[#0B1020] text-[#F8FAFC]">
      <div className="flex items-center justify-between border-b border-[#334155] px-4 py-2.5 text-xs text-[#94A3B8]">
        <span className="font-medium text-slate-200">Schema.org Product JSON-LD · {label}</span>
        <button
          type="button"
          onClick={copyPatch}
          className="print-hide inline-flex items-center gap-1 rounded-lg border border-[#334155] bg-[#1B263A] px-2.5 py-1 font-semibold text-[#F8FAFC] hover:bg-slate-700"
        >
          <IconCopy className="size-3" />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-xs leading-relaxed">
        <code>{patch}</code>
      </pre>
    </div>
  )
}

const DIAGNOSTIC_STAGES = [
  ['robots', 'robots.txt policy'],
  ['sitemap', 'Sitemap discovery'],
  ['search_grounding', 'Google Search grounding'],
  ['static_crawl', 'Static HTML crawl'],
  ['rendered_crawl', 'Rendered page crawl'],
  ['category_filter', 'Category verification'],
]

function diagnosticDetail(value) {
  if (!value) return ''
  if (value.reason) return value.reason
  if (value.http_status) return `HTTP ${value.http_status}`
  if (value.urls_found !== undefined) return `${value.urls_found} candidate URLs found`
  if (value.links_found !== undefined) return `${value.links_found} links found`
  if (value.verified !== undefined) {
    return `${value.verified} verified · ${value.excluded_unverified ?? value.excluded_unverified_or_off_category ?? 0} excluded`
  }
  if (value.product_pages_attempted !== undefined) {
    return `${value.product_pages_fetched ?? 0} / ${value.product_pages_attempted} product pages fetched`
  }
  return ''
}

export default function HowItWorkedSection({ data, recommendations }) {
  const [expanded, setExpanded] = useState(false)
  const { investigation, agent_1_intents: intents = [], agent_2_visibility: visibility = {}, agent_3_evidence: products = [] } = data
  const stages = summarizeAuditStages(data)
  const notes = describeWarnings(investigation.warnings ?? [])
  const diagnostics = investigation.discovery_diagnostics ?? {}
  const patches = recommendations.filter((item) => item.jsonldPatch)

  const vis = classifyVisibility(data, investigation.brand_name)
  const records = visibility.records ?? []
  const pagesDiscovered =
    diagnostics.sitemap?.urls_found ?? diagnostics.rendered_crawl?.links_found ?? products.length
  const pagesReady = products.filter((p) => (p.structured_gaps?.length ?? 0) === 0).length
  const providerName = records[0]?.evaluator || 'Not configured / unavailable'

  const evaluatedCount = vis.mode === 'grounded' ? vis.searchGroundedCount : vis.mode === 'model_preview' ? vis.modelOnlyCount : 0
  const modeSuffix = vis.mode === 'model_preview' ? ' (Gemini preview · no live Search)' : ''
  const evaluatedRecords = vis.mode === 'grounded'
    ? records.filter((record) => record.search_grounded ?? record.evaluator?.startsWith('grounded:'))
    : vis.mode === 'model_preview'
      ? records.filter((record) => record.model_only ?? record.evaluator?.startsWith('model_only:'))
      : []
  const targetMentions = evaluatedRecords.filter((record) => record.brand_mentioned).length
  const competitorMentions = evaluatedRecords.reduce(
    (sum, record) => sum + (record.competitors_mentioned?.length ?? 0),
    0,
  )
  const totalBrandMentions = targetMentions + competitorMentions
  const shareOfVoice = totalBrandMentions > 0
    ? Math.round((targetMentions / totalBrandMentions) * 100)
    : null
  const formulas = [
    {
      name: vis.mode === 'model_preview' ? 'Gemini Preview Mention Rate' : 'Brand Mention Rate',
      formula: vis.mode === 'model_preview'
        ? 'Successful Gemini model-only answers mentioning the target brand ÷ Total successful model-only answers × 100'
        : 'Search-grounded answers mentioning the target brand ÷ Total successful Search-grounded answers × 100',
      actual:
        evaluatedCount > 0
          ? `${vis.mentionedCount} / ${evaluatedCount} (${Math.round((vis.mentionRate ?? 0) * 100)}%)${modeSuffix}`
          : 'Not Measured',
    },
    {
      name: 'Recommendation Rate',
      formula: vis.mode === 'model_preview'
        ? 'Gemini preview answers recommending the target brand ÷ Total successful model-only answers × 100'
        : 'Search-grounded answers recommending the target brand ÷ Total successful Search-grounded answers × 100',
      actual:
        evaluatedCount > 0
          ? `${records.filter((r) => r.brand_mentioned && r.serp_rank != null).length} / ${evaluatedCount}${modeSuffix}`
          : 'Not Measured',
    },
    {
      name: vis.mode === 'model_preview' ? 'Gemini Preview Share of Voice' : 'Share of Voice',
      formula: vis.mode === 'model_preview'
        ? 'Target brand mentions ÷ (Target brand mentions + competitor mentions) across successful model-only answers × 100'
        : 'Target brand mentions ÷ (Target brand mentions + competitor mentions) across successful Search-grounded answers × 100',
      actual: shareOfVoice !== null
        ? `${targetMentions} / ${totalBrandMentions} (${shareOfVoice}%)${modeSuffix}`
        : 'Not Measured',
    },
    {
      name: 'Structured-Data Completeness',
      formula: 'Products with 0 structured-data gaps ÷ Total audited product pages × 100',
      actual:
        products.length > 0
          ? `${pagesReady} / ${products.length} (${Math.round((pagesReady / products.length) * 100)}%)`
          : 'Not Applicable (0 confirmed pages)',
    },
  ]

  return (
    <section
      id="section-methodology"
      aria-label="Methodology"
      className="min-w-0 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs dark:border-[#334155] dark:bg-[#151E30]"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5 sm:px-7">
        <div>
          <h2 className="text-lg font-bold tracking-tight text-[#172033] sm:text-xl dark:text-[#F8FAFC]">
            Methodology
          </h2>
          <p className="mt-0.5 text-sm text-[#64748B] dark:text-[#94A3B8]">
            Audit scope, metric formulas, data sources, evaluation counts, and technical limitations.
          </p>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className={`print-hide inline-flex items-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-[#EEF2F8] px-3.5 py-2 text-xs font-bold text-[#172033] transition-colors hover:bg-slate-200/70 dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#F8FAFC] dark:hover:bg-slate-700 ${focusRing}`}
        >
          <span>{expanded ? 'Collapse' : 'Expand Methodology'}</span>
          <IconChevronDown className={`size-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {expanded && (
        <div className="space-y-8 border-t border-[#E2E8F0] px-6 py-6 sm:px-7 dark:border-[#334155]">
          {/* Audit Scope Summary */}
          <dl className="grid gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB] p-4 text-xs sm:grid-cols-3 lg:grid-cols-6 dark:border-[#334155] dark:bg-[#101827]">
            <div>
              <dt className="text-[#64748B] dark:text-[#94A3B8]">Website URL</dt>
              <dd className="mt-0.5 truncate font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {investigation.target_url || investigation.brand_name}
              </dd>
            </div>
            <div>
              <dt className="text-[#64748B] dark:text-[#94A3B8]">Category</dt>
              <dd className="mt-0.5 font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {investigation.category}
              </dd>
            </div>
            <div>
              <dt className="text-[#64748B] dark:text-[#94A3B8]">Discovered / Inspected</dt>
              <dd className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">
                {pagesDiscovered} / {products.length}
              </dd>
            </div>
            <div>
              <dt className="text-[#64748B] dark:text-[#94A3B8]">AI Provider</dt>
              <dd className="mt-0.5 truncate font-mono font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {providerName}
              </dd>
            </div>
            <div>
              <dt className="text-[#64748B] dark:text-[#94A3B8]">Queries / Evaluated</dt>
              <dd className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">
                {intents.length} / {records.length}
              </dd>
            </div>
            <div>
              <dt className="text-[#64748B] dark:text-[#94A3B8]">Timestamp</dt>
              <dd className="mt-0.5 font-semibold text-[#172033] dark:text-[#F8FAFC]">
                {formatDateTime(investigation.created_at)}
              </dd>
            </div>
          </dl>

          {/* Compact Multi-Agent Data Flow Architecture */}
          <div>
            <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Multi-Agent Pipeline Architecture
            </h3>
            <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
              {[
                ['Agent 1', 'Query & Intent'],
                ['Agent 2', 'Visibility & Retrieval'],
                ['Agent 3', 'Evidence & Schema'],
                ['Agent 4', 'Diagnosis & Fixes'],
              ].map(([num, label], i) => (
                <div key={num} className="flex items-center gap-2">
                  <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] px-3 py-2 dark:border-[#334155] dark:bg-[#101827]">
                    <p className="text-[10px] font-bold text-[#7C3AED] uppercase dark:text-[#8B5CF6]">{num}</p>
                    <p className="font-semibold text-[#172033] dark:text-[#F8FAFC]">{label}</p>
                  </div>
                  {i < 3 && <IconArrowRight className="size-3.5 text-[#64748B]" />}
                </div>
              ))}
            </div>
          </div>

          {/* Metric Definitions & Actual Numerators */}
          <div>
            <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Metric Formulas & Measurement Status
            </h3>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {formulas.map((item) => (
                <div
                  key={item.name}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-3.5 text-xs dark:border-[#334155] dark:bg-[#101827]"
                >
                  <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">{item.name}</p>
                  <p className="mt-1 text-[#64748B] dark:text-[#94A3B8]">{item.formula}</p>
                  <p className="mt-1.5 font-mono font-semibold text-[#7C3AED] dark:text-[#A78BFA]">
                    Result: {item.actual}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* 4 Pipeline Stages */}
          <div>
            <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Stage Execution Status
            </h3>
            <ol className="mt-3 grid gap-3 sm:grid-cols-2">
              {stages.map((step) => (
                <li
                  key={step.number}
                  className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-4 dark:border-[#334155] dark:bg-[#101827]"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {step.number}. {step.title}
                    </span>
                    <Badge
                      tone={
                        step.status === 'complete'
                          ? 'emerald'
                          : step.status === 'partial'
                            ? 'amber'
                            : 'slate'
                      }
                    >
                      {step.status === 'complete'
                        ? 'Complete'
                        : step.status === 'partial'
                          ? 'Partial'
                          : 'Unavailable'}
                    </Badge>
                  </div>
                  <p className="mt-1.5 text-xs leading-5 text-[#64748B] dark:text-[#94A3B8]">
                    {step.detail}
                  </p>
                </li>
              ))}
            </ol>
          </div>

          {/* Limitations */}
          {notes.length > 0 && (
            <div>
              <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                Audit Limitations & Warnings
              </h3>
              <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm text-[#172033] dark:text-slate-200">
                {notes.map(({ message, count }) => (
                  <li key={message}>
                    {message}
                    {count > 1 && <span className="text-[#64748B] dark:text-[#94A3B8]"> ({count} instances)</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Crawl & Grounding Diagnostics */}
          <div>
            <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Technical Diagnostics (robots.txt, crawl & grounding)
            </h3>
            <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {DIAGNOSTIC_STAGES.map(([key, label]) => {
                const val = diagnostics[key] ?? { status: 'not_recorded' }
                const statusText = String(val.status ?? 'unknown').replace(/_/g, ' ')
                const detail = diagnosticDetail(val)
                return (
                  <li
                    key={key}
                    className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] px-3.5 py-2.5 text-xs dark:border-[#334155] dark:bg-[#101827]"
                  >
                    <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {label}: <span className="font-medium text-[#64748B] dark:text-[#94A3B8]">{statusText}</span>
                    </p>
                    {detail && <p className="mt-1 text-[#64748B] dark:text-[#94A3B8]">{detail}</p>}
                  </li>
                )
              })}
            </ul>
          </div>

          {/* Developer JSON-LD patches */}
          {patches.length > 0 && (
            <div>
              <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                Developer JSON-LD Patches
              </h3>
              <div className="mt-3 space-y-4">
                {patches.map((item) => (
                  <JsonLdBlock
                    key={item.id}
                    patch={item.jsonldPatch}
                    label={item.product?.product_name ?? item.title}
                  />
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
