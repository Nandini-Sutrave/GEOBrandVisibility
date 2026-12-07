import { useState } from 'react'
import { safeHttpUrl, titleCase } from '../format.js'
import {
  availableIntents,
  classifyVisibility,
  competitorDisplacement,
  intentPerformance,
  isGroundedResult,
  isModelOnlyResult,
  visibilityLevel,
} from '../lib/insights.js'
import { Badge, Card, EmptyState, ExternalLink, focusRing, secondaryButton } from './ui.jsx'

const VISIBILITY_FILTERS = [
  ['all', 'All questions'],
  ['mentioned', 'Brand mentioned'],
  ['omitted', 'Brand not mentioned'],
]

const BAR_COLORS = {
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-300',
}

function ResultBadge({ result }) {
  if (!result) return <Badge tone="slate">Not checked</Badge>
  const grounded = isGroundedResult(result)
  const modelOnly = isModelOnlyResult(result)
  if (!result.brand_mentioned) {
    return <Badge tone="rose">Not mentioned</Badge>
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone="emerald">Brand mentioned</Badge>
      {grounded && result.serp_rank !== null && (
        <Badge tone="indigo">Search result #{result.serp_rank}</Badge>
      )}
      {modelOnly && (
        <Badge tone="slate">Gemini preview</Badge>
      )}
    </span>
  )
}

