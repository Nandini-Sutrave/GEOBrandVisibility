import { useEffect, useState } from 'react'
import { formatDate, formatINR, safeHttpUrl } from '../format.js'
import { summarizeProduct } from '../lib/insights.js'
import { IconCheckCircle, IconChevronDown, IconClock } from './Icons.jsx'
import { Badge, Card, EmptyState, ExternalLink, ReadinessRing, TooltipHint, focusRing } from './ui.jsx'

function buildComparisonRows(product, expectedAttributes = []) {
  if (!product) return []
  const gaps = new Set(product.structured_gaps ?? [])
  const labels = product.schema_audit_labels ?? {}
  const specs = product.extracted_specs ?? {}
  const hasSchemaBlock = !gaps.has('product_jsonld')
  const isPresentInPage = (key, value) => {
    const label = String(labels[key] ?? '').toLowerCase()
    if (label.includes('present in text') || label.includes('present on page')) return true
    if (label.startsWith('missing') || label.includes('not detected')) return false
    return Boolean(value)
  }

  const rows = [
    {
      key: 'product_jsonld',
      attribute: 'Product Schema Block',
      visibleStatus: 'Webpage content loaded',
      visibleOk: true,
      structuredStatus: hasSchemaBlock ? 'Verified' : 'Missing',
      structuredOk: hasSchemaBlock,
      explanation: hasSchemaBlock
        ? 'A Schema.org Product block was detected on this page.'
        : labels.product_jsonld || 'No machine-readable Schema.org Product block was detected.',
    },
    {
      key: 'price',
      attribute: 'Price (INR)',
      visibleStatus: isPresentInPage('price', product.price) && product.price != null ? formatINR(product.price) : 'Not detected in page text',
      visibleOk: isPresentInPage('price', product.price) && product.price != null,
      structuredStatus: !gaps.has('price') && product.price != null
        ? 'Verified'
        : isPresentInPage('price', product.price) && product.price != null ? 'Missing · already on page' : 'Missing',
      structuredOk: !gaps.has('price') && product.price != null,
      explanation:
        !gaps.has('price') && product.price != null
          ? 'Price is verified inside structured product Offer data.'
          : labels.price || 'Price is missing from machine-readable structured product data.',
    },
    {
      key: 'material',
      attribute: 'Material / Build',
      visibleStatus: isPresentInPage('material', product.material) && product.material ? product.material : 'Not detected in page text',
      visibleOk: isPresentInPage('material', product.material) && Boolean(product.material),
      structuredStatus: !gaps.has('material') && product.material
        ? 'Verified'
        : isPresentInPage('material', product.material) && product.material ? 'Missing · already on page' : 'Missing',
      structuredOk: !gaps.has('material') && Boolean(product.material),
      explanation:
        !gaps.has('material') && product.material
          ? 'Material attribute is verified in structured data.'
          : labels.material || 'Material attribute is missing from structured product data.',
    },
  ]

  if (product.cushioning_spec || gaps.has('cushioning_spec')) {
    rows.push({
      key: 'cushioning_spec',
      attribute: 'Cushioning / Comfort',
      visibleStatus: isPresentInPage('cushioning_spec', product.cushioning_spec) && product.cushioning_spec ? product.cushioning_spec : 'Not detected in page text',
      visibleOk: isPresentInPage('cushioning_spec', product.cushioning_spec) && Boolean(product.cushioning_spec),
      structuredStatus:
        !gaps.has('cushioning_spec') && product.cushioning_spec
          ? 'Verified'
          : isPresentInPage('cushioning_spec', product.cushioning_spec) && product.cushioning_spec
            ? 'Missing · already on page'
            : 'Missing',
      structuredOk: !gaps.has('cushioning_spec') && Boolean(product.cushioning_spec),
      explanation:
        !gaps.has('cushioning_spec') && product.cushioning_spec
          ? 'Cushioning details are verified in structured data.'
          : labels.cushioning_spec || 'Cushioning details are missing from structured data.',
    })
  }

  // Add any remaining structured_gaps dynamically (e.g. key_specifications, dimensions_or_capacity, warranty)
  const handled = new Set(rows.map((r) => r.key))
  for (const gap of product.structured_gaps ?? []) {
    if (handled.has(gap)) continue
    handled.add(gap)
    const specValue = specs[gap]
    const cleanName = gap
      .replace(/_spec$/i, '')
      .replace(/_/g, ' ')
      .replace(/^\w/, (c) => c.toUpperCase())
    rows.push({
      key: gap,
      attribute: cleanName,
      visibleStatus: isPresentInPage(gap, specValue) && specValue ? String(specValue) : 'Not confirmed in page text',
      visibleOk: isPresentInPage(gap, specValue) && Boolean(specValue),
      structuredStatus: 'Missing',
      structuredOk: false,
      explanation:
        labels[gap] || `${cleanName} is missing from machine-readable structured product data.`,
    })
  }

  for (const expected of expectedAttributes) {
    const key = String(expected).trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')
    if (!key || handled.has(key)) continue
    handled.add(key)
    const labelKey = Object.keys(labels).find((name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '') === key)
    const explanation = labels[labelKey] || ''
    const visible = /present in text|present on page|found in page/i.test(explanation)
    const missing = gaps.has(key) || gaps.has(`${key}_spec`)
    const cleanName = key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())
    rows.push({
      key,
      attribute: cleanName,
      visibleStatus: visible ? 'Confirmed in page text' : 'Not detected in page text',
      visibleOk: visible,
      structuredStatus: missing ? (visible ? 'Missing · already on page' : 'Missing') : 'Verified',
      structuredOk: !missing,
      explanation: explanation || (missing
        ? `${cleanName} was not confirmed in the page text or structured product data.`
        : `${cleanName} is present in structured product data.`),
    })
  }

  const visibleAndPartial = rows.filter((r) => r.visibleOk || r.structuredOk)
  const missingRows = rows.filter((r) => !r.visibleOk && !r.structuredOk)
  const cappedMissing = missingRows.slice(0, 6)
  const omittedCount = missingRows.length - cappedMissing.length
  const finalRows = [...visibleAndPartial, ...cappedMissing]
  if (omittedCount > 0) {
    finalRows.push({
      key: '_more_missing',
      attribute: `${omittedCount} additional ${omittedCount === 1 ? 'detail' : 'details'} not found`,
      visibleStatus: 'Not detected in page text',
      visibleOk: false,
      structuredStatus: 'Missing',
      structuredOk: false,
      explanation: `${omittedCount} additional category attributes could not be confirmed on this page.`,
    })
  }
  return finalRows
}

