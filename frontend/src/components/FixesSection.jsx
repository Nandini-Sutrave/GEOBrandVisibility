import { useState } from 'react'
import { replayFix } from '../api.js'
import { IconCheckCircle, IconChevronDown, IconCopy, IconRefresh } from './Icons.jsx'
import { Badge, Card, EmptyState, focusRing, primaryButton, secondaryButton } from './ui.jsx'

function CopyPatchButton({ patch }) {
  const [copied, setCopied] = useState(false)

  async function handleCopy() {
    try {
      await navigator.clipboard?.writeText(patch)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      className={`inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-semibold text-slate-100 hover:bg-slate-700 ${focusRing}`}
    >
      <IconCopy className="size-3" />
      {copied ? 'Copied snippet' : 'Copy snippet'}
    </button>
  )
}

export default function FixesSection({
  investigationId = null,
  whatToFix = [],
  onReplayUpdate = null,
  onRerunAudit = null,
}) {
  const [expandedIds, setExpandedIds] = useState(() => new Set())
  const [replayState, setReplayState] = useState({})

  const cards = whatToFix

  function toggleDetails(id) {
    setExpandedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  async function handleReplay(item) {
    if (!investigationId) return
    const prevCount = replayState[item.id]?.count ?? 0
    setReplayState((prev) => ({
      ...prev,
      [item.id]: { loading: true, data: prev[item.id]?.data ?? null, error: null, count: prevCount },
    }))
    try {
      const result = await replayFix(investigationId, item.rootCause || null)
      const nextEntry = { loading: false, data: result, error: null, count: prevCount + 1 }
      setReplayState((prev) => ({ ...prev, [item.id]: nextEntry }))
      onReplayUpdate?.(item.id, nextEntry)
    } catch (err) {
      setReplayState((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          data: prev[item.id]?.data ?? null,
          error: err?.message || 'Replay check could not be completed.',
          count: prevCount,
        },
      }))
    }
  }

  return (
    <Card
      id="section-what-to-fix"
      title="What to Fix"
      description="Prioritized changes to capture lost shopper questions — click any fix to inspect comparison quotes, trade-offs, and replay."
      aside={
        cards.length > 0 && (
          <Badge tone="slate">
            {cards.length} prioritized {cards.length === 1 ? 'fix' : 'fixes'}
          </Badge>
        )
      }
    >
      {cards.length === 0 ? (
        <div className="p-6">
          <EmptyState title="No priority fixes required">
            All checked intents and inspected product pages met the tested criteria in this run.
          </EmptyState>
        </div>
      ) : (
        <div className="space-y-5 p-6 sm:p-7">
          <ol className="space-y-4">
            {cards.map((item) => {
              const isExpanded = expandedIds.has(item.id)
              const localReplay = replayState[item.id]
              const replayData = localReplay?.data ?? item.replayData
              const replayCount = localReplay?.count ?? item.replayCount ?? 0
              const replayLoading = Boolean(localReplay?.loading)
              const replayError = localReplay?.error

              return (
                <li
                  key={item.id}
                  className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#334155] dark:bg-[#1B263A]/50"
                >
                  {/* Header: Priority, Headline, Confidence, Effort */}
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <span
                        className={`inline-flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                          item.priority === 1
                            ? 'bg-rose-600 text-white dark:bg-[#EF4444]'
                            : 'bg-[#EEF2F8] text-[#172033] dark:bg-[#0B1020] dark:text-[#F8FAFC]'
                        }`}
                      >
                        P{item.priority}
                      </span>
                      <div>
                        <h3 className="text-base font-extrabold text-[#172033] dark:text-[#F8FAFC]">
                          {item.headline}
                        </h3>
                        <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {item.lostQuestion ? (
                            <>
                              <strong className="text-[#172033] dark:text-[#F8FAFC]">Lost question:</strong> “{item.lostQuestion}”
                            </>
                          ) : (
                            <>
                              <strong className="text-[#172033] dark:text-[#F8FAFC]">Target scope:</strong> {item.targetScope || 'Inspected store evidence'}
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone={item.tone}>{item.severity || 'Medium'} severity</Badge>
                      {item.angleLabel && <Badge tone="slate">{item.angleLabel}</Badge>}
                      <Badge tone="emerald">Confidence: {item.confidenceText}</Badge>
                      <Badge tone="slate">Effort: {item.effort}</Badge>
                    </div>
                  </div>

                  {/* Suggested Change (concise & scannable) */}
                  <div className="mt-4 rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/80 p-3.5 text-xs dark:border-[#334155] dark:bg-[#101827]">
                    <p className="flex items-start gap-1.5 leading-relaxed text-[#172033] dark:text-[#F8FAFC]">
                      <IconCheckCircle className="mt-0.5 size-3.5 shrink-0 text-[#059669] dark:text-[#10B981]" />
                      <span>
                        <strong>Suggested change: </strong>
                        {item.suggestedChange}
                      </span>
                    </p>
                    {item.affectedProducts?.length > 0 && (
                      <p className="mt-2 border-t border-[#E2E8F0] pt-2 text-[#64748B] dark:border-[#334155] dark:text-[#94A3B8]">
                        <strong className="text-[#172033] dark:text-[#F8FAFC]">
                          Affected ({item.affectedCount}):{' '}
                        </strong>
                        {item.affectedProducts.slice(0, 4).join(', ')}
                        {item.affectedCount > 4 ? ` (+${item.affectedCount - 4} more)` : ''}
                      </p>
                    )}
                  </div>

                  {/* Progressive Disclosure: Likely cause, side-by-side quotes, trade-off & re-test */}
                  {isExpanded && (
                    <div className="mt-4 space-y-3 border-t border-[#E2E8F0] pt-4 text-xs dark:border-[#334155]">
                      <p className="leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
                        <strong className="text-[#172033] dark:text-[#F8FAFC]">Likely cause: </strong>
                        {item.likelyCause}
                      </p>
                      <div className="grid gap-3 md:grid-cols-2">
                        <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-3 dark:border-amber-900/40 dark:bg-amber-950/20">
                          <p className="text-[11px] font-bold tracking-wider text-[#D97706] uppercase dark:text-amber-300">
                            Winner’s reason (AI answer)
                          </p>
                          <p className="mt-1 leading-relaxed text-[#172033] dark:text-[#F8FAFC]">
                            {item.winnerReason}
                          </p>
                        </div>
                        <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 dark:border-[#334155] dark:bg-[#0B1020]">
                          <p className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                            Your page quote
                          </p>
                          <p className="mt-1 leading-relaxed text-[#172033] dark:text-[#F8FAFC]">
                            {item.yourPageQuote}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-start gap-2 rounded-xl border border-amber-200 bg-amber-50/40 px-3.5 py-2.5 dark:border-amber-900/40 dark:bg-amber-950/15">
                        <Badge tone="amber">Trade-off</Badge>
                        <p className="flex-1 text-[#64748B] dark:text-[#CBD5E1]">{item.tradeOff}</p>
                      </div>

                      <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-3.5 dark:border-[#334155] dark:bg-[#0B1020]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="font-bold text-[#172033] dark:text-[#F8FAFC]">How to re-test</p>
                          <Badge tone={replayCount > 0 ? 'emerald' : 'slate'}>
                            Replayed {replayCount} {replayCount === 1 ? 'time' : 'times'}
                          </Badge>
                        </div>
                        <p className="mt-1 text-[#64748B] dark:text-[#94A3B8]">{item.howToRetest}</p>
                      </div>

                      {item.jsonldSnippet && (
                        <div className="overflow-hidden rounded-xl border border-[#334155] bg-[#0B1020] text-[#F8FAFC]">
                          <div className="flex items-center justify-between border-b border-[#334155] px-3 py-2">
                            <span className="text-[11px] font-semibold text-slate-300">
                              Structured product data snippet (optional reference)
                            </span>
                            <CopyPatchButton patch={item.jsonldSnippet} />
                          </div>
                          <pre className="max-h-44 overflow-auto p-3 text-[11px] leading-relaxed">
                            <code>{item.jsonldSnippet}</code>
                          </pre>
                        </div>
                      )}
                    </div>
                  )}

                  {replayData && (
                    <div className="mt-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs dark:border-emerald-900/40 dark:bg-emerald-950/20">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Badge tone="emerald">Replay Simulation · {replayCount} run{replayCount === 1 ? '' : 's'}</Badge>
                        <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                          Supported questions: {replayData.before_supported_queries} → {replayData.after_supported_queries} of {replayData.total_queries}
                        </span>
                      </div>
                      <p className="mt-1 text-[#64748B] dark:text-[#CBD5E1]">
                        Simulation check (does not call live AI search): {replayData.resolved_causes?.length > 0 ? `clears ${replayData.resolved_causes.join(', ')}` : 'no additional issue cleared'}.
                      </p>
                    </div>
                  )}
                  {replayError && (
                    <p className="mt-2 text-xs text-[#DC2626] dark:text-[#EF4444]">{replayError}</p>
                  )}

                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3 dark:border-[#334155]">
                    <div className="flex flex-wrap items-center gap-3">
                      <button
                        type="button"
                        onClick={() => toggleDetails(item.id)}
                        aria-expanded={isExpanded}
                        className={`inline-flex items-center gap-1 text-xs font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                      >
                        <span>{isExpanded ? 'Hide comparison & proof' : 'View comparison, trade-off & re-test'}</span>
                        <IconChevronDown className={`size-3.5 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                      </button>

                      {investigationId && (
                        <button
                          type="button"
                          disabled={replayLoading}
                          onClick={() => handleReplay(item)}
                          className={`rounded-lg border border-[#E2E8F0] bg-[#F4F6FB] px-2.5 py-1 text-[11px] font-semibold text-[#172033] hover:bg-[#EEF2F8] disabled:opacity-50 dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC] ${focusRing}`}
                        >
                          {replayLoading ? 'Simulating…' : `Run Replay Check${replayCount > 0 ? ` (${replayCount})` : ''}`}
                        </button>
                      )}
                    </div>
                  </div>
                </li>
              )
            })}
          </ol>

          {onRerunAudit && (
            <div className="print-hide flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB] px-5 py-4 dark:border-[#334155] dark:bg-[#101827]">
              <div>
                <p className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  Ready to verify changes live?
                </p>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  After updating your store pages, re-run this audit to measure any change in AI answers.
                </p>
              </div>
              <button type="button" onClick={onRerunAudit} className={primaryButton}>
                <IconRefresh className="size-4" />
                Re-run Audit
              </button>
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
