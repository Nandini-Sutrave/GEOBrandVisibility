import { useState } from 'react'
import { formatINR, safeHttpUrl } from '../format.js'
import { Badge, Card, EmptyState, ExternalLink, secondaryButton } from './ui.jsx'

export default function FixesSection({ recommendations, hasProducts, onViewProduct }) {
  const [showAll, setShowAll] = useState(false)
  const visibleFixes = showAll ? recommendations : recommendations.slice(0, 3)
  const extraCount = Math.max(0, recommendations.length - 3)

  return (
    <Card
      id="section-fixes"
      title="Start with these fixes"
      description="The highest-impact updates to make your product facts clear and easy for AI shopping assistants to verify."
      aside={
        recommendations.length > 0 && (
          <Badge tone="indigo">
            {recommendations.length} {recommendations.length === 1 ? 'fix' : 'fixes'} found
          </Badge>
        )
      }
    >
      {recommendations.length === 0 ? (
        <EmptyState title="No priority fixes needed right now">
          {hasProducts
            ? 'Every checked product page had consistent pricing and complete structured product information.'
            : 'No product pages could be confirmed in this run, so product-level fixes are unavailable.'}
        </EmptyState>
      ) : (
        <div className="p-6">
          <ol className="grid gap-5 lg:grid-cols-3">
            {visibleFixes.map((item, index) => {
              const url = item.product && safeHttpUrl(item.product.source_url)
              return (
                <li
                  key={item.id}
                  className="print-break-avoid flex flex-col rounded-2xl border border-slate-200/90 bg-slate-50/40 p-5 transition-shadow hover:shadow-sm"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`inline-flex size-7 items-center justify-center rounded-full text-xs font-extrabold ${
                        index === 0
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-200/80 text-slate-800'
                      }`}
                    >
                      {index + 1}
                    </span>
                    <Badge tone={item.category === 'Price consistency' ? 'rose' : 'amber'}>
                      {item.category}
                    </Badge>
                  </div>

                  <h4 className="mt-3.5 text-base font-bold leading-snug text-slate-900">
                    {item.title}
                  </h4>

                  <dl className="mt-4 space-y-3 text-sm">
                    <div>
                      <dt className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                        What we found
                      </dt>
                      <dd className="mt-0.5 leading-relaxed text-slate-700">{item.whatWeFound}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                        Why it matters
                      </dt>
                      <dd className="mt-0.5 leading-relaxed text-slate-700">{item.whyItMatters}</dd>
                    </div>
                    <div>
                      <dt className="text-xs font-bold tracking-wide text-slate-500 uppercase">
                        What to do
                      </dt>
                      <dd className="mt-0.5 font-medium leading-relaxed text-slate-900">
                        {item.whatToDo}
                      </dd>
                    </div>
                  </dl>

                  <div className="mt-auto pt-5">
                    <div className="border-t border-slate-200/70 pt-3.5">
                      <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                        Evidence
                      </p>
                      {item.product ? (
                        <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-slate-800">
                              {item.product.product_name}
                            </p>
                            {item.product.price !== null && item.product.price !== undefined && (
                              <p className="text-xs text-slate-500">{formatINR(item.product.price)}</p>
                            )}
                          </div>
                          <div className="print-hide flex flex-wrap items-center gap-2">
                            {url && (
                              <ExternalLink
                                href={url}
                                label={`Open page for ${item.product.product_name} (opens in a new tab)`}
                                className="text-xs"
                              >
                                Open page
                              </ExternalLink>
                            )}
                            <button
                              type="button"
                              onClick={() => onViewProduct(item.product.id)}
                              aria-label={`Inspect ${item.product.product_name} in product pages`}
                              className={`${secondaryButton} px-2.5 py-1 text-xs`}
                            >
                              Inspect
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p className="mt-1 text-xs text-slate-500">Store-wide check</p>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>

          {extraCount > 0 && (
            <div className="print-hide mt-5 text-center">
              <button
                type="button"
                onClick={() => setShowAll((prev) => !prev)}
                className={secondaryButton}
              >
                {showAll ? 'Show top 3 fixes' : `Show ${extraCount} more ${extraCount === 1 ? 'fix' : 'fixes'}`}
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
