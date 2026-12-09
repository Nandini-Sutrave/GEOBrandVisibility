import { useState } from 'react'
import { IconAlert, IconCheckCircle } from './Icons.jsx'
import { Badge, Card, EmptyState, secondaryButton } from './ui.jsx'

export default function KeyFindingsSection({
  findings,
  totalProducts,
  onInspectEvidence,
}) {
  const [expandedKey, setExpandedKey] = useState(null)

  return (
    <Card
      id="section-findings"
      title="Findings & Evidence"
      description="Grouped issues detected during your website audit with verifiable supporting evidence."
      aside={
        findings.length > 0 && (
          <Badge tone="amber">
            {findings.length} unique {findings.length === 1 ? 'finding' : 'findings'}
          </Badge>
        )
      }
    >
      {findings.length === 0 ? (
        <EmptyState title="No structured-data issues detected">
          {totalProducts > 0
            ? 'Every checked product page exposed complete, verified structured facts for AI shopping assistants.'
            : 'No matching product pages were confirmed in this run to audit for structured-data issues.'}
        </EmptyState>
      ) : (
        <div className="grid gap-4 p-6 sm:p-7 md:grid-cols-2">
          {findings.map((finding) => {
            const open = expandedKey === finding.key
            return (
              <article
                key={finding.key}
                className="print-break-avoid flex flex-col rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/60 p-5 transition-colors hover:bg-white dark:border-[#334155] dark:bg-[#101827]/70 dark:hover:bg-[#1B263A]/60"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className={`flex size-8 shrink-0 items-center justify-center rounded-xl ${
                        finding.tone === 'rose'
                          ? 'bg-rose-50 text-[#DC2626] dark:bg-[#EF4444]/15 dark:text-rose-300'
                          : 'bg-amber-50 text-[#D97706] dark:bg-[#F59E0B]/15 dark:text-amber-300'
                      }`}
                    >
                      <IconAlert className="size-4" />
                    </span>
                    <div>
                      <h3 className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                        {finding.title}
                      </h3>
                      <p className="text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">
                        Affects {finding.affectedCount} of {totalProducts || finding.affectedCount}{' '}
                        {(totalProducts || finding.affectedCount) === 1 ? 'product' : 'products'}
                      </p>
                    </div>
                  </div>
                  <Badge tone={finding.tone}>{finding.severity}</Badge>
                </div>

                <div className="mt-4 space-y-2.5 rounded-xl border border-[#E2E8F0] bg-white p-3.5 text-xs dark:border-[#334155] dark:bg-[#151E30]">
                  <div>
                    <p className="font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                      What was detected
                    </p>
                    <p className="mt-1 leading-relaxed text-[#172033] dark:text-slate-200">
                      {finding.explanation}
                    </p>
                  </div>
                  <div className="border-t border-[#E2E8F0] pt-2.5 dark:border-[#334155]">
                    <p className="font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                      Why it matters
                    </p>
                    <p className="mt-1 leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                      {finding.whyItMatters}
                    </p>
                  </div>
                  <div className="flex items-start gap-2 border-t border-[#E2E8F0] pt-2.5 dark:border-[#334155]">
                    <IconCheckCircle className="mt-0.5 size-3.5 shrink-0 text-[#059669] dark:text-[#10B981]" />
                    <p className="font-medium leading-relaxed text-[#172033] dark:text-[#F8FAFC]">
                      <span className="font-bold">Recommended correction:</span> {finding.solution}
                    </p>
                  </div>
                </div>

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-4">
                  <button
                    type="button"
                    onClick={() => setExpandedKey(open ? null : finding.key)}
                    aria-expanded={open}
                    className="print-hide text-xs font-semibold text-[#64748B] hover:text-[#172033] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]"
                  >
                    {open ? 'Hide affected list' : `Affected products (${finding.affectedProducts.length})`}
                  </button>

                  <button
                    type="button"
                    onClick={() => onInspectEvidence(finding)}
                    className={`${secondaryButton} print-hide px-3 py-1.5 text-xs`}
                  >
                    View Evidence
                  </button>
                </div>

                {open && finding.affectedProducts.length > 0 && (
                  <ul className="mt-3 flex flex-wrap gap-1.5 border-t border-[#E2E8F0] pt-3 dark:border-[#334155]">
                    {finding.affectedProducts.map((p) => (
                      <li key={p.id}>
                        <Badge tone="slate">{p.product_name}</Badge>
                      </li>
                    ))}
                  </ul>
                )}
              </article>
            )
          })}
        </div>
      )}
    </Card>
  )
}
