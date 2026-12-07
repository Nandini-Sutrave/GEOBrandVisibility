import { useEffect, useRef } from 'react'
import { formatDate, safeHttpUrl } from '../format.js'
import { summarizeProduct } from '../lib/insights.js'
import { Badge, Card, EmptyState, ExternalLink } from './ui.jsx'

export default function ProductPagesSection({ products, selection }) {
  const cardRefs = useRef(new Map())

  useEffect(() => {
    const node = cardRefs.current.get(selection.id)
    if (!node) return
    node.focus({ preventScroll: true })
    node.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [selection])

  const withGaps = products.filter((item) => (item.structured_gaps?.length ?? 0) > 0).length

  return (
    <Card
      id="section-products"
      title="Product pages"
      description="Each product page we verified, what facts we found on the page, and what structured details need attention."
      aside={
        products.length > 0 && (
          <Badge tone={withGaps > 0 ? 'amber' : 'emerald'}>
            {withGaps > 0
              ? `${withGaps} of ${products.length} need attention`
              : 'All checked pages verified'}
          </Badge>
        )
      }
    >
      {products.length === 0 ? (
        <EmptyState title="No product pages were verified">
          We couldn’t confirm matching product pages for this category. Expand “How this audit worked” below to see why.
        </EmptyState>
      ) : (
        <ul className="grid gap-4 p-6 md:grid-cols-2">
          {products.map((item) => {
            const url = safeHttpUrl(item.source_url)
            const official = item.source_type === 'official'
            const selected = selection.id === item.id
            const { foundFacts, attentionItems, needsAttention } = summarizeProduct(item)

            return (
              <li
                key={item.id}
                tabIndex={-1}
                aria-current={selected || undefined}
                ref={(node) => {
                  if (node) cardRefs.current.set(item.id, node)
                  else cardRefs.current.delete(item.id)
                }}
                className={`print-break-avoid flex flex-col rounded-2xl border p-5 transition-all outline-offset-[-2px] ${
                  selected
                    ? 'border-indigo-500 bg-indigo-50/50 ring-2 ring-indigo-500/30'
                    : 'border-slate-200/90 bg-white hover:border-slate-300'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={official ? 'slate' : 'indigo'}>
                        {official ? 'Official store' : 'Marketplace'}
                      </Badge>
                      <span className="text-xs text-slate-400">
                        Checked {formatDate(item.freshness_date)}
                      </span>
                    </div>
                    <h4 className="mt-2 text-base font-bold text-slate-900">
                      {item.product_name}
                    </h4>
                  </div>
                  {url && (
                    <ExternalLink
                      href={url}
                      label={`Open page for ${item.product_name} (opens in a new tab)`}
                      className="print-hide shrink-0 text-xs"
                    >
                      Open page
                    </ExternalLink>
                  )}
                </div>

                <div className="mt-4 grid gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2">
                  <div>
                    <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                      What we found
                    </p>
                    {foundFacts.length > 0 ? (
                      <dl className="mt-1.5 space-y-1 text-sm">
                        {foundFacts.map((fact) => (
                          <div key={fact.label} className="flex flex-wrap gap-x-1.5">
                            <dt className="font-medium text-slate-500">{fact.label}:</dt>
                            <dd className="font-semibold text-slate-800">{fact.value}</dd>
                          </div>
                        ))}
                      </dl>
                    ) : (
                      <p className="mt-1.5 text-sm text-slate-400">No product facts extracted</p>
                    )}
                  </div>

                  <div>
                    <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                      What needs attention
                    </p>
                    {needsAttention ? (
                      <ul className="mt-1.5 flex flex-wrap gap-1.5">
                        {attentionItems.map((chip) => (
                          <li key={chip}>
                            <Badge tone="amber">{chip}</Badge>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <div className="mt-1.5">
                        <Badge tone="emerald">All checked details verified</Badge>
                      </div>
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
