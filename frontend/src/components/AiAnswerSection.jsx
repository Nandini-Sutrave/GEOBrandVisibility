import { useState } from 'react'
import { formatDateTime, safeHttpUrl, titleCase } from '../format.js'
import {
  availableIntents,
  classifyVisibility,
  competitorDisplacement,
  intentPerformance,
  isGroundedResult,
  isModelOnlyResult,
  visibilityLevel,
} from '../lib/insights.js'
import { IconChevronDown, IconSearch, IconSparkles } from './Icons.jsx'
import { Badge, Card, EmptyState, ExternalLink, TooltipHint, focusRing, secondaryButton } from './ui.jsx'

const VISIBILITY_FILTERS = [
  ['all', 'All questions'],
  ['mentioned', 'Brand mentioned'],
  ['omitted', 'Brand not mentioned'],
]

const BAR_COLORS = {
  emerald: 'bg-[#059669] dark:bg-[#10B981]',
  amber: 'bg-[#D97706] dark:bg-[#F59E0B]',
  rose: 'bg-[#DC2626] dark:bg-[#EF4444]',
  slate: 'bg-slate-300 dark:bg-slate-600',
}

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

function ResultBadge({ result }) {
  if (!result) return <Badge tone="slate">Not Evaluated Yet</Badge>
  const grounded = isGroundedResult(result)
  const modelOnly = isModelOnlyResult(result)
  if (!result.brand_mentioned) {
    return <Badge tone="rose">Not mentioned</Badge>
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone="emerald">Brand mentioned</Badge>
      {grounded && result.serp_rank !== null && (
        <Badge tone="violet">Search result #{result.serp_rank}</Badge>
      )}
      {modelOnly && <Badge tone="slate">Gemini preview</Badge>}
    </span>
  )
}