export default function WebsiteReadinessSection({ products = [], selection, pagesDiscovered = null, expectedAttributes = [] }) {
  const [activeId, setActiveId] = useState(() => products[0]?.id ?? null)
  const [techExpanded, setTechExpanded] = useState(false)
  const [openEvidenceKey, setOpenEvidenceKey] = useState(null)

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

  const pagesInspected = products.length
  const completeProducts = products.filter((p) => (p.structured_gaps?.length ?? 0) === 0).length
  const attentionProducts = Math.max(0, pagesInspected - completeProducts)
  const overallCompleteness =
    pagesInspected > 0 ? Math.round((completeProducts / pagesInspected) * 100) : null
  const overallTone =
    overallCompleteness === 100 ? 'emerald' : (overallCompleteness ?? 0) >= 50 ? 'amber' : 'rose'

  const activeProduct = products.find((p) => p.id === activeId) ?? products[0] ?? null
  const comparisonRows = buildComparisonRows(activeProduct, expectedAttributes)
  const verifiedCount = comparisonRows.filter((r) => r.structuredOk).length
  const missingCount = comparisonRows.filter((r) => !r.structuredOk).length
  const productCompletenessPct =
    comparisonRows.length > 0 ? Math.round((verifiedCount / comparisonRows.length) * 100) : 0

  const activeUrl = activeProduct ? safeHttpUrl(activeProduct.source_url) : null
  const activeImage = activeProduct ? safeHttpUrl(activeProduct.image_url) : null

  return (
    <Card
      id="section-readiness"
      title="Website Readiness"
      description="Inspect whether your product pages expose complete, machine-readable structured product data."
      aside={
        pagesInspected > 0 && (
          <Badge tone={overallTone}>
            {completeProducts} / {pagesInspected} products ready
          </Badge>
        )
      }
    >
      {pagesInspected === 0 ? (
        <EmptyState title="No product pages confirmed for readiness analysis">
          We could not confirm matching product pages for this category during this run. Check Methodology below for discovery diagnostics.
        </EmptyState>
      ) : (
        <div className="space-y-6 p-6 sm:p-7">
          {/* A. Readiness Summary */}
          <div className="flex flex-col gap-5 rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB] p-5 sm:flex-row sm:items-center dark:border-[#334155] dark:bg-[#101827]">
            <ReadinessRing
              percentage={overallCompleteness ?? 0}
              label={`${overallCompleteness ?? 0}%`}
              tone={overallTone}
            />
            <div className="min-w-0 flex-1 space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                  Overall Structured-Data Completeness ({completeProducts} / {pagesInspected})
                </h3>
                <TooltipHint
                  label="Structured data vs visible webpage text"
                  text="Information visible to human visitors on a webpage is not automatically verified in machine-readable structured data (Schema.org JSON-LD)."
                />
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1B263A]" aria-hidden="true">
                <div
                  className={`h-full rounded-full transition-all duration-500 ${
                    overallCompleteness === 100
                      ? 'bg-[#059669] dark:bg-[#10B981]'
                      : 'bg-[#D97706] dark:bg-[#F59E0B]'
                  }`}
                  style={{ width: `${Math.max(overallCompleteness ?? 0, 4)}%` }}
                />
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
                <div>
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Pages inspected</span>
                  <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                    {pagesInspected}
                    {pagesDiscovered ? ` (of ${pagesDiscovered} discovered)` : ''}
                  </p>
                </div>
                <div>
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Products identified</span>
                  <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">{pagesInspected}</p>
                </div>
                <div>
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Complete required fields</span>
                  <p className="font-bold text-[#059669] dark:text-[#10B981]">{completeProducts}</p>
                </div>
                <div>
                  <span className="text-[#64748B] dark:text-[#94A3B8]">Requiring attention</span>
                  <p className="font-bold text-[#D97706] dark:text-[#F59E0B]">{attentionProducts}</p>
                </div>
              </div>
            </div>
          </div>

          {/* B. Product Selector */}
          <div>
            <p className="mb-2.5 text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Select a product ({pagesInspected})
            </p>
            <div role="tablist" aria-label="Audited products" className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {products.map((product) => {
                const selected = product.id === activeProduct?.id
                const gapsCount = product.structured_gaps?.length ?? 0
                const thumb = safeHttpUrl(product.image_url)
                return (
                  <button
                    key={product.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => {
                      setActiveId(product.id)
                      setTechExpanded(false)
                      setOpenEvidenceKey(null)
                    }}
                    className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-left transition-all ${focusRing} ${
                      selected
                        ? 'border-[#7C3AED] bg-violet-50/60 ring-1 ring-[#7C3AED] dark:border-[#8B5CF6] dark:bg-[#8B5CF6]/15 dark:ring-[#8B5CF6]'
                        : 'border-[#E2E8F0] bg-white hover:bg-[#EEF2F8]/60 dark:border-[#334155] dark:bg-[#1B263A]/60 dark:hover:bg-[#1B263A]'
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {thumb && (
                        <img
                          src={thumb}
                          alt=""
                          className="size-9 shrink-0 rounded-lg border border-[#E2E8F0] object-cover dark:border-[#334155]"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                          {product.product_name}
                        </p>
                        <p className="mt-0.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {product.price != null ? formatINR(product.price) : 'Price not confirmed'}
                        </p>
                      </div>
                    </div>
                    <Badge tone={gapsCount === 0 ? 'emerald' : 'amber'}>
                      {gapsCount === 0 ? 'Ready' : `${gapsCount} missing`}
                    </Badge>
                  </button>
                )
              })}
            </div>
          </div>

          {/* C & D. Selected Product Details + Comparison Table */}
          {activeProduct && (
            <div className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/60 p-5 sm:p-6 dark:border-[#334155] dark:bg-[#101827]/70">
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2E8F0] pb-4 dark:border-[#334155]">
                <div className="flex items-start gap-3">
                  {activeImage && (
                    <img
                      src={activeImage}
                      alt={activeProduct.product_name}
                      className="size-14 shrink-0 rounded-xl border border-[#E2E8F0] object-cover dark:border-[#334155]"
                    />
                  )}
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="text-base font-extrabold text-[#172033] dark:text-[#F8FAFC]">
                        {activeProduct.product_name}
                      </h4>
                      <Badge tone={activeProduct.source_type === 'official' ? 'slate' : 'blue'}>
                        {activeProduct.source_type === 'official' ? 'Official store' : 'Marketplace'}
                      </Badge>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      {activeUrl && (
                        <ExternalLink href={activeUrl} label={`Open ${activeProduct.product_name}`} className="text-xs">
                          {activeUrl.replace(/^https?:\/\//, '').slice(0, 60)}
                        </ExternalLink>
                      )}
                      <span className="inline-flex items-center gap-1">
                        <IconClock className="size-3" />
                        Checked {formatDate(activeProduct.freshness_date)}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Product Completeness Metric */}
                <div className="flex items-center gap-3">
                  <ReadinessRing
                    size="sm"
                    percentage={productCompletenessPct}
                    label={`${productCompletenessPct}%`}
                    tone={missingCount === 0 ? 'emerald' : 'amber'}
                  />
                  <div className="text-xs">
                    <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {verifiedCount} / {comparisonRows.length} verified
                    </p>
                    <p className="text-[#64748B] dark:text-[#94A3B8]">
                      {missingCount} missing in schema
                    </p>
                  </div>
                </div>
              </div>

              <p className="mt-3 text-xs text-[#64748B] dark:text-[#94A3B8]">
                Structured completeness = Verified attributes ({verifiedCount}) ÷ Evaluated attributes ({comparisonRows.length}) × 100 ={' '}
                <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">{productCompletenessPct}%</span>.
                Visible webpage details are compared separately from machine-readable structured data.
              </p>

              {/* Comparison Table */}
              <div className="mt-4 overflow-x-auto rounded-xl border border-[#E2E8F0] bg-white dark:border-[#334155] dark:bg-[#151E30]">
                <table className="w-full border-collapse text-left text-xs sm:text-sm">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] bg-[#EEF2F8]/60 text-xs font-bold tracking-wider text-[#64748B] uppercase dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#94A3B8]">
                      <th className="px-4 py-3">Attribute</th>
                      <th className="px-4 py-3">Visible on webpage</th>
                      <th className="px-4 py-3">Structured data</th>
                      <th className="px-4 py-3 text-right">Details</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                    {comparisonRows.map((row) => {
                      const isRowOpen = openEvidenceKey === row.key
                      return (
                        <tr key={row.key} className="align-top">
                          <td className="px-4 py-3 font-semibold text-[#172033] dark:text-[#F8FAFC]">
                            {row.attribute}
                            {isRowOpen && (
                              <p className="mt-1.5 text-xs font-normal text-[#64748B] dark:text-[#94A3B8]">
                                {row.explanation}
                              </p>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className={`inline-flex items-center gap-1.5 text-xs font-medium ${
                                row.visibleOk
                                  ? 'text-[#059669] dark:text-[#10B981]'
                                  : 'text-[#64748B] dark:text-[#94A3B8]'
                              }`}
                            >
                              {row.visibleOk && <IconCheckCircle className="size-3.5 shrink-0" />}
                              <span>{row.visibleStatus}</span>
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <Badge tone={row.structuredOk ? 'emerald' : 'amber'}>
                              {row.structuredStatus}
                            </Badge>
                          </td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => setOpenEvidenceKey(isRowOpen ? null : row.key)}
                              className={`text-xs font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                            >
                              {isRowOpen ? 'Hide' : 'View evidence'}
                            </button>
                          </td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>

              {/* Expandable technical details */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setTechExpanded((prev) => !prev)}
                  aria-expanded={techExpanded}
                  className={`print-hide inline-flex items-center gap-1 text-xs font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                >
                  <span>{techExpanded ? 'Hide technical extraction details' : 'View technical extraction details'}</span>
                  <IconChevronDown className={`size-3.5 transition-transform ${techExpanded ? 'rotate-180' : ''}`} />
                </button>
                {activeUrl && (
                  <ExternalLink href={activeUrl} label={`Open ${activeProduct.product_name}`} className="text-xs">
                    Open product page
                  </ExternalLink>
                )}
              </div>

              {techExpanded && (
                <div className="mt-3 grid gap-3 rounded-xl border border-[#E2E8F0] bg-white p-4 text-xs sm:grid-cols-3 dark:border-[#334155] dark:bg-[#151E30]">
                  <div>
                    <p className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Evidence method</p>
                    <p className="mt-0.5 font-mono font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {activeProduct.evidence_method || 'jsonld'}
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Extraction confidence</p>
                    <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">
                      {Math.round((activeProduct.confidence ?? 0) * 100)}%
                    </p>
                  </div>
                  <div>
                    <p className="font-semibold text-[#64748B] dark:text-[#94A3B8]">On-page facts</p>
                    <p className="mt-0.5 text-[#172033] dark:text-[#F8FAFC]">
                      {summarizeProduct(activeProduct).foundFacts.map((f) => `${f.label}: ${f.value}`).join(' · ') || 'None'}
                    </p>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
