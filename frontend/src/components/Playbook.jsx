import { useState } from 'react'
import { formatINR, safeHttpUrl } from '../format.js'
import { Badge, Card, EmptyState, ExternalLink, focusRing, secondaryButton } from './ui.jsx'

function JsonLdPatch({ patch, productName }) {
  const [open, setOpen] = useState(false)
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
    <div className="mt-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={`inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 ${focusRing}`}
      >
        <span>{open ? 'Hide JSON-LD Fix' : 'View JSON-LD Fix'}</span>
        <span aria-hidden="true" className={`transition-transform ${open ? 'rotate-180' : ''}`}>
          ▾
        </span>
      </button>
      {open && (
        <div className="mt-2 overflow-hidden rounded-xl border border-slate-800 bg-slate-950 text-slate-100">
          <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs text-slate-400">
            <span>Schema.org Product patch{productName ? ` · ${productName}` : ''}</span>
            <button
              type="button"
              onClick={copyPatch}
              className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 font-medium text-slate-200 hover:bg-slate-800"
            >
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <pre className="overflow-x-auto p-3 text-xs leading-5">
            <code>{patch}</code>
          </pre>
        </div>
      )}
    </div>
  )
}

export default function Playbook({ recommendations, hasProducts, simulated, onViewProduct }) {
  return (
    <Card
      title="Prioritized GEO Optimization Playbook"
      description="Recommended next steps in priority order. They are based on gaps that coincide with omissions or price differences, and their effect on visibility is not yet proven."
      aside={
        simulated &&
        recommendations.some((item) => item.usesVisibility) && (
          <Badge tone="amber">Uses simulated visibility</Badge>
        )
      }
    >
      {recommendations.length === 0 ? (
        <EmptyState title="No recommendations for this report">
          {hasProducts
            ? 'No schema gap or price difference met the current criteria.'
            : 'Recommendations need audited products, and none are available yet.'}
        </EmptyState>
      ) : (
        <ol className="grid gap-4 p-6 lg:grid-cols-2">
          {recommendations.map((item) => {
            const url = item.product && safeHttpUrl(item.product.source_url)
            return (
              <li key={item.id} className="flex flex-col rounded-xl border border-slate-200/80 p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${
                      item.priority === 1 ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    Priority {item.priority}
                  </span>
                  <Badge tone={item.usesVisibility ? 'indigo' : 'rose'}>{item.category}</Badge>
                </div>
                <p className="mt-3 text-sm leading-6 font-medium text-slate-900">{item.headline}</p>
                <p className="mt-2 text-sm text-slate-500">{item.rationale}</p>
                <div className="mt-3 flex flex-wrap gap-2 text-xs">
                  <Badge>Estimated effort: {item.effort}</Badge>
                </div>
                <p className="mt-2 text-xs text-slate-600"><span className="font-semibold">Validate:</span> {item.validationStep}</p>
                {item.competitorGapSummary && (
                  <div className="mt-3 space-y-1.5 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs leading-5 text-amber-950">
                    <div className="flex flex-wrap gap-1.5">
                      {item.competitorGapSummary.includes('True GEO / Schema Breaking Point') && (
                        <Badge tone="rose">True GEO / Schema Breaking Point</Badge>
                      )}
                      {item.competitorGapSummary.includes('Assortment / Price-Tier Mismatch') && (
                        <Badge tone="amber">Assortment / Price-Tier Mismatch</Badge>
                      )}
                    </div>
                    <p>{item.competitorGapSummary}</p>
                  </div>
                )}
                {item.jsonldPatch && (
                  <JsonLdPatch patch={item.jsonldPatch} productName={item.product?.product_name} />
                )}
                <div className="mt-auto pt-4">
                  {item.product ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                      <p className="min-w-0 text-sm text-slate-600">
                        <span className="font-medium text-slate-800">{item.product.product_name}</span>
                        {item.product.price !== null && ` · ${formatINR(item.product.price)}`}
                      </p>
                      <div className="flex flex-wrap items-center gap-3">
                        {url && (
                          <ExternalLink
                            href={url}
                            label={`Open store page for ${item.product.product_name} (opens in a new tab)`}
                          >
                            Store page
                          </ExternalLink>
                        )}
                        <button
                          type="button"
                          onClick={() => onViewProduct(item.product.id)}
                          aria-label={`View ${item.product.product_name} in catalog`}
                          className={secondaryButton}
                        >
                          View in catalog
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-400">No catalog product is linked.</p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>
      )}
    </Card>
  )
}
