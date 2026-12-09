import { useMemo, useState } from 'react'
import { formatDateTime, safeHttpUrl } from '../format.js'
import { exportReportMarkdown, printReport } from '../lib/exportReport.js'
import { buildStructuredReport } from '../lib/insights.js'
import FixesSection from './FixesSection.jsx'
import {
  IconCheckCircle,
  IconChevronDown,
  IconClock,
  IconDownload,
  IconFileText,
  IconPrinter,
  IconSearch,
  IconShare,
  IconShield,
  IconSparkles,
} from './Icons.jsx'
import PrintReportView from './PrintReportView.jsx'
import {
  Badge,
  Card,
  EmptyState,
  ExternalLink,
  focusRing,
  primaryButton,
  secondaryButton,
} from './ui.jsx'

const REPORT_STATUS = {
  completed: ['Completed', 'emerald'],
  partial: ['Partial', 'amber'],
  failed: ['Failed', 'rose'],
  running: ['In progress', 'amber'],
  pending: ['Pending', 'slate'],
}

const REPORT_TABS = [
  ['summary', 'Summary'],
  ['why-losing', "Why You're Losing"],
  ['what-to-fix', 'What to Fix'],
  ['site-catalog', 'Site & Catalog'],
  ['appendix', 'Questions & Appendix'],
]

