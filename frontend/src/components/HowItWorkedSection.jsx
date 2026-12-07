import { useState } from 'react'
import { describeWarnings, summarizeAuditStages } from '../lib/insights.js'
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
    <div className="print-break-avoid overflow-hidden rounded-xl border border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-2 text-xs text-slate-400">
        <span className="font-medium text-slate-300">Schema.org Product JSON-LD · {label}</span>
        <button
          type="button"
          onClick={copyPatch}
          className="print-hide rounded-md border border-slate-700 bg-slate-900 px-2.5 py-0.5 font-semibold text-slate-200 hover:bg-slate-800"
        >
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3.5 text-xs leading-relaxed">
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
  const { investigation } = data
  const stages = summarizeAuditStages(data)
  const notes = describeWarnings(investigation.warnings ?? [])
  const diagnostics = investigation.discovery_diagnostics ?? {}
  const patches = recommendations.filter((item) => item.jsonldPatch)

  return (
    <section
      id="section-how-it-worked"
      aria-label="How this audit worked"
      className="print-surface overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
        <div>
          <h3 className="text-base font-bold tracking-tight text-slate-900">
            How this audit worked
          </h3>
          <p className="mt-0.5 text-sm text-slate-500">
            What was checked, what couldn’t be checked, and technical details for developers.
          </p>
        </div>
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((prev) => !prev)}
          className={`print-hide inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 ${focusRing}`}
        >
          <span>{expanded ? 'Collapse' : 'Expand'}</span>
          <span aria-hidden="true" className={`transition-transform ${expanded ? 'rotate-180' : ''}`}>
            ▾
          </span>
        </button>
      </div>

      <div className={`${expanded ? 'block' : 'hidden print-show'} border-t border-slate-100 px-6 py-6 space-y-8`}>
        {/* 4 human-readable stages */}
        <div>
          <h4 className="text-xs font-bold tracking-wider text-slate-400 uppercase">
            Audit stages
          </h4>
          <ol className="mt-3 grid gap-3 sm:grid-cols-2">
            {stages.map((step) => (
              <li
                key={step.number}
                className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-slate-900">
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
                <p className="mt-1.5 text-xs leading-5 text-slate-600">{step.detail}</p>
              </li>
            ))}
          </ol>
        </div>

        {/* Coverage limitations */}
        {notes.length > 0 && (
          <div>
            <h4 className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              What couldn’t be checked & why
            </h4>
            <ul className="mt-2.5 list-disc space-y-1.5 pl-5 text-sm text-slate-700">
              {notes.map(({ message, count }) => (
                <li key={message}>
                  {message}
                  {count > 1 && <span className="text-slate-500"> ({count} instances)</span>}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Technical details: robots.txt, grounding, crawl methods */}
        <div>
          <h4 className="text-xs font-bold tracking-wider text-slate-400 uppercase">
            Technical details (crawl, robots.txt & grounding)
          </h4>
          <ul className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
            {DIAGNOSTIC_STAGES.map(([key, label]) => {
              const val = diagnostics[key] ?? { status: 'not_recorded' }
              const statusText = String(val.status ?? 'unknown').replace(/_/g, ' ')
              const detail = diagnosticDetail(val)
              return (
                <li key={key} className="rounded-xl border border-slate-200/70 bg-slate-50 px-3.5 py-2.5 text-xs">
                  <p className="font-bold text-slate-800">
                    {label}: <span className="font-medium text-slate-600">{statusText}</span>
                  </p>
                  {detail && <p className="mt-1 text-slate-500">{detail}</p>}
                </li>
              )
            })}
          </ul>
        </div>

        {/* Developer JSON-LD patches */}
        {patches.length > 0 && (
          <div>
            <h4 className="text-xs font-bold tracking-wider text-slate-400 uppercase">
              Developer JSON-LD patches
            </h4>
            <p className="mt-1 text-xs text-slate-500">
              Ready-to-paste Schema.org Product snippets addressing the structured-data gaps identified above.
            </p>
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
    </section>
  )
}
