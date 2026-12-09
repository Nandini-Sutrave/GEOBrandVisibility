import { useEffect, useRef, useState } from 'react'
import { formatDate, formatINR, safeHttpUrl } from '../format.js'
import { summarizeProduct } from '../lib/insights.js'
import { IconCheckCircle, IconChevronDown, IconClock } from './Icons.jsx'
import { Badge, Card, EmptyState, ExternalLink, focusRing } from './ui.jsx'

export default function ProductPagesSection({ products, selection }) {
  const cardRefs = useRef(new Map())
  const [techOpenIds, setTechOpenIds] = useState(() => new Set())

  useEffect(() => {
    const node = cardRefs.current.get(selection.id)
    if (!node) return
    node.focus({ preventScroll: true })
    node.scrollIntoView?.({ behavior: 'smooth', block: 'center' })
  }, [selection])

  const withGaps = products.filter((item) => (item.structured_gaps?.length ?? 0) > 0).length

  function toggleTech(id) {
    setTechOpenIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <Card
      id="section-products"
      title="Product pages"
      description="Detailed comparison of available information and missing fields for every audited product page."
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
        <ul className="grid gap-4 p-6 sm:p-7 md:grid-cols-2">
          {products.map((item) => {
            const url = safeHttpUrl(item.source_url)
            const imageUrl = safeHttpUrl(item.image_url)
            const official = item.source_type === 'official'
            const selected = selection.id === item.id
            const techOpen = techOpenIds.has(item.id)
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
                className={`print-break-avoid flex flex-col overflow-hidden rounded-2xl border transition-all outline-offset-[-2px] ${
                  selected
                    ? 'border-[#6D28D9] bg-violet-50/40 ring-2 ring-[#6D28D9]/30 shadow-sm dark:border-[#8B5CF6] dark:bg-violet-500/10 dark:ring-[#8B5CF6]/30'
                    : 'border-[#E2E8F0] bg-white hover:border-slate-300 hover:shadow-xs dark:border-[#334155] dark:bg-[#1E293B]/50 dark:hover:border-slate-500'
                }`}
              >
                <div
                  className={`h-1 w-full ${
                    needsAttention ? 'bg-[#D97706]' : 'bg-[#059669]'
                  }`}
                />
                <div className="flex flex-1 flex-col p-5">
                  {/* Product Information Header */}
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 items-start gap-3">
                      {imageUrl && (
                        <img
                          src={imageUrl}
                          alt={item.product_name}
                          className="size-14 shrink-0 rounded-xl border border-[#E2E8F0] object-cover dark:border-[#334155]"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={official ? 'slate' : 'indigo'}>
                            {official ? 'Official store' : 'Marketplace'}
                          </Badge>
                          <Badge tone={needsAttention ? 'amber' : 'emerald'}>
                            {needsAttention
                              ? `${attentionItems.length} missing ${attentionItems.length === 1 ? 'field' : 'fields'}`
                              : 'All verified'}
                          </Badge>
                        </div>
                        <h4 className="mt-2 text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                          {item.product_name}
                        </h4>
                        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {item.price !== null && item.price !== undefined && (
                            <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                              {formatINR(item.price)}
                            </span>
                          )}
                          <span className="inline-flex items-center gap-1">
                            <IconClock className="size-3" />
                            Checked {formatDate(item.freshness_date)}
                          </span>
                        </div>
                      </div>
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

                  {/* Balanced Two-Column Layout: Available Information vs Missing Information */}
                  <div className="mt-4 grid gap-3 border-t border-[#E2E8F0] pt-4 sm:grid-cols-2 dark:border-[#334155]">
                    <div className="rounded-xl border border-[#E2E8F0] bg-slate-50/80 p-3.5 dark:border-[#334155] dark:bg-[#0B1120]/60">
                      <p className="text-[11px] font-bold tracking-wider text-[#059669] uppercase dark:text-emerald-300">
                        Available information
                      </p>
                      {foundFacts.length > 0 ? (
                        <dl className="mt-2 space-y-1.5 text-xs">
                          {foundFacts.map((fact) => (
                            <div key={fact.label} className="flex items-baseline justify-between gap-2">
                              <dt className="inline-flex items-center gap-1 font-medium text-[#64748B] dark:text-[#94A3B8]">
                                <IconCheckCircle className="size-3 shrink-0 text-[#059669] dark:text-emerald-400" />
                                {fact.label}
                              </dt>
                              <dd className="text-right font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {fact.value}
                              </dd>
                            </div>
                          ))}
                        </dl>
                      ) : (
                        <p className="mt-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          No product facts extracted
                        </p>
                      )}
                    </div>

                    <div className="rounded-xl border border-[#E2E8F0] bg-slate-50/80 p-3.5 dark:border-[#334155] dark:bg-[#0B1120]/60">
                      <p className="text-[11px] font-bold tracking-wider text-[#D97706] uppercase dark:text-amber-300">
                        Missing information
                      </p>
                      {needsAttention ? (
                        <ul className="mt-2 flex flex-wrap gap-1.5">
                          {attentionItems.map((chip) => (
                            <li key={chip}>
                              <Badge tone="amber">{chip}</Badge>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <div className="mt-2">
                          <Badge tone="emerald">All checked details verified</Badge>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Expandable technical details */}
                  {(item.evidence_method || item.confidence > 0) && (
                    <div className="mt-3 pt-1">
                      <button
                        type="button"
                        onClick={() => toggleTech(item.id)}
                        aria-expanded={techOpen}
                        className={`print-hide inline-flex items-center gap-1 text-xs font-semibold text-[#64748B] hover:text-[#6D28D9] dark:text-[#94A3B8] dark:hover:text-[#8B5CF6] ${focusRing}`}
                      >
                        <span>{techOpen ? 'Hide technical details' : 'Technical details'}</span>
                        <IconChevronDown
                          className={`size-3 transition-transform ${techOpen ? 'rotate-180' : ''}`}
                        />
                      </button>
                      {techOpen && (
                        <div className="mt-2 rounded-xl border border-[#E2E8F0] bg-slate-50/80 p-3 text-xs text-[#64748B] dark:border-[#334155] dark:bg-[#0B1120]/70 dark:text-[#94A3B8]">
                          <p>
                            <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                              Extraction method:
                            </span>{' '}
                            {item.evidence_method}
                          </p>
                          <p className="mt-0.5">
                            <span className="font-semibold text-[#0F172A] dark:text-[#F8FAFC]">
                              Evidence confidence:
                            </span>{' '}
                            {Math.round((item.confidence ?? 0) * 100)}%
                          </p>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