function CatalogProductCard({ prod }) {
  const [expanded, setExpanded] = useState(false)

  return (
    <li className="rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#334155] dark:bg-[#1B263A]/50">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-1.5">
            <Badge tone="slate">{prod.pageRoleLabel}</Badge>
            <Badge tone="slate">{prod.priceBandText}</Badge>
          </div>
          <h3 className="mt-2 text-base font-extrabold text-[#172033] dark:text-[#F8FAFC]">
            {prod.title}
          </h3>
          <p className="mt-0.5 text-xs font-bold text-[#64748B] dark:text-[#94A3B8]">
            {prod.priceText}
          </p>
        </div>
        {prod.sourceUrl && (
          <ExternalLink href={prod.sourceUrl} label={`Open ${prod.title}`} className="shrink-0 text-xs">
            Open page
          </ExternalLink>
        )}
      </div>

      {/* Compact fact summary bar instead of dumping every criterion row upfront */}
      <div className="mt-3.5 flex flex-wrap items-center justify-between gap-2 border-t border-[#E2E8F0] pt-3 text-xs dark:border-[#334155]">
        <div className="flex flex-wrap items-center gap-1.5">
          {prod.visibleCount > 0 && <Badge tone="emerald">{prod.visibleCount} Visible</Badge>}
          {prod.hiddenCount > 0 && <Badge tone="amber">{prod.hiddenCount} Hidden</Badge>}
          {prod.schemaOnlyCount > 0 && <Badge tone="amber">{prod.schemaOnlyCount} Schema-only</Badge>}
          {prod.notFoundCount > 0 && <Badge tone="rose">{prod.notFoundCount} Not found</Badge>}
        </div>

        {prod.facts.length > 0 && (
          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            aria-expanded={expanded}
            className={`inline-flex items-center gap-1 font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
          >
            <span>{expanded ? 'Hide details' : 'Inspect details'}</span>
            <IconChevronDown className={`size-3.5 transition-transform ${expanded ? 'rotate-180' : ''}`} />
          </button>
        )}
      </div>

      {expanded && (prod.highlightedFacts?.length > 0 || prod.notFoundSummary) && (
        <ul className="mt-3 space-y-2 border-t border-[#E2E8F0] pt-3 text-xs dark:border-[#334155]">
          {(prod.highlightedFacts ?? []).map((fact, idx) => (
            <li key={`${fact.label}-${idx}`} className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#172033] dark:text-[#F8FAFC]">{fact.label}</span>
              <Badge tone={fact.tone}>{fact.stateLabel}</Badge>
            </li>
          ))}
          {prod.notFoundSummary && (
            <li className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[#64748B] dark:text-[#94A3B8]">{prod.notFoundSummary}</span>
              <Badge tone="rose">Not found</Badge>
            </li>
          )}
        </ul>
      )}
    </li>
  )
}

export default function ReportView({ data, onRunAgain }) {
  const { investigation, is_stale: isStale } = data

  const [copiedLink, setCopiedLink] = useState(false)
  const [activeTab, setActiveTab] = useState('summary')
  const [replayHistory, setReplayHistory] = useState({})
  const [questionFilter, setQuestionFilter] = useState('all')
  const [questionSearch, setQuestionSearch] = useState('')

  const report = buildStructuredReport(data, replayHistory)
  const { summary, whyLosing, whatToFix, siteAndCatalog, appendix } = report
  const [statusLabel, statusTone] = REPORT_STATUS[investigation.status] ?? ['Unknown', 'slate']

  const filteredQuestions = useMemo(() => {
    const q = questionSearch.trim().toLowerCase()
    return appendix.allQuestions.filter((item) => {
      if (questionFilter === 'appeared' && item.statusLabel !== 'Appeared') return false
      if (questionFilter === 'missed' && item.statusLabel !== 'Missed') return false
      if (questionFilter === 'unmeasured' && item.statusLabel !== 'Not measured') return false
      if (!q) return true
      return `${item.queryText} ${item.intentLabel} ${item.competitors}`.toLowerCase().includes(q)
    })
  }, [appendix.allQuestions, questionFilter, questionSearch])

  const tabCounts = {
    'why-losing': whyLosing.length,
    'what-to-fix': whatToFix.length,
    'site-catalog': siteAndCatalog.pagesChecked,
    appendix: appendix.allQuestions.length,
  }

  const activeIndex = REPORT_TABS.findIndex(([key]) => key === activeTab)
  const prevTab = activeIndex > 0 ? REPORT_TABS[activeIndex - 1] : null
  const nextTab = activeIndex < REPORT_TABS.length - 1 ? REPORT_TABS[activeIndex + 1] : null

  function handleReplayUpdate(fixId, entry) {
    setReplayHistory((prev) => ({ ...prev, [fixId]: entry }))
  }

  async function handleShare() {
    try {
      await navigator.clipboard?.writeText(window.location.href)
      setCopiedLink(true)
      setTimeout(() => setCopiedLink(false), 2200)
    } catch {
      setCopiedLink(false)
    }
  }

  return (
    <>
      <div className="print-hide animate-fade-in-up space-y-6">
        {/* Clean Executive Header (compact, scannable, non-dumped) */}
        <section className="rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs dark:border-[#334155] dark:bg-[#151E30]">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={statusTone}>{statusLabel}</Badge>
                <Badge tone={summary.testMode === 'live search' ? 'emerald' : summary.testMode === 'not measured' ? 'slate' : 'amber'}>
                  Mode: {summary.testMode}
                </Badge>
                <Badge tone={summary.verdictTone}>{summary.verdictText}</Badge>
              </div>
              <h1 className="text-[26px] leading-tight font-extrabold tracking-tight text-[#172033] sm:text-[30px] dark:text-[#F8FAFC]">
                {summary.brandName} · {summary.category}
              </h1>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                {summary.targetUrl && (
                  <ExternalLink href={summary.targetUrl} label="Open audited website" className="text-xs">
                    {summary.targetUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')}
                  </ExternalLink>
                )}
                <span className="inline-flex items-center gap-1">
                  <IconClock className="size-3.5" />
                  {formatDateTime(summary.auditDate)}
                </span>
                <span className="inline-flex items-center gap-1">
                  <IconFileText className="size-3.5" />
                  {siteAndCatalog.pagesChecked} pages checked
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => onRunAgain(investigation)} className={secondaryButton}>
                Run Again
              </button>
              <button type="button" onClick={printReport} className={primaryButton}>
                <IconPrinter className="size-4" />
                Download PDF
              </button>
              <button type="button" onClick={() => exportReportMarkdown(data)} className={secondaryButton}>
                <IconDownload className="size-3.5" />
                Markdown
              </button>
              <button type="button" onClick={handleShare} className={secondaryButton}>
                <IconShare className="size-3.5" />
                {copiedLink ? 'Copied' : 'Share'}
              </button>
            </div>
          </div>

          {(investigation.status === 'failed' || isStale) && (
            <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-[#DC2626] dark:border-[#EF4444]/30 dark:bg-[#EF4444]/10 dark:text-rose-200">
              {investigation.status === 'failed'
                ? 'This audit stopped before finishing. Partial findings captured before it stopped are shown below.'
                : 'This audit took longer than expected and did not finish cleanly. Consider running a fresh audit.'}
            </div>
          )}
        </section>

        {/* Clean 5-Tab Navigation Bar (shows ONE clean view at a time — never dumped) */}
        <nav
          role="tablist"
          aria-label="Report sections"
          className="sticky top-[62px] z-20 flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-[#E2E8F0] bg-white/95 p-2 shadow-xs backdrop-blur-lg dark:border-[#334155] dark:bg-[#151E30]/95"
        >
          {REPORT_TABS.map(([key, label]) => {
            const isActive = activeTab === key
            const count = tabCounts[key]
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(key)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold whitespace-nowrap transition-colors ${focusRing} ${
                  isActive
                    ? 'bg-[#7C3AED] text-white shadow-2xs dark:bg-[#8B5CF6]'
                    : 'text-[#64748B] hover:bg-[#EEF2F8] hover:text-[#172033] dark:text-[#94A3B8] dark:hover:bg-[#1B263A] dark:hover:text-[#F8FAFC]'
                }`}
              >
                <span>{label}</span>
                {typeof count === 'number' && count > 0 && (
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold ${
                      isActive
                        ? 'bg-white/20 text-white'
                        : 'bg-[#EEF2F8] text-[#475569] dark:bg-[#0B1020] dark:text-[#94A3B8]'
                    }`}
                  >
                    {count}
                  </span>
                )}
              </button>
            )
          })}
        </nav>

        {/* TAB 1: SUMMARY */}
        {activeTab === 'summary' && (
          <Card
            id="section-summary"
            title="Executive Summary"
            description="Overall brand visibility across unbranded shopper queries, competing brands named, and your top prioritized fixes."
          >
            <div className="space-y-6 p-6 sm:p-7">
              {/* Verdict Card */}
              <div
                className={`rounded-2xl border p-5 ${
                  summary.verdictTone === 'emerald'
                    ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900/40 dark:bg-emerald-950/20'
                    : summary.verdictTone === 'amber'
                      ? 'border-amber-200 bg-amber-50/50 dark:border-amber-900/40 dark:bg-amber-950/20'
                      : summary.verdictTone === 'rose'
                        ? 'border-rose-200 bg-rose-50/50 dark:border-rose-900/40 dark:bg-rose-950/20'
                        : 'border-[#E2E8F0] bg-[#F4F6FB] dark:border-[#334155] dark:bg-[#101827]'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <IconSparkles className="size-4 text-[#7C3AED] dark:text-[#8B5CF6]" />
                    <p className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                      AI Recommendation Verdict
                    </p>
                  </div>
                  <Badge tone={summary.verdictTone}>{summary.testMode}</Badge>
                </div>
                <p className="mt-1.5 text-2xl font-extrabold text-[#172033] dark:text-[#F8FAFC]">
                  {summary.verdictText}
                </p>
              </div>

              {/* Mentions by Intent */}
              {summary.mentionsByIntent.length > 0 && (
                <div>
                  <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                    Mentions by Intent
                  </h3>
                  <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                    {summary.mentionsByIntent.map((item) => (
                      <li
                        key={item.type}
                        className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-3.5 dark:border-[#334155] dark:bg-[#101827]"
                      >
                        <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">{item.label}</p>
                        <div className="mt-2">
                          <Badge tone={item.tone}>{item.countPct}</Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Competitors Named & Top 3 Actions side-by-side */}
              {(summary.competitorsNamed.length > 0 || summary.top3Actions.length > 0) && (
                <div className="grid gap-5 lg:grid-cols-2">
                  {summary.competitorsNamed.length > 0 && (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/50 p-4 dark:border-[#334155] dark:bg-[#101827]">
                      <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                        Competitors Named
                      </h3>
                      <div className="mt-3 overflow-x-auto">
                        <table className="w-full text-left text-xs">
                          <thead>
                            <tr className="border-b border-[#E2E8F0] text-[11px] font-bold text-[#64748B] uppercase dark:border-[#334155] dark:text-[#94A3B8]">
                              <th className="py-2 pr-3">Brand</th>
                              <th className="py-2 pr-3">Mentions</th>
                              <th className="py-2">Position</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                            {summary.competitorsNamed.map((comp) => (
                              <tr key={comp.name}>
                                <td className="py-2 pr-3 font-bold text-[#172033] dark:text-[#F8FAFC]">{comp.name}</td>
                                <td className="py-2 pr-3 whitespace-nowrap text-[#64748B] tabular-nums dark:text-[#94A3B8]">{comp.countPct}</td>
                                <td className="py-2 whitespace-nowrap text-[#64748B] dark:text-[#94A3B8]">{comp.rankText}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {summary.top3Actions.length > 0 && (
                    <div className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/50 p-4 dark:border-[#334155] dark:bg-[#101827]">
                      <div className="flex items-center justify-between gap-2">
                        <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                          Top {summary.top3Actions.length} Actions
                        </h3>
                        <button
                          type="button"
                          onClick={() => setActiveTab('what-to-fix')}
                          className={`text-xs font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                        >
                          Inspect fixes →
                        </button>
                      </div>
                      <ol className="mt-3 space-y-2.5">
                        {summary.top3Actions.map((act) => (
                          <li key={act.id} className="rounded-xl border border-[#E2E8F0] bg-white p-3 text-xs dark:border-[#334155] dark:bg-[#151E30]">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="font-bold text-[#172033] dark:text-[#F8FAFC]">
                                #{act.priority}. {act.headline}
                              </span>
                              <Badge tone={act.tone}>{act.confidenceText} · {act.effort}</Badge>
                            </div>
                            <p className="mt-1 text-[#64748B] dark:text-[#94A3B8]">{act.likelyCause}</p>
                          </li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              )}

              <div className="rounded-xl border border-slate-200 bg-slate-100/90 px-4 py-3 text-xs text-slate-700 dark:border-slate-700 dark:bg-[#1B263A] dark:text-slate-300">
                <strong className="text-[#172033] dark:text-[#F8FAFC]">Scope & unmeasured note: </strong>
                {summary.unmeasuredNote}
              </div>
            </div>
          </Card>
        )}

        {/* TAB 2: WHY YOU'RE LOSING */}
        {activeTab === 'why-losing' && (
          <Card
            id="section-why-losing"
            title="Why You're Losing"
            description="Intent-by-intent comparison showing your visibility result, who wins instead, AI reasoning, and page clarity."
          >
            {whyLosing.length === 0 ? (
              <div className="p-6">
                <EmptyState title="No intent breakdown recorded">
                  No shopper intent comparisons were recorded for this audit run.
                </EmptyState>
              </div>
            ) : (
              <div className="overflow-x-auto p-6 sm:p-7">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E2E8F0] text-[11px] font-bold tracking-wider text-[#64748B] uppercase dark:border-[#334155] dark:text-[#94A3B8]">
                      <th className="py-2.5 pr-4">Intent</th>
                      <th className="py-2.5 pr-4">Your result</th>
                      <th className="py-2.5 pr-4">Who wins</th>
                      <th className="py-2.5 pr-4">Why AI recommended them</th>
                      <th className="py-2.5">Your page</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                    {whyLosing.map((row) => (
                      <tr key={row.type}>
                        <td className="py-3 pr-4 font-bold text-[#172033] dark:text-[#F8FAFC]">{row.label}</td>
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <Badge tone={row.resultTone}>{row.yourResult}</Badge>
                        </td>
                        <td className="py-3 pr-4 text-[#172033] dark:text-[#F8FAFC]">{row.whoWins}</td>
                        <td className="py-3 pr-4 leading-relaxed text-[#64748B] dark:text-[#94A3B8]">{row.whyAiStated}</td>
                        <td className="py-3 whitespace-nowrap">
                          <Badge tone={row.pageStatusTone}>{row.yourPageStatus}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        )}

        {/* TAB 3: WHAT TO FIX */}
        {activeTab === 'what-to-fix' && (
          <FixesSection
            investigationId={investigation.id}
            whatToFix={whatToFix}
            onReplayUpdate={handleReplayUpdate}
            onRerunAudit={() => onRunAgain(investigation)}
          />
        )}

        {/* TAB 4: SITE & CATALOG */}
        {activeTab === 'site-catalog' && (
          <Card
            id="section-site-catalog"
            title="Site & Catalog Check"
            description={siteAndCatalog.coverageText}
            aside={
              <Badge tone="slate">
                {siteAndCatalog.pagesChecked} of {siteAndCatalog.pagesFound} pages checked
              </Badge>
            }
          >
            <div className="space-y-6 p-6 sm:p-7">
              {siteAndCatalog.products.length === 0 ? (
                <EmptyState title="No store pages inspected">
                  No matching product or collection pages could be inspected during this run.
                </EmptyState>
              ) : (
                <ul className="grid gap-4 md:grid-cols-2">
                  {siteAndCatalog.products.map((prod) => (
                    <CatalogProductCard key={prod.id} prod={prod} />
                  ))}
                </ul>
              )}

              {(siteAndCatalog.catalogGaps.length > 0 || siteAndCatalog.winsToProtect.length > 0) && (
                <div className="grid gap-4 md:grid-cols-2">
                  {siteAndCatalog.catalogGaps.length > 0 && (
                    <div className="rounded-2xl border border-rose-200 bg-rose-50/50 p-5 dark:border-rose-900/40 dark:bg-rose-950/20">
                      <h3 className="text-xs font-extrabold tracking-wider text-[#DC2626] uppercase dark:text-rose-300">
                        Catalog Gaps ({siteAndCatalog.catalogGaps.length})
                      </h3>
                      <ul className="mt-2.5 list-disc space-y-1.5 pl-4 text-xs text-[#172033] dark:text-[#F8FAFC]">
                        {siteAndCatalog.catalogGaps.map((gap, i) => (
                          <li key={i}>
                            <strong>“{gap.queryText}”:</strong> {gap.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {siteAndCatalog.winsToProtect.length > 0 && (
                    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/50 p-5 dark:border-emerald-900/40 dark:bg-emerald-950/20">
                      <h3 className="text-xs font-extrabold tracking-wider text-[#059669] uppercase dark:text-emerald-300">
                        Wins to Protect ({siteAndCatalog.winsToProtect.length})
                      </h3>
                      <ul className="mt-2.5 space-y-1.5 text-xs text-[#172033] dark:text-[#F8FAFC]">
                        {siteAndCatalog.winsToProtect.map((win, i) => (
                          <li key={i} className="flex items-start gap-1.5">
                            <IconCheckCircle className="mt-0.5 size-3.5 shrink-0 text-[#059669] dark:text-[#10B981]" />
                            <span>
                              <strong>{win.label}:</strong> {win.detail}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Card>
        )}

        {/* TAB 5: QUESTIONS & APPENDIX */}
        {activeTab === 'appendix' && (
          <Card
            id="section-appendix"
            title="Questions & Appendix"
            description="Searchable question log, run counts, skipped items, and audit limitations."
          >
            <div className="space-y-6 p-6 sm:p-7 text-xs">
              <div className="grid gap-3 rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-4 sm:grid-cols-3 dark:border-[#334155] dark:bg-[#101827]">
                <div>
                  <p className="text-[#64748B] dark:text-[#94A3B8]">Model</p>
                  <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">{appendix.runMetadata.modelName}</p>
                </div>
                <div>
                  <p className="text-[#64748B] dark:text-[#94A3B8]">Run & replay counts</p>
                  <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">{appendix.runMetadata.runCountSummary}</p>
                </div>
                <div>
                  <p className="text-[#64748B] dark:text-[#94A3B8]">Audit date</p>
                  <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">{formatDateTime(appendix.runMetadata.auditDate)}</p>
                </div>
              </div>

              {appendix.allQuestions.length > 0 && (
                <div className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                      All Questions Tested ({appendix.allQuestions.length})
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="relative">
                        <IconSearch className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-[#64748B]" />
                        <input
                          type="search"
                          aria-label="Filter tested questions"
                          placeholder="Search questions…"
                          value={questionSearch}
                          onChange={(e) => setQuestionSearch(e.target.value)}
                          className="rounded-lg border border-[#E2E8F0] bg-[#F4F6FB] py-1.5 pr-3 pl-8 text-xs text-[#172033] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC]"
                        />
                      </div>
                      <select
                        aria-label="Filter question status"
                        value={questionFilter}
                        onChange={(e) => setQuestionFilter(e.target.value)}
                        className="rounded-lg border border-[#E2E8F0] bg-[#F4F6FB] px-2.5 py-1.5 text-xs text-[#172033] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC]"
                      >
                        <option value="all">All results</option>
                        <option value="appeared">Appeared</option>
                        <option value="missed">Missed</option>
                        <option value="unmeasured">Not measured</option>
                      </select>
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#E2E8F0] text-[11px] font-bold text-[#64748B] uppercase dark:border-[#334155] dark:text-[#94A3B8]">
                          <th className="py-2 pr-3">Question</th>
                          <th className="py-2 pr-3">Intent</th>
                          <th className="py-2 pr-3">Result</th>
                          <th className="py-2 pr-3">Rank</th>
                          <th className="py-2 pr-3">Competitors</th>
                          <th className="py-2">Stated reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                        {filteredQuestions.map((q) => (
                          <tr key={q.id}>
                            <td className="py-2.5 pr-3 font-medium text-[#172033] dark:text-[#F8FAFC]">{q.queryText}</td>
                            <td className="py-2.5 pr-3 text-[#64748B] dark:text-[#94A3B8]">{q.intentLabel}</td>
                            <td className="py-2.5 pr-3 whitespace-nowrap">
                              <Badge tone={q.tone}>{q.statusLabel}</Badge>
                            </td>
                            <td className="py-2.5 pr-3 tabular-nums text-[#64748B] dark:text-[#94A3B8]">{q.rankText}</td>
                            <td className="py-2.5 pr-3 text-[#64748B] dark:text-[#94A3B8]">{q.competitors}</td>
                            <td className="py-2.5 text-[#64748B] dark:text-[#94A3B8]">{q.reason}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {appendix.failuresAndSkips.length > 0 && (
                <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 dark:border-amber-900/40 dark:bg-amber-950/20">
                  <p className="font-bold text-[#D97706] dark:text-amber-300">Failures & Skips</p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#172033] dark:text-[#F8FAFC]">
                    {appendix.failuresAndSkips.map((msg, idx) => (
                      <li key={idx}>{msg}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-4 dark:border-[#334155] dark:bg-[#101827]">
                <p className="flex items-center gap-1.5 font-bold text-[#172033] dark:text-[#F8FAFC]">
                  <IconShield className="size-4 text-[#64748B] dark:text-[#94A3B8]" />
                  <span>Limitations</span>
                </p>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-[#64748B] dark:text-[#94A3B8]">
                  {appendix.limitations.map((lim, idx) => (
                    <li key={idx}>{lim}</li>
                  ))}
                </ul>
              </div>
            </div>
          </Card>
        )}

        {/* Step Navigation Footer between tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div>
            {prevTab && (
              <button
                type="button"
                onClick={() => setActiveTab(prevTab[0])}
                className={secondaryButton}
              >
                ← Back: {prevTab[1]}
              </button>
            )}
          </div>
          <div>
            {nextTab && (
              <button
                type="button"
                onClick={() => setActiveTab(nextTab[0])}
                className={primaryButton}
              >
                Next: {nextTab[1]} →
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Dedicated 4-Page + Appendix Print/PDF View (all top-3 fix comparisons expanded) */}
      <PrintReportView report={report} />
    </>
  )
}
