import { useEffect } from 'react'
import { formatINR, safeHttpUrl } from '../format.js'
import { summarizeProduct } from '../lib/insights.js'
import { Badge, ExternalLink, focusRing, secondaryButton } from './ui.jsx'

function HighlightBrandText({ text, brand }) {
  if (!text || !brand) return <>{text}</>
  const escaped = brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const regex = new RegExp(`(${escaped})`, 'gi')
  const parts = String(text).split(regex)
  return (
    <>
      {parts.map((part, i) =>
        part.toLowerCase() === brand.toLowerCase() ? (
          <mark
            key={i}
            className="rounded bg-violet-100 px-1 font-semibold text-[#7C3AED] dark:bg-[#8B5CF6]/25 dark:text-[#C4B5FD]"
          >
            {part}
          </mark>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  )
}

export default function EvidenceDrawer({ finding, brand, onClose }) {
  useEffect(() => {
    if (!finding) return undefined
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [finding, onClose])

  if (!finding) return null

  const products = finding.affectedProducts ?? []
  const visibilityRecords = finding.visibilityEvidence ?? []

  return (
    <div
      className="print-hide fixed inset-0 z-50 flex justify-end bg-slate-950/60 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label={`Evidence for ${finding.title}`}
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-2xl flex-col border-l border-[#E2E8F0] bg-white shadow-2xl dark:border-[#334155] dark:bg-[#151E30]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <header className="flex items-start justify-between gap-4 border-b border-[#E2E8F0] bg-[#EEF2F8]/60 px-6 py-5 dark:border-[#334155] dark:bg-[#101827]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={finding.tone}>{finding.severity} priority</Badge>
              <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                Verified Audit Evidence
              </span>
            </div>
            <h3 className="mt-2 text-lg font-extrabold text-[#172033] dark:text-[#F8FAFC]">
              {finding.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`${secondaryButton} px-3 py-1.5 text-xs ${focusRing}`}
          >
            Close
          </button>
        </header>

        {/* Drawer Body */}
        <div className="flex-1 space-y-6 overflow-y-auto p-6">
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-4 text-sm dark:border-[#334155] dark:bg-[#101827]">
            <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">Detection explanation</p>
            <p className="mt-1 text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              {finding.explanation}
            </p>
          </div>

          {/* Website Product Evidence */}
          {products.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                Affected Product Pages ({products.length})
              </h4>
              <ul className="space-y-3">
                {products.map((product) => {
                  const url = safeHttpUrl(product.source_url)
                  const { foundFacts, attentionItems } = summarizeProduct(product)
                  return (
                    <li
                      key={product.id}
                      className="rounded-2xl border border-[#E2E8F0] bg-white p-4 text-xs dark:border-[#334155] dark:bg-[#1B263A]/60"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <p className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                            {product.product_name}
                          </p>
                          {product.price != null && (
                            <p className="mt-0.5 font-semibold text-[#64748B] dark:text-[#94A3B8]">
                              {formatINR(product.price)}
                            </p>
                          )}
                        </div>
                        {url && (
                          <ExternalLink href={url} label={`Open ${product.product_name}`} className="text-xs">
                            Source URL
                          </ExternalLink>
                        )}
                      </div>

                      <div className="mt-3 grid gap-3 border-t border-[#E2E8F0] pt-3 sm:grid-cols-2 dark:border-[#334155]">
                        <div>
                          <p className="font-bold text-[#64748B] dark:text-[#94A3B8]">
                            Extracted product info
                          </p>
                          <p className="mt-1 text-[#172033] dark:text-[#F8FAFC]">
                            {foundFacts.length > 0
                              ? foundFacts.map((f) => `${f.label}: ${f.value}`).join(' · ')
                              : 'No page facts extracted'}
                          </p>
                          <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                            Detection method: <span className="font-mono">{product.evidence_method || 'jsonld'}</span>
                          </p>
                        </div>
                        <div>
                          <p className="font-bold text-[#D97706] dark:text-amber-300">
                            Missing structured attributes
                          </p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {attentionItems.map((chip) => (
                              <Badge key={chip} tone="amber">{chip}</Badge>
                            ))}
                          </div>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          )}

          {/* AI Visibility Evidence */}
          {visibilityRecords.length > 0 && (
            <div className="space-y-3">
              <h4 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                AI Visibility Evidence ({visibilityRecords.length})
              </h4>
              <ul className="space-y-3">
                {visibilityRecords.map((rec) => {
                  const cites = (rec.cited_urls ?? []).map(safeHttpUrl).filter(Boolean)
                  return (
                    <li
                      key={rec.id}
                      className="rounded-2xl border border-[#E2E8F0] bg-white p-4 text-xs dark:border-[#334155] dark:bg-[#1B263A]/60"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          Provider: {rec.evaluator}
                        </span>
                        <div className="flex gap-1.5">
                          <Badge tone={rec.brand_mentioned ? 'emerald' : 'rose'}>
                            {rec.brand_mentioned ? 'Target mentioned' : 'Target omitted'}
                          </Badge>
                          {rec.serp_rank != null && <Badge tone="violet">Position #{rec.serp_rank}</Badge>}
                        </div>
                      </div>
                      {rec.query_text && (
                        <p className="mt-2 text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                          “{rec.query_text}”
                        </p>
                      )}
                      <p className="mt-2 leading-relaxed text-[#172033]/90 dark:text-slate-200">
                        <HighlightBrandText text={rec.llm_output_snippet} brand={brand} />
                      </p>
                      {(rec.competitors_mentioned ?? []).length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1">
                          <span className="font-semibold text-[#64748B] dark:text-[#94A3B8]">Competitors:</span>
                          {rec.competitors_mentioned.map((c) => (
                            <Badge key={c} tone="slate">{c}</Badge>
                          ))}
                        </div>
                      )}
                      {cites.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-2">
                          {cites.map((u) => (
                            <ExternalLink key={u} href={u} label={`Citation ${u}`} className="text-xs">
                              {u.replace(/^https?:\/\//, '').slice(0, 45)}
                            </ExternalLink>
                          ))}
                        </div>
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