export default function AiAnswerSection({
  brand,
  targetUrl = null,
  createdAt = null,
  visibility,
  rows = [],
  actions = [],
}) {
  const [search, setSearch] = useState('')
  const [intent, setIntent] = useState('all')
  const [filterMode, setFilterMode] = useState('all')
  const [showAllAnswers, setShowAllAnswers] = useState(false)
  const [expandedResponses, setExpandedResponses] = useState(() => new Set())

  const vis = classifyVisibility(visibility, brand)
  const records = visibility?.records ?? []
  const groundedRecords = records.filter(isGroundedResult)
  const modelOnlyRecords = records.filter(isModelOnlyResult)
  const fallbackValidRecords = records.filter((r) => {
    const ev = String(r?.evaluator ?? '').toLowerCase()
    return ev && ev !== 'simulated' && !ev.includes('fallback') && !ev.includes('unavailable')
  })
  const isLiveMeasured = vis.mode === 'grounded' && groundedRecords.length > 0
  const evaluatedRecords = isLiveMeasured
    ? groundedRecords
    : !vis.simulated
      ? (modelOnlyRecords.length > 0 ? modelOnlyRecords : fallbackValidRecords)
      : []
  const hasEvaluatedMetrics = evaluatedRecords.length > 0

  const performance = intentPerformance(rows, !isLiveMeasured && hasEvaluatedMetrics)
  const displacement = competitorDisplacement(records, actions)

  // Real metrics across live Search-grounded OR Gemini model-only evaluations
  const totalEvaluated = evaluatedRecords.length
  const mentionedCount = evaluatedRecords.filter((r) => r.brand_mentioned).length
  const recommendedCount = evaluatedRecords.filter((r) => r.brand_mentioned && r.serp_rank != null).length
  const ranks = evaluatedRecords
    .map((r) => r.serp_rank)
    .filter((r) => typeof r === 'number' && r >= 1)
  const avgFirstPos =
    ranks.length > 0 ? (ranks.reduce((a, b) => a + b, 0) / ranks.length).toFixed(1) : null

  const competitorMentionCounts = new Map()
  for (const rec of evaluatedRecords) {
    for (const comp of rec.competitors_mentioned ?? []) {
      const name = String(comp).trim()
      if (name) competitorMentionCounts.set(name, (competitorMentionCounts.get(name) ?? 0) + 1)
    }
  }
  const totalCompetitorMentions = [...competitorMentionCounts.values()].reduce((a, b) => a + b, 0)
  const totalTrackedMentions = mentionedCount + totalCompetitorMentions
  const shareOfVoicePct =
    hasEvaluatedMetrics && totalTrackedMentions > 0
      ? Math.round((mentionedCount / totalTrackedMentions) * 100)
      : null

  const targetHost = targetUrl ? hostnameOf(targetUrl) : ''
  const targetCitedCount = targetHost
    ? evaluatedRecords.filter((r) =>
        (r.cited_urls ?? []).some((u) => hostnameOf(u) === targetHost),
      ).length
    : null
  const citationRatePct =
    hasEvaluatedMetrics && totalEvaluated > 0 && targetCitedCount !== null
      ? Math.round((targetCitedCount / totalEvaluated) * 100)
      : null

  const competitorChartRows = hasEvaluatedMetrics && totalTrackedMentions > 0
    ? [
        { name: `${brand} (Target)`, count: mentionedCount, isTarget: true },
        ...[...competitorMentionCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([name, count]) => ({ name, count, isTarget: false })),
      ].map((item) => ({
        ...item,
        sharePct: Math.round((item.count / totalTrackedMentions) * 100),
      }))
    : []

  const evalSubLabel = isLiveMeasured ? 'live answers' : 'Gemini model answers'
  const metricCards = [
    {
      name: 'Brand Mention Rate',
      value: hasEvaluatedMetrics ? `${Math.round((mentionedCount / totalEvaluated) * 100)}%` : 'Not Measured',
      sub: hasEvaluatedMetrics ? `${mentionedCount} / ${totalEvaluated} ${evalSubLabel}` : 'No evaluated AI responses',
      tooltip: 'Percentage of evaluated AI responses that mention your brand.',
    },
    {
      name: 'Recommendation Rate',
      value: hasEvaluatedMetrics ? `${Math.round((recommendedCount / totalEvaluated) * 100)}%` : 'Not Measured',
      sub: hasEvaluatedMetrics ? `${recommendedCount} / ${totalEvaluated} recommended` : 'No evaluated AI responses',
      tooltip: 'Percentage of evaluated responses where your brand appeared in Gemini’s recommended brands list.',
    },
    {
      name: 'Avg. First-Mention Position',
      value: hasEvaluatedMetrics ? (avgFirstPos ? `#${avgFirstPos}` : 'Insufficient Data') : 'Not Measured',
      sub: hasEvaluatedMetrics && ranks.length > 0 ? `Across ${ranks.length} ranked mentions` : 'No ranked mentions',
      tooltip: 'Average position of your brand when listed in Gemini’s recommended brands.',
    },
    {
      name: 'Share of Voice',
      value: shareOfVoicePct !== null ? `${shareOfVoicePct}%` : 'Not Measured',
      sub:
        shareOfVoicePct !== null
          ? `${mentionedCount} / ${totalTrackedMentions} brand mentions`
          : 'No brand mentions in responses',
      tooltip: 'Target brand mentions divided by total tracked mentions (target + competitors) across evaluated AI answers.',
    },
    {
      name: 'Brand Citation Rate',
      value:
        !hasEvaluatedMetrics
          ? 'Not Measured'
          : isLiveMeasured
            ? citationRatePct !== null
              ? `${citationRatePct}%`
              : 'Insufficient Data'
            : 'N/A (No Search)',
      sub:
        !hasEvaluatedMetrics
          ? 'No evaluated AI responses'
          : isLiveMeasured && citationRatePct !== null
            ? `${targetCitedCount} / ${totalEvaluated} answers cited your site`
            : 'Citations require live Search grounding',
      tooltip: 'Percentage of live Search-grounded AI responses that include a source citation linking to your official website.',
    },
  ]

  const needle = search.trim().toLowerCase()
  const filteredRows = rows.filter((row) => {
    if (intent !== 'all' && row.intent_type !== intent) return false
    if (filterMode === 'mentioned' && !row.result?.brand_mentioned) return false
    if (filterMode === 'omitted' && (!row.result || row.result.brand_mentioned)) return false
    if (needle && !row.query_text.toLowerCase().includes(needle)) return false
    return true
  })

  const isFiltered = needle !== '' || intent !== 'all' || filterMode !== 'all'
  const displayedRows = isFiltered || showAllAnswers ? filteredRows : filteredRows.slice(0, 4)

  const headerTone =
    vis.mode === 'grounded' ? 'emerald' : vis.mode === 'model_preview' ? 'amber' : 'slate'

  const providerName = records[0]?.evaluator || 'Not configured / unavailable'
  const failedCount = Math.max(0, rows.length - records.length)

  function toggleResponse(id) {
    setExpandedResponses((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <Card
      id="section-ai-visibility"
      title="AI Visibility"
      description="Measures whether and how AI assistants mention, recommend, and cite your brand across real shopper queries."
      aside={<Badge tone={headerTone}>{vis.badgeLabel}</Badge>}
    >
      <div className="space-y-6 p-6 sm:p-7">
        {/* Honest visibility framing banner */}
        <div
          className={`rounded-2xl border px-5 py-4 ${
            vis.mode === 'grounded'
              ? 'border-emerald-200 bg-emerald-50/60 text-[#172033] dark:border-[#10B981]/30 dark:bg-[#10B981]/10 dark:text-[#F8FAFC]'
              : vis.mode === 'model_preview'
                ? 'border-amber-200 bg-amber-50/70 text-[#172033] dark:border-[#F59E0B]/30 dark:bg-[#F59E0B]/10 dark:text-[#F8FAFC]'
                : 'border-[#E2E8F0] bg-[#F4F6FB] text-[#172033] dark:border-[#334155] dark:bg-[#101827] dark:text-[#F8FAFC]'
          }`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div className="flex items-center gap-2">
              <IconSparkles className="size-4 text-[#7C3AED] dark:text-[#8B5CF6]" />
              <p className="text-sm font-bold">{vis.headline}</p>
            </div>
            {vis.showPercentage && (
              <span className="text-lg font-extrabold tabular-nums text-[#7C3AED] dark:text-[#8B5CF6]">
                {vis.percentageLabel}
              </span>
            )}
          </div>
          <p className="mt-1.5 text-sm text-[#64748B] dark:text-[#94A3B8]">{vis.detail}</p>
          <p className="mt-1 text-xs font-medium text-[#64748B] dark:text-[#94A3B8]">{vis.disclaimer}</p>
          {(vis.searchMentionRate !== null || vis.modelOnlyMentionRate !== null) && (
            <div className="mt-3 flex flex-wrap gap-2">
              {vis.searchMentionRate !== null && (
                <Badge tone="emerald">
                  With live Search: {Math.round(vis.searchMentionRate * 100)}% ({vis.searchRunCount} runs)
                </Badge>
              )}
              {vis.modelOnlyMentionRate !== null && (
                <Badge tone="amber">
                  Without Search (Model-only): {Math.round(vis.modelOnlyMentionRate * 100)}% ({vis.modelOnlyRunCount} runs)
                </Badge>
              )}
            </div>
          )}
        </div>

        {/* A. 5 AI Visibility Metric Cards */}
        <div className="grid gap-3.5 sm:grid-cols-2 lg:grid-cols-5">
          {metricCards.map((card) => (
            <div
              key={card.name}
              className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-4 dark:border-[#334155] dark:bg-[#101827]/70"
            >
              <div className="flex items-center justify-between gap-1">
                <p className="text-[11px] font-bold tracking-wide text-[#64748B] uppercase dark:text-[#94A3B8]">
                  {card.name}
                </p>
                <TooltipHint text={card.tooltip} label={card.name} />
              </div>
              <p
                className={`mt-2 font-extrabold tracking-tight tabular-nums ${
                  card.value === 'Not Measured' || card.value === 'Insufficient Data'
                    ? 'text-base text-[#64748B] dark:text-[#94A3B8]'
                    : 'text-2xl text-[#172033] dark:text-[#F8FAFC]'
                }`}
              >
                {card.value}
              </p>
              <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">{card.sub}</p>
            </div>
          ))}
        </div>

        {/* B. Competitor Comparison Horizontal Bar Chart */}
        <div className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/60 p-5 dark:border-[#334155] dark:bg-[#101827]/70">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                Competitor Share-of-Voice Comparison
              </h3>
              <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                {isLiveMeasured
                  ? 'Target brand vs. competitor mentions across live Search-grounded AI answers.'
                  : 'Target brand vs. competitor mentions across Gemini model evaluations (without live Search).'}
              </p>
            </div>
            <Badge tone={competitorChartRows.length > 0 ? (isLiveMeasured ? 'violet' : 'amber') : 'slate'}>
              {competitorChartRows.length > 0
                ? isLiveMeasured
                  ? 'Live Search Data'
                  : 'Gemini preview · no live Search'
                : 'Not Measured'}
            </Badge>
          </div>

          {competitorChartRows.length > 0 ? (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center gap-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm bg-[#7C3AED] dark:bg-[#8B5CF6]" />
                  Target brand
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2.5 rounded-sm bg-slate-400 dark:bg-slate-500" />
                  Competing brands
                </span>
              </div>
              {competitorChartRows.map((bar) => (
                <div key={bar.name} className="group space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span
                      className={`font-semibold ${
                        bar.isTarget
                          ? 'text-[#7C3AED] dark:text-[#A78BFA]'
                          : 'text-[#172033] dark:text-[#F8FAFC]'
                      }`}
                    >
                      {bar.name}
                    </span>
                    <span className="font-bold tabular-nums text-[#64748B] dark:text-[#94A3B8]">
                      {bar.sharePct}% ({bar.count} {bar.count === 1 ? 'mention' : 'mentions'})
                    </span>
                  </div>
                  <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1B263A]">
                    <div
                      title={`${bar.name}: ${bar.sharePct}% (${bar.count} mentions)`}
                      className={`h-full rounded-full transition-all duration-500 ${
                        bar.isTarget
                          ? 'bg-gradient-to-r from-[#7C3AED] to-[#6366F1] dark:from-[#8B5CF6] dark:to-[#6366F1]'
                          : 'bg-slate-400 dark:bg-slate-500'
                      }`}
                      style={{ width: `${Math.max(bar.sharePct, 4)}%` }}
                    />
                  </div>
                </div>
              ))}
              <div className="flex justify-between border-t border-[#E2E8F0] pt-2 text-[11px] text-[#64748B] dark:border-[#334155] dark:text-[#94A3B8]">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100%</span>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs text-[#64748B] dark:text-[#94A3B8]">
              {hasEvaluatedMetrics
                ? `No target or competing-brand mentions were present in these ${isLiveMeasured ? 'Search-grounded answers' : 'Gemini preview answers (no live Search)'}.`
                : 'Competitor context needs successful Search-grounded or clearly labeled Gemini preview answers.'}
            </p>
          )}
        </div>

        {/* C. Visibility by Shopper Intent */}
        {hasEvaluatedMetrics && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                Visibility by Shopper Intent
              </h3>
              {!isLiveMeasured && <Badge tone="amber">Gemini preview · no live Search</Badge>}
            </div>
            <ul
              aria-label="Visibility by shopper topic"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
            >
              {performance
                .filter((item) => item.total > 0)
                .map((item) => {
                  const { tone } = visibilityLevel(item.rate)
                  const pct = item.rate === null ? '—' : `${Math.round(item.rate * 100)}%`
                  return (
                    <li
                      key={item.type}
                      className="rounded-2xl border border-[#E2E8F0] bg-white p-3.5 dark:border-[#334155] dark:bg-[#151E30]"
                    >
                      <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                        {titleCase(item.type)}
                      </p>
                      <p className="mt-1 text-lg font-extrabold tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                        {pct}
                      </p>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-[#E2E8F0] dark:bg-[#1B263A]" aria-hidden="true">
                        <div className={`h-full rounded-full ${BAR_COLORS[tone]}`} style={{ width: `${(item.rate ?? 0) * 100}%` }} />
                      </div>
                      <p className="mt-1.5 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                        {item.mentioned} of {item.total} mentioned
                      </p>
                    </li>
                  )
                })}
            </ul>

            {displacement.summary && (
              <div className="rounded-xl border border-[#E2E8F0] bg-[#EEF2F8]/60 px-4 py-3 text-xs text-[#172033] dark:border-[#334155] dark:bg-[#1B263A]/60 dark:text-[#F8FAFC]">
                <div className="mb-1 flex items-center gap-2">
                  <span className="font-bold">Competitor displacement context</span>
                  <Badge tone={isLiveMeasured ? 'violet' : 'amber'}>
                    {isLiveMeasured ? 'Search-grounded' : 'Gemini preview · no live Search'}
                  </Badge>
                </div>
                <p>{displacement.summary}</p>
              </div>
            )}
          </div>
        )}

        {/* D & E. AI Evaluation Summary & Interpretation */}
        <div className="grid gap-3 rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-4 text-xs sm:grid-cols-5 dark:border-[#334155] dark:bg-[#101827]/70">
          <div>
            <p className="text-[#64748B] dark:text-[#94A3B8]">Provider</p>
            <p className="mt-0.5 truncate font-mono font-semibold text-[#172033] dark:text-[#F8FAFC]">
              {providerName}
            </p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-[#94A3B8]">Queries prepared</p>
            <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">{rows.length}</p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-[#94A3B8]">Responses generated</p>
            <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">{records.length}</p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-[#94A3B8]">Live Search-grounded</p>
            <p className="mt-0.5 font-bold text-[#172033] dark:text-[#F8FAFC]">{groundedRecords.length}</p>
          </div>
          <div>
            <p className="text-[#64748B] dark:text-[#94A3B8]">
              {createdAt ? 'Evaluated' : 'Unevaluated'}
            </p>
            <p className="mt-0.5 font-semibold text-[#172033] dark:text-[#F8FAFC]">
              {createdAt ? formatDateTime(createdAt) : `${failedCount} pending`}
            </p>
          </div>
        </div>

        {/* Shopper Questions & AI Answers Filter Toolbar */}
        <div id="section-ai-answers" className="print-hide space-y-3 border-t border-[#E2E8F0] pt-5 dark:border-[#334155]">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <IconSearch className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
              <input
                type="search"
                aria-label="Search shopper questions"
                placeholder="Filter shopper questions…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full rounded-xl border border-[#E2E8F0] bg-white py-2 pr-3.5 pl-9 text-sm text-[#172033] placeholder:text-[#64748B] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC] dark:placeholder:text-[#94A3B8] dark:focus:border-[#8B5CF6]"
              />
            </div>
            <div
              role="group"
              aria-label="Filter by brand mention"
              className="inline-flex self-start rounded-xl bg-[#EEF2F8] p-1 dark:bg-[#101827]"
            >
              {VISIBILITY_FILTERS.map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={filterMode === val}
                  onClick={() => setFilterMode(val)}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-all ${focusRing} ${
                    filterMode === val
                      ? 'bg-white text-[#172033] shadow-2xs dark:bg-[#1B263A] dark:text-[#F8FAFC]'
                      : 'text-[#64748B] hover:text-[#172033] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div role="group" aria-label="Filter by shopper topic" className="flex flex-wrap gap-1.5">
            {['all', ...availableIntents(rows)].map((val) => (
              <button
                key={val}
                type="button"
                aria-pressed={intent === val}
                onClick={() => setIntent(val)}
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-all ${focusRing} ${
                  intent === val
                    ? 'border-[#7C3AED] bg-[#7C3AED] text-white dark:border-[#8B5CF6] dark:bg-[#8B5CF6]'
                    : 'border-[#E2E8F0] bg-white text-[#64748B] hover:text-[#172033] dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#94A3B8] dark:hover:text-[#F8FAFC]'
                }`}
              >
                {val === 'all' ? 'All topics' : titleCase(val)}
              </button>
            ))}
          </div>
        </div>

        {/* Shopper Answer Cards */}
        {displayedRows.length === 0 ? (
          <EmptyState
            title={rows.length ? 'No questions match these filters' : 'No shopper questions available'}
            action={
              isFiltered && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch('')
                    setIntent('all')
                    setFilterMode('all')
                  }}
                  className={secondaryButton}
                >
                  Clear filters
                </button>
              )
            }
          />
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {displayedRows.map((row) => {
              const res = row.result
              const modelOnly = isModelOnlyResult(res)
              const simulated = res?.evaluator === 'simulated'
              const answer = (res?.llm_output_snippet ?? '').replace(/^\[SIMULATED\]\s*/, '')
              const isLongAnswer = answer.length > 220
              const isExpanded = expandedResponses.has(row.id)
              const shownAnswer = isLongAnswer && !isExpanded ? `${answer.slice(0, 220)}…` : answer
              const citedUrls = (res?.cited_urls ?? []).map((u) => safeHttpUrl(u)).filter(Boolean)
              const competitors = res?.competitors_mentioned ?? []

              return (
                <li
                  key={row.id}
                  className="print-break-avoid flex flex-col rounded-2xl border border-[#E2E8F0] bg-white p-5 dark:border-[#334155] dark:bg-[#1B263A]/50"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <span className="inline-flex items-center rounded-md bg-[#EEF2F8] px-2 py-0.5 text-[11px] font-bold tracking-wide text-[#64748B] uppercase dark:bg-[#0B1020] dark:text-[#94A3B8]">
                        {titleCase(row.intent_type)}
                      </span>
                      <h4 className="mt-2 text-base font-bold leading-snug text-[#172033] dark:text-[#F8FAFC]">
                        “{row.query_text}”
                      </h4>
                      {row.criteria?.length > 0 && (
                        <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          Selection criteria: {row.criteria.map((value) => value.replaceAll('_', ' ')).join(', ')}
                        </p>
                      )}
                    </div>
                    <ResultBadge result={res} />
                  </div>

                  {res ? (
                    <div className="mt-4 flex-1 space-y-3 border-t border-[#E2E8F0] pt-3.5 dark:border-[#334155]">
                      <div>
                        <p className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                          {simulated
                            ? 'Sample preview answer'
                            : modelOnly
                              ? 'What Gemini answered (preview · no live Search)'
                              : 'What Gemini answered (with live Search)'}
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-[#172033]/90 dark:text-slate-200">
                          {shownAnswer}
                        </p>
                        <p className="mt-1 text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                          {res.run_count ?? 1} run{(res.run_count ?? 1) === 1 ? '' : 's'} · {modelOnly ? 'model-only' : 'search-assisted'} · {res.evaluation_mode || (modelOnly ? 'model_only' : 'search_grounded')}
                        </p>
                        {isLongAnswer && (
                          <button
                            type="button"
                            onClick={() => toggleResponse(row.id)}
                            aria-expanded={isExpanded}
                            className={`print-hide mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                          >
                            <span>{isExpanded ? 'Show less' : 'Read full AI response'}</span>
                            <IconChevronDown className={`size-3 transition-transform ${isExpanded ? 'rotate-180' : ''}`} />
                          </button>
                        )}
                      </div>

                      {competitors.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">
                            Other brands named:
                          </span>
                          {competitors.map((comp) => (
                            <Badge key={comp} tone="slate">{comp}</Badge>
                          ))}
                        </div>
                      )}

                      {citedUrls.length > 0 && (
                        <div>
                          <p className="text-[11px] font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                            Sources cited
                          </p>
                          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                            {citedUrls.map((href) => (
                              <li key={href}>
                                <ExternalLink href={href} label={`Open source ${href}`} className="text-xs">
                                  <span className="max-w-[220px] truncate">{href.replace(/^https?:\/\//, '')}</span>
                                </ExternalLink>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="mt-4 rounded-xl border border-dashed border-[#E2E8F0] bg-[#F4F6FB] p-3.5 dark:border-[#334155] dark:bg-[#0B1020]">
                      <p className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                        Not Evaluated Yet
                      </p>
                      <p className="mt-0.5 text-xs text-[#64748B] dark:text-[#94A3B8]">
                        Run an AI visibility analysis to see how AI assistants respond to this question.
                      </p>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}

        {!isFiltered && filteredRows.length > 4 && (
          <div className="print-hide text-center">
            <button
              type="button"
              onClick={() => setShowAllAnswers((prev) => !prev)}
              className={secondaryButton}
            >
              {showAllAnswers
                ? 'Show fewer sample answers'
                : `Show all ${filteredRows.length} shopper questions`}
            </button>
          </div>
        )}

        {/* D. All Queries Tested with Run Counts & Limitations */}
        {rows.length > 0 && (
          <div className="rounded-2xl border border-[#E2E8F0] bg-[#F4F6FB]/50 p-5 dark:border-[#334155] dark:bg-[#101827]/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#172033] dark:text-[#F8FAFC]">
                  All Queries Tested ({rows.length})
                </h3>
                <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                  Complete query inventory with constraints, eligible catalog matches, Search vs. model-only run counts, and measurement limitations.
                </p>
              </div>
              <Badge tone="slate">
                Search runs: {vis.searchRunCount} · Model-only runs: {vis.modelOnlyRunCount}
              </Badge>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E2E8F0] text-[11px] font-bold text-[#64748B] uppercase dark:border-[#334155] dark:text-[#94A3B8]">
                    <th className="py-2 pr-3">Query</th>
                    <th className="py-2 pr-3">Intent</th>
                    <th className="py-2 pr-3">Constraints & Eligible</th>
                    <th className="py-2 pr-3">Run Counts</th>
                    <th className="py-2">Limitations</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                  {rows.map((q) => {
                    const searchRuns = q.groundedResult?.run_count ?? (isGroundedResult(q.result) ? (q.result.run_count ?? 1) : 0)
                    const modelRuns = q.modelResult?.run_count ?? (isModelOnlyResult(q.result) ? (q.result.run_count ?? 1) : 0)
                    const constraintPairs = Object.entries(q.constraints || {}).map(([k, v]) => `${k}: ${v}`)
                    const eligibleCount = (q.eligible_products || []).length
                    const limitation = searchRuns === 0 && modelRuns === 0
                      ? 'Not evaluated'
                      : searchRuns === 0
                        ? 'No live Search grounding (model preview only)'
                        : modelRuns === 0
                          ? 'Search-grounded only'
                          : 'Search-grounded & model-only scored separately'
                    return (
                      <tr key={q.id}>
                        <td className="py-2 pr-3 font-medium text-[#172033] dark:text-[#F8FAFC]">
                          {q.query_text}
                        </td>
                        <td className="py-2 pr-3 text-[#64748B] dark:text-[#94A3B8]">
                          {titleCase(q.intent_type)}
                        </td>
                        <td className="py-2 pr-3 text-[#64748B] dark:text-[#94A3B8]">
                          {constraintPairs.length > 0 ? constraintPairs.join(', ') : 'General'} · {eligibleCount} eligible
                        </td>
                        <td className="py-2 pr-3 font-semibold tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                          Search: {searchRuns} · Model: {modelRuns}
                        </td>
                        <td className="py-2 text-[#64748B] dark:text-[#94A3B8]">
                          {limitation}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </Card>
  )
}