export default function AiAnswerSection({ brand, visibility, rows, actions }) {
  const [search, setSearch] = useState('')
  const [intent, setIntent] = useState('all')
  const [filterMode, setFilterMode] = useState('all')
  const [showAllAnswers, setShowAllAnswers] = useState(false)

  const vis = classifyVisibility(visibility, brand)
  const performance = intentPerformance(rows)
  const displacement = competitorDisplacement(visibility.records ?? [], actions)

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

  const headerTone = vis.mode === 'grounded' ? 'emerald' : vis.mode === 'model_preview' ? 'amber' : 'slate'

  return (
    <Card
      id="section-ai-answers"
      title="AI answer sample"
      description="What Gemini answered for everyday shopper questions, and whether live Search was used."
      aside={<Badge tone={headerTone}>{vis.badgeLabel}</Badge>}
      className="border-indigo-200/70"
    >
      <div className="space-y-6 p-6">
        {/* Honest visibility framing banner */}
        <div
          className={`rounded-2xl border px-5 py-4 ${
            vis.mode === 'grounded'
              ? 'border-emerald-200 bg-emerald-50/70 text-emerald-950'
              : vis.mode === 'model_preview'
                ? 'border-amber-200 bg-amber-50/80 text-amber-950'
                : 'border-slate-200 bg-slate-50 text-slate-800'
          }`}
        >
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm font-bold">{vis.headline}</p>
            {vis.showPercentage && (
              <span className="text-lg font-extrabold tabular-nums">{vis.percentageLabel}</span>
            )}
          </div>
          <p className="mt-1 text-sm opacity-90">{vis.detail}</p>
          <p className="mt-1.5 text-xs font-medium opacity-80">{vis.disclaimer}</p>
        </div>

        {/* Intent breakdown ONLY when grounded Search results exist */}
        {vis.mode === 'grounded' && (
          <div className="space-y-4">
            <ul
              aria-label="Search-grounded visibility by shopper topic"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5"
            >
              {performance
                .filter((item) => item.total > 0)
                .map((item) => {
                  const { tone } = visibilityLevel(item.rate)
                  const pct = item.rate === null ? '—' : `${Math.round(item.rate * 100)}%`
                  return (
                    <li key={item.type} className="rounded-xl border border-slate-200/80 bg-slate-50/70 p-3">
                      <p className="text-xs font-semibold text-slate-600">{titleCase(item.type)}</p>
                      <p className="mt-1 text-lg font-bold tabular-nums text-slate-900">{pct}</p>
                      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                        <div
                          className={`h-full rounded-full ${BAR_COLORS[tone]}`}
                          style={{ width: `${(item.rate ?? 0) * 100}%` }}
                        />
                      </div>
                      <p className="mt-1.5 text-[11px] text-slate-500">
                        {item.mentioned} of {item.total} mentioned
                      </p>
                    </li>
                  )
                })}
            </ul>

            {(displacement.topCompetitors.length > 0 || displacement.summary) && (
              <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 px-4 py-3.5">
                <p className="text-xs font-bold tracking-wide text-rose-900 uppercase">
                  Brands named instead when {brand} was omitted
                </p>
                {displacement.topCompetitors.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {displacement.topCompetitors.map(({ name, count }) => (
                      <Badge key={name} tone="rose">
                        {name} · {count} {count === 1 ? 'answer' : 'answers'}
                      </Badge>
                    ))}
                  </div>
                )}
                {displacement.summary && (
                  <p className="mt-2 text-sm text-slate-700">{displacement.summary}</p>
                )}
              </div>
            )}
          </div>
        )}

        {/* Filter controls */}
        <div className="print-hide space-y-3 border-t border-slate-100 pt-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <input
              type="search"
              aria-label="Search shopper questions"
              placeholder="Filter shopper questions…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3.5 py-2 text-sm placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/20 focus:outline-none sm:max-w-xs"
            />
            <div role="group" aria-label="Filter by brand mention" className="inline-flex self-start rounded-xl bg-slate-100 p-1">
              {VISIBILITY_FILTERS.map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  aria-pressed={filterMode === val}
                  onClick={() => setFilterMode(val)}
                  className={`rounded-lg px-3 py-1 text-xs font-semibold transition-colors ${focusRing} ${
                    filterMode === val
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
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
                className={`rounded-full border px-3 py-1 text-xs font-semibold transition-colors ${focusRing} ${
                  intent === val
                    ? 'border-indigo-600 bg-indigo-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                }`}
              >
                {val === 'all' ? 'All topics' : titleCase(val)}
              </button>
            ))}
          </div>
        </div>

        {/* Sample answer cards */}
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
          <ul className="space-y-4">
            {displayedRows.map((row) => {
              const res = row.result
              const modelOnly = isModelOnlyResult(res)
              const simulated = res?.evaluator === 'simulated'
              const answer = (res?.llm_output_snippet ?? '').replace(/^\[SIMULATED\]\s*/, '')
              const citedUrls = (res?.cited_urls ?? []).map((u) => safeHttpUrl(u)).filter(Boolean)
              const competitors = res?.competitors_mentioned ?? []

              return (
                <li
                  key={row.id}
                  className="print-break-avoid rounded-2xl border border-slate-200/90 bg-white p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <span className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                        Shopper question · {titleCase(row.intent_type)}
                      </span>
                      <h4 className="mt-1 text-base font-bold text-slate-900">
                        “{row.query_text}”
                      </h4>
                    </div>
                    <ResultBadge result={res} />
                  </div>

                  {res ? (
                    <div className="mt-3.5 space-y-3 border-t border-slate-100 pt-3.5">
                      <div>
                        <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                          {simulated
                            ? 'Sample preview answer'
                            : modelOnly
                              ? 'What Gemini answered (preview · no live Search)'
                              : 'What Gemini answered (with live Search)'}
                        </p>
                        <p className="mt-1 text-sm leading-relaxed text-slate-700">{answer}</p>
                      </div>

                      {competitors.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-xs font-semibold text-slate-500">Other brands named:</span>
                          {competitors.map((comp) => (
                            <Badge key={comp} tone="slate">{comp}</Badge>
                          ))}
                        </div>
                      )}

                      {citedUrls.length > 0 && (
                        <div>
                          <p className="text-xs font-bold tracking-wide text-slate-400 uppercase">
                            Sources cited
                          </p>
                          <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                            {citedUrls.map((href) => (
                              <li key={href}>
                                <ExternalLink href={href} label={`Open source ${href}`} className="text-xs">
                                  <span className="max-w-xs truncate">{href.replace(/^https?:\/\//, '')}</span>
                                </ExternalLink>
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  ) : (
                    <p className="mt-3 text-sm text-slate-400">
                      This question was not evaluated during this run.
                    </p>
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
      </div>
    </Card>
  )
}
