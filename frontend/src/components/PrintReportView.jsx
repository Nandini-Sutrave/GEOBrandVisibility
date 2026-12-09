import { formatDateTime } from '../format.js'

const PRINT_TONE = {
  emerald: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  amber: 'border-amber-300 bg-amber-50 text-amber-800',
  rose: 'border-rose-300 bg-rose-50 text-rose-800',
  slate: 'border-slate-300 bg-slate-100 text-slate-700',
}

function PrintBadge({ tone = 'slate', children }) {
  return (
    <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-bold ${PRINT_TONE[tone] ?? PRINT_TONE.slate}`}>
      {children}
    </span>
  )
}

export default function PrintReportView({ report }) {
  if (!report) return null
  const { summary, whyLosing, whatToFix, siteAndCatalog, appendix } = report

  return (
    <div className="print-only space-y-6 text-[#172033]">
      {/* PAGE 1: SUMMARY */}
      <section className="print-page-break space-y-5 pt-4">
        <div className="border-b-2 border-[#7C3AED] pb-3">
          <p className="text-[11px] font-extrabold tracking-widest text-[#7C3AED] uppercase">
            GEO Insights · Page 1 · Summary
          </p>
          <h1 className="mt-1 text-3xl font-extrabold text-[#172033]">
            {summary.brandName} · {summary.category}
          </h1>
          <p className="mt-1 text-xs text-[#64748B]">
            Audit date: {formatDateTime(summary.auditDate)} · Test mode: <strong>{summary.testMode}</strong>
          </p>
        </div>

        {/* One-line verdict */}
        <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-4">
          <p className="text-xs font-bold tracking-wider text-[#64748B] uppercase">Overall Verdict</p>
          <div className="mt-1 flex items-center justify-between gap-2">
            <p className="text-xl font-extrabold text-[#172033]">{summary.verdictText}</p>
            <PrintBadge tone={summary.verdictTone}>{summary.testMode}</PrintBadge>
          </div>
        </div>

        {/* Mentions by Intent */}
        {summary.mentionsByIntent.length > 0 && (
          <div>
            <h2 className="text-sm font-extrabold text-[#172033]">Mentions by Intent</h2>
            <div className="mt-2 grid grid-cols-3 gap-2.5 text-xs">
                {summary.mentionsByIntent.map((row) => (
                  <div key={row.type} className="rounded-lg border border-[#E2E8F0] p-2.5">
                    <p className="font-semibold text-[#64748B]">{row.label}</p>
                    <p className="mt-1 whitespace-nowrap font-extrabold text-[#172033]">{row.countPct}</p>
                  </div>
                ))}
            </div>
          </div>
        )}

        {/* Competitors Named */}
        {summary.competitorsNamed.length > 0 && (
          <div>
            <h2 className="text-sm font-extrabold text-[#172033]">Competitors Named</h2>
            <table className="mt-2 w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[#E2E8F0] bg-[#F4F6FB] text-[#64748B] uppercase">
                  <th className="p-2">Competitor</th>
                  <th className="p-2">Mentions</th>
                  <th className="p-2">Typical Position</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {summary.competitorsNamed.map((comp) => (
                  <tr key={comp.name}>
                    <td className="p-2 font-bold">{comp.name}</td>
                    <td className="p-2 whitespace-nowrap tabular-nums">{comp.countPct}</td>
                    <td className="p-2 whitespace-nowrap">{comp.rankText}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {/* Top 3 Actions Preview */}
        {summary.top3Actions.length > 0 && (
          <div>
            <h2 className="text-sm font-extrabold text-[#172033]">Top 3 Actions</h2>
            <ol className="mt-2 space-y-2 text-xs">
              {summary.top3Actions.map((act) => (
                <li key={act.id} className="rounded-lg border border-[#E2E8F0] p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-bold">#{act.priority}. {act.headline}</span>
                    <PrintBadge tone={act.tone}>Confidence {act.confidenceText} · {act.effort}</PrintBadge>
                  </div>
                  <p className="mt-1 text-[#64748B]">{act.likelyCause}</p>
                </li>
              ))}
            </ol>
          </div>
        )}

        {/* Always-on unmeasured notice */}
        <div className="rounded-xl border border-slate-300 bg-slate-100 p-3 text-xs text-slate-800">
          <strong>What wasn’t measured:</strong> {summary.unmeasuredNote}
        </div>
      </section>

      {/* PAGE 2: WHY YOU'RE LOSING */}
      {whyLosing.length > 0 && (
        <section className="print-page-break space-y-4 pt-4">
          <div className="border-b border-[#E2E8F0] pb-2">
            <p className="text-[11px] font-extrabold tracking-widest text-[#7C3AED] uppercase">
              Page 2 · Why You’re Losing
            </p>
            <h2 className="text-xl font-extrabold text-[#172033]">Performance and Omission Reasons by Intent</h2>
          </div>

          <table className="w-full table-fixed border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F4F6FB] font-bold text-[#64748B] uppercase">
                <th className="w-[16%] p-2">Intent</th>
                <th className="w-[15%] p-2">Your result</th>
                <th className="w-[18%] p-2">Who wins</th>
                <th className="w-[36%] p-2">Why, as the AI stated it</th>
                <th className="w-[15%] p-2">Your page</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {whyLosing.map((row) => (
                <tr key={row.type} className="print-break-avoid">
                  <td className="p-2 font-bold">{row.label}</td>
                  <td className="p-2 whitespace-nowrap">
                    <PrintBadge tone={row.resultTone}>{row.yourResult}</PrintBadge>
                  </td>
                  <td className="p-2">{row.whoWins}</td>
                  <td className="p-2 text-[#475569]">{row.whyAiStated}</td>
                  <td className="p-2">
                    <PrintBadge tone={row.pageStatusTone}>{row.yourPageStatus}</PrintBadge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {/* PAGE 3: WHAT TO FIX (ALL EVIDENCE-GROUNDED FIXES EXPANDED) */}
      {whatToFix.length > 0 && (
        <section className="print-page-break space-y-4 pt-4">
          <div className="border-b border-[#E2E8F0] pb-2">
            <p className="text-[11px] font-extrabold tracking-widest text-[#7C3AED] uppercase">
              Page 3 · What to Fix
            </p>
            <h2 className="text-xl font-extrabold text-[#172033]">Priority Fix Cards (Full Evidence & Comparisons)</h2>
          </div>

          <ol className="space-y-4">
            {whatToFix.map((fix) => (
              <li key={fix.id} className="print-break-avoid space-y-2.5 rounded-xl border border-[#E2E8F0] p-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-extrabold">
                    Priority #{fix.priority}: {fix.headline}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <PrintBadge tone={fix.tone}>{fix.severity || 'Medium'} severity</PrintBadge>
                    {fix.angleLabel && <PrintBadge tone="slate">{fix.angleLabel}</PrintBadge>}
                    <PrintBadge tone="emerald">Confidence: {fix.confidenceText}</PrintBadge>
                    <PrintBadge tone="slate">Effort: {fix.effort}</PrintBadge>
                  </div>
                </div>

                <p>
                  {fix.lostQuestion ? (
                    <><strong>Lost question:</strong> “{fix.lostQuestion}”</>
                  ) : (
                    <><strong>Target scope:</strong> {fix.targetScope || 'Inspected store evidence'}</>
                  )}
                </p>

                <div className="grid grid-cols-2 gap-3 rounded-lg border border-[#E2E8F0] bg-[#F4F6FB] p-2.5">
                  <div>
                    <p className="text-[10px] font-bold text-[#D97706] uppercase">Winner’s reason</p>
                    <p className="mt-0.5">{fix.winnerReason}</p>
                  </div>
                  <div>
                    <p className="text-[10px] font-bold text-[#64748B] uppercase">Your page quote</p>
                    <p className="mt-0.5">{fix.yourPageQuote}</p>
                  </div>
                </div>

                <p><strong>Likely cause:</strong> {fix.likelyCause}</p>
                <p><strong>Suggested change:</strong> {fix.suggestedChange}</p>

                {fix.affectedProducts.length > 0 && (
                  <p>
                    <strong>Affected products ({fix.affectedCount}):</strong>{' '}
                    {fix.affectedProducts.slice(0, 4).join(', ')}
                    {fix.affectedCount > 4 ? ` (+${fix.affectedCount - 4} more)` : ''}
                  </p>
                )}

                <p className="text-[#D97706]"><strong>Trade-off:</strong> {fix.tradeOff}</p>

                <p>
                  <strong>How to re-test:</strong> {fix.howToRetest}
                  {' '}({fix.replayCount > 0 ? `Replayed ${fix.replayCount} ${fix.replayCount === 1 ? 'time' : 'times'}` : 'Not replayed yet'})
                </p>
              </li>
            ))}
          </ol>
        </section>
      )}

      {/* PAGE 4: SITE AND CATALOG CHECK */}
      <section className="print-page-break space-y-4 pt-4">
        <div className="border-b border-[#E2E8F0] pb-2">
          <p className="text-[11px] font-extrabold tracking-widest text-[#7C3AED] uppercase">
            Page 4 · Site and Catalog Check
          </p>
          <h2 className="text-xl font-extrabold text-[#172033]">Store Pages, Facts, Catalog Gaps, and Wins</h2>
        </div>

        <p className="text-xs text-[#475569]">{siteAndCatalog.coverageText}</p>

        {siteAndCatalog.products.length > 0 && (
          <div className="space-y-3">
            {siteAndCatalog.products.map((prod) => (
              <div key={prod.id} className="print-break-avoid rounded-xl border border-[#E2E8F0] p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-extrabold">{prod.title}</p>
                    <p className="text-[#64748B]">{prod.pageRoleLabel} · {prod.priceText} · {prod.priceBandText}</p>
                  </div>
                </div>
                {(prod.highlightedFacts?.length > 0 || prod.notFoundSummary) && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {(prod.highlightedFacts ?? []).map((fact, idx) => (
                      <PrintBadge key={`${fact.label}-${idx}`} tone={fact.tone}>
                        {fact.label}: {fact.stateLabel}
                      </PrintBadge>
                    ))}
                    {prod.notFoundSummary && (
                      <PrintBadge tone="rose">{prod.notFoundSummary}</PrintBadge>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {siteAndCatalog.catalogGaps.length > 0 && (
          <div className="rounded-xl border border-rose-300 bg-rose-50/50 p-3 text-xs">
            <p className="font-extrabold text-rose-800">Catalog Gaps ({siteAndCatalog.catalogGaps.length})</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {siteAndCatalog.catalogGaps.map((gap, i) => (
                <li key={i}><strong>“{gap.queryText}”:</strong> {gap.reason}</li>
              ))}
            </ul>
          </div>
        )}

        {siteAndCatalog.winsToProtect.length > 0 && (
          <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-3 text-xs">
            <p className="font-extrabold text-emerald-800">Wins to Protect ({siteAndCatalog.winsToProtect.length})</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {siteAndCatalog.winsToProtect.map((win, i) => (
                <li key={i}><strong>{win.label}:</strong> {win.detail}</li>
              ))}
            </ul>
          </div>
        )}
      </section>

      {/* APPENDIX */}
      <section className="print-page-break space-y-4 pt-4">
        <div className="border-b border-[#E2E8F0] pb-2">
          <p className="text-[11px] font-extrabold tracking-widest text-[#7C3AED] uppercase">
            Appendix
          </p>
          <h2 className="text-xl font-extrabold text-[#172033]">Full Question Log, Run Metadata & Limitations</h2>
        </div>

        <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] p-3 text-xs">
          <p><strong>Model:</strong> {appendix.runMetadata.modelName}</p>
          <p className="mt-0.5"><strong>Run counts:</strong> {appendix.runMetadata.runCountSummary}</p>
          <p className="mt-0.5"><strong>Audit date:</strong> {formatDateTime(appendix.runMetadata.auditDate)}</p>
        </div>

        {appendix.allQuestions.length > 0 && (
          <table className="w-full table-fixed border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#E2E8F0] bg-[#F4F6FB] font-bold text-[#64748B] uppercase">
                <th className="w-[34%] p-2">Question tested</th>
                <th className="w-[14%] p-2">Result</th>
                <th className="w-[18%] p-2">Competitors</th>
                <th className="w-[34%] p-2">Stated reason</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E2E8F0]">
              {appendix.allQuestions.map((q) => (
                <tr key={q.id} className="print-break-avoid">
                  <td className="p-2 font-medium">{q.queryText}</td>
                  <td className="p-2">
                    <PrintBadge tone={q.tone}>{q.statusLabel}{q.rankText !== '—' ? ` (${q.rankText})` : ''}</PrintBadge>
                  </td>
                  <td className="p-2 text-[#64748B]">{q.competitors}</td>
                  <td className="p-2 text-[#475569]">{q.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}

        {appendix.failuresAndSkips.length > 0 && (
          <div className="rounded-xl border border-amber-300 bg-amber-50/50 p-3 text-xs">
            <p className="font-extrabold text-amber-800">Failures & Skips</p>
            <ul className="mt-1 list-disc space-y-1 pl-4">
              {appendix.failuresAndSkips.map((msg, idx) => (
                <li key={idx}>{msg}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="rounded-xl border border-[#E2E8F0] p-3 text-xs text-[#64748B]">
          <p className="font-extrabold text-[#172033]">Limitations</p>
          <ul className="mt-1 list-disc space-y-1 pl-4">
            {appendix.limitations.map((lim, idx) => (
              <li key={idx}>{lim}</li>
            ))}
          </ul>
        </div>
      </section>
    </div>
  )
}
