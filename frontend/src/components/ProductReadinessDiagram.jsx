import { useEffect, useState } from 'react'
import { formatINR } from '../format.js'
import { summarizeProduct } from '../lib/insights.js'
import { IconAlert, IconCheckCircle, IconChevronDown } from './Icons.jsx'
import { Badge, Card, EmptyState, ReadinessRing, TooltipHint, focusRing } from './ui.jsx'

export default function ProductReadinessDiagram({ products = [], selection }) {
  const [activeId, setActiveId] = useState(() => products[0]?.id ?? null)
  const [techExpanded, setTechExpanded] = useState(false)

  useEffect(() => {
    if (selection?.id && products.some((p) => p.id === selection.id)) {
      setActiveId(selection.id)
    }
  }, [selection, products])

  useEffect(() => {
    if (!products.some((p) => p.id === activeId)) {
      setActiveId(products[0]?.id ?? null)
    }
  }, [products, activeId])

  const pagesChecked = products.length
  const pagesWithGaps = products.filter((p) => (p.structured_gaps?.length ?? 0) > 0).length
  const pagesReady = Math.max(0, pagesChecked - pagesWithGaps)
  const overallReadinessPct = pagesChecked > 0 ? Math.round((pagesReady / pagesChecked) * 100) : 0
  const overallTone =
    overallReadinessPct === 100 ? 'emerald' : overallReadinessPct >= 50 ? 'amber' : 'rose'

  const activeProduct = products.find((p) => p.id === activeId) ?? products[0] ?? null
  const activeSummary = activeProduct ? summarizeProduct(activeProduct) : null

  const structuredMissingCount = activeProduct?.structured_gaps?.length ?? 0
  const hasProductSchema = !(activeProduct?.structured_gaps ?? []).includes('product_jsonld')
  const visibleFactsCount = activeSummary?.foundFacts?.length ?? 0

  // Distinguish structured fields verified vs missing from structured data
  const structuredVerifiedItems = []
  if (activeProduct) {
    if (hasProductSchema) structuredVerifiedItems.push('Product schema block present')
    const gapsSet = new Set(activeProduct.structured_gaps ?? [])
    if (activeProduct.price != null && !gapsSet.has('price')) structuredVerifiedItems.push('Price in structured data')
    if (activeProduct.material && !gapsSet.has('material')) structuredVerifiedItems.push('Material in structured data')
    if (activeProduct.cushioning_spec && !gapsSet.has('cushioning_spec')) {
      structuredVerifiedItems.push('Cushioning in structured data')
    }
  }

  const totalFieldChecks = structuredVerifiedItems.length + structuredMissingCount
  const productSchemaPct =
    totalFieldChecks > 0 ? Math.round((structuredVerifiedItems.length / totalFieldChecks) * 100) : 0

  return (
    <Card
      id="section-readiness"
      title="How Ready Are Your Product Pages?"
      description="See which product details are available and which ones need attention."
      aside={
        pagesChecked > 0 && (
          <Badge tone={overallTone}>
            {pagesReady} of {pagesChecked} {pagesChecked === 1 ? 'page' : 'pages'} ready
          </Badge>
        )
      }
    >
      {pagesChecked === 0 ? (
        <EmptyState title="No product pages to visualize yet">
          Once product pages are confirmed for this category, this diagram will show what details are verified versus missing on each page.
        </EmptyState>
      ) : (
        <div className="space-y-6 p-6 sm:p-7">
          {/* Overall Product Schema Readiness Bar */}
          <div className="flex flex-col gap-5 rounded-2xl border border-[#E2E8F0] bg-slate-50/70 p-5 sm:flex-row sm:items-center dark:border-[#334155] dark:bg-[#1E293B]/60">
            <ReadinessRing
              percentage={overallReadinessPct}
              label={`${overallReadinessPct}%`}
              tone={overallTone}
            />
            <div className="min-w-0 flex-1 space-y-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                  Overall Structured Readiness: {pagesReady} of {pagesChecked}{' '}
                  {pagesChecked === 1 ? 'product' : 'products'} ready
                </p>
                <TooltipHint
                  label="Why visible text differs from structured data"
                  text="A detail visible to human shoppers on your webpage is not automatically readable by AI shopping assistants unless it is also included in structured schema tags."
                />
              </div>
              <div
                className="h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#0B1120]"
                aria-hidden="true"
              >
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    overallReadinessPct === 100
                      ? 'bg-[#059669]'
                      : overallReadinessPct >= 50
                        ? 'bg-[#D97706]'
                        : 'bg-gradient-to-r from-[#D97706] to-[#DC2626]'
                  }`}
                  style={{ width: `${Math.max(overallReadinessPct, pagesWithGaps > 0 ? 5 : 0)}%` }}
                />
              </div>
              <p className="text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                {pagesWithGaps > 0
                  ? `${pagesWithGaps} ${pagesWithGaps === 1 ? 'product page is' : 'product pages are'} visible to visitors, but missing machine-readable details in structured data.`
                  : 'All checked product pages expose complete structured information.'}
              </p>
            </div>
          </div>

          {/* Interactive Product Selector */}
          <div>
            <p className="mb-2.5 text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Select a product to inspect its readiness breakdown ({pagesChecked})
            </p>
            <div role="tablist" aria-label="Audited products" className="flex flex-wrap gap-2">
              {products.map((product) => {
                const selected = product.id === activeProduct?.id
                const gapsCount = product.structured_gaps?.length ?? 0
                return (
                  <button
                    key={product.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setActiveId(product.id)
                      setTechExpanded(false)
                    }}
                    className={`inline-flex items-center gap-2 rounded-xl border px-3 py-2 text-xs font-semibold transition-all ${focusRing} ${
                      selected
                        ? 'border-[#6D28D9] bg-[#6D28D9] text-white shadow-xs dark:border-[#8B5CF6] dark:bg-[#8B5CF6]'
                        : 'border-[#E2E8F0] bg-white text-[#0F172A] hover:border-[#8B5CF6]/60 hover:bg-slate-50 dark:border-[#334155] dark:bg-[#1E293B] dark:text-[#F8FAFC] dark:hover:bg-slate-800'
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className={`size-2 rounded-full ${
                        gapsCount === 0
                          ? 'bg-[#059669]'
                          : selected
                            ? 'bg-amber-300'
                            : 'bg-[#D97706]'
                      }`}
                    />
                    <span className="max-w-[200px] truncate">{product.product_name}</span>
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                        selected
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 text-[#64748B] dark:bg-[#0B1120] dark:text-[#94A3B8]'
                      }`}
                    >
                      {gapsCount === 0 ? 'Ready' : `${gapsCount} missing`}
                    </span>
                  </button>
                )
              })}
            </div>
          </div>

          {/* Selected Product Two-Column Visual Diagram */}
          {activeProduct && activeSummary && (
            <div className="rounded-2xl border border-[#E2E8F0] bg-white p-5 sm:p-6 dark:border-[#334155] dark:bg-[#0B1120]/60">
              {/* Product Summary Header */}
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#334155]">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h4 className="text-base font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                      {activeProduct.product_name}
                    </h4>
                    {activeProduct.price !== null && activeProduct.price !== undefined && (
                      <Badge tone="indigo">{formatINR(activeProduct.price)}</Badge>
                    )}
                    <Badge tone={structuredMissingCount === 0 ? 'emerald' : 'amber'}>
                      {structuredMissingCount === 0
                        ? 'Schema Verified'
                        : `${structuredMissingCount} structured ${structuredMissingCount === 1 ? 'gap' : 'gaps'}`}
                    </Badge>
                  </div>
                  <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {visibleFactsCount} {visibleFactsCount === 1 ? 'fact' : 'facts'} visible on webpage ·{' '}
                    {structuredVerifiedItems.length} verified in structured data ·{' '}
                    {structuredMissingCount} missing from structured data ({productSchemaPct}% structured completeness)
                  </p>
                </div>

                <ReadinessRing
                  size="sm"
                  percentage={productSchemaPct}
                  label={`${productSchemaPct}%`}
                  tone={structuredMissingCount === 0 ? 'emerald' : 'amber'}
                />
              </div>

              {/* Clean Two-Column Layout: LEFT (What We Found) vs RIGHT (What Needs Attention) */}
              <div className="mt-5 grid gap-4 md:grid-cols-2">
                {/* LEFT SIDE: WHAT WE FOUND */}
                <div className="rounded-2xl border border-emerald-200/90 bg-emerald-50/40 p-4 sm:p-5 dark:border-emerald-500/30 dark:bg-emerald-500/10">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wider text-[#059669] uppercase dark:text-emerald-300">
                      <IconCheckCircle className="size-4" />
                      What we found
                    </p>
                    <Badge tone="emerald">{visibleFactsCount} on page</Badge>
                  </div>

                  <div className="mt-3.5 space-y-3">
                    <div>
                      <p className="text-[11px] font-bold tracking-wide text-[#64748B] uppercase dark:text-[#94A3B8]">
                        Visible on webpage
                      </p>
                      {activeSummary.foundFacts.length > 0 ? (
                        <ul className="mt-2 space-y-1.5 text-xs">
                          {activeSummary.foundFacts.map((fact) => (
                            <li
                              key={fact.label}
                              className="flex items-center justify-between gap-2 rounded-xl bg-white/90 px-3 py-2 ring-1 ring-emerald-200/70 dark:bg-[#111827]/90 dark:ring-emerald-500/20"
                            >
                              <span className="font-medium text-[#64748B] dark:text-[#94A3B8]">
                                {fact.label}
                              </span>
                              <span className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                                {fact.value}
                              </span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          No product facts extracted from visible page text.
                        </p>
                      )}
                    </div>

                    <div className="border-t border-emerald-200/60 pt-3 dark:border-emerald-500/20">
                      <p className="text-[11px] font-bold tracking-wide text-[#64748B] uppercase dark:text-[#94A3B8]">
                        Verified in structured AI data
                      </p>
                      {structuredVerifiedItems.length > 0 ? (
                        <ul className="mt-2 flex flex-wrap gap-1.5">
                          {structuredVerifiedItems.map((item) => (
                            <li key={item}>
                              <Badge tone="emerald">{item}</Badge>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          No machine-readable product fields verified in schema tags yet.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* RIGHT SIDE: WHAT NEEDS ATTENTION */}
                <div className="rounded-2xl border border-amber-200/90 bg-amber-50/40 p-4 sm:p-5 dark:border-amber-500/30 dark:bg-amber-500/10">
                  <div className="flex items-center justify-between gap-2">
                    <p className="inline-flex items-center gap-1.5 text-xs font-extrabold tracking-wider text-[#D97706] uppercase dark:text-amber-300">
                      <IconAlert className="size-4" />
                      What needs attention
                    </p>
                    <Badge tone={structuredMissingCount > 0 ? 'amber' : 'emerald'}>
                      {structuredMissingCount} missing
                    </Badge>
                  </div>

                  {activeSummary.needsAttention ? (
                    <div className="mt-3.5 space-y-3">
                      <p className="text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                        These attributes are missing from this page’s structured data, even if some details appear in visible page copy:
                      </p>
                      <ul className="space-y-1.5">
                        {activeSummary.attentionItems.map((item) => (
                          <li
                            key={item}
                            className="flex items-center gap-2 rounded-xl bg-white/90 px-3 py-2 text-xs font-semibold text-[#0F172A] ring-1 ring-amber-200/80 dark:bg-[#111827]/90 dark:text-[#F8FAFC] dark:ring-amber-500/25"
                          >
                            <span className="size-2 shrink-0 rounded-full bg-[#D97706]" aria-hidden="true" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : (
                    <div className="mt-4 rounded-xl bg-white/90 p-4 text-xs text-[#0F172A] ring-1 ring-emerald-200 dark:bg-[#111827] dark:text-[#F8FAFC] dark:ring-emerald-500/30">
                      <p className="font-bold text-[#059669] dark:text-emerald-300">
                        All checked structured attributes are present!
                      </p>
                      <p className="mt-1 text-[#64748B] dark:text-[#94A3B8]">
                        No structured-data gaps were detected on this product page.
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Expandable Technical Schema Details */}
              <div className="mt-4 border-t border-[#E2E8F0] pt-3 dark:border-[#334155]">
                <button
                  type="button"
                  onClick={() => setTechExpanded((prev) => !prev)}
                  aria-expanded={techExpanded}
                  className={`print-hide inline-flex items-center gap-1.5 text-xs font-semibold text-[#6D28D9] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                >
                  <span>{techExpanded ? 'Hide technical schema details' : 'View technical schema details'}</span>
                  <IconChevronDown className={`size-3.5 transition-transform ${techExpanded ? 'rotate-180' : ''}`} />
                </button>
                {techExpanded && (
                  <div className="mt-2.5 grid gap-2 rounded-xl border border-[#E2E8F0] bg-slate-50 p-3.5 text-xs sm:grid-cols-3 dark:border-[#334155] dark:bg-[#1E293B]">
                    <div>
                      <p className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Evidence method</p>
                      <p className="mt-0.5 font-mono font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {activeProduct.evidence_method || 'jsonld'}
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Confidence</p>
                      <p className="mt-0.5 font-bold text-[#0F172A] dark:text-[#F8FAFC]">
                        {Math.round((activeProduct.confidence ?? 0) * 100)}%
                      </p>
                    </div>
                    <div>
                      <p className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Raw gap keys</p>
                      <p className="mt-0.5 font-mono text-[#0F172A] dark:text-[#F8FAFC]">
                        {(activeProduct.structured_gaps ?? []).length > 0
                          ? activeProduct.structured_gaps.join(', ')
                          : 'none'}
                      </p>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
