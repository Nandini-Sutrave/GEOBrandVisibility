import { formatPercent, titleCase } from '../format.js'
import { performanceSummary, visibilityLevel } from '../lib/insights.js'
import { Badge, Card } from './ui.jsx'

const RING_COLOURS = {
  emerald: 'stroke-emerald-500',
  amber: 'stroke-amber-500',
  rose: 'stroke-rose-500',
  slate: 'stroke-slate-300',
}
const BAR_COLOURS = {
  emerald: 'bg-emerald-500',
  amber: 'bg-amber-500',
  rose: 'bg-rose-500',
  slate: 'bg-slate-300',
}

function Ring({ rate }) {
  const radius = 52
  const length = 2 * Math.PI * radius
  const { label, tone } = visibilityLevel(rate)
  return (
    <div className="flex flex-col items-center gap-3">
      <div className="relative size-44">
        <svg viewBox="0 0 120 120" className="size-full -rotate-90" aria-hidden="true">
          <circle cx="60" cy="60" r={radius} fill="none" strokeWidth="11" className="stroke-slate-100" />
          {rate > 0 && (
            <circle
              cx="60"
              cy="60"
              r={radius}
              fill="none"
              strokeWidth="11"
              strokeLinecap="round"
              strokeDasharray={length}
              strokeDashoffset={length * (1 - rate)}
              className={RING_COLOURS[tone]}
            />
          )}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-4xl font-semibold tracking-tight tabular-nums">
            {formatPercent(rate)}
          </span>
          <span className="text-xs font-medium text-slate-500">Share-of-Voice</span>
        </div>
      </div>
      <Badge tone={tone}>{label === 'Not measured' ? label : `${label} visibility`}</Badge>
    </div>
  )
}

function Metric({ label, value, context }) {
  return (
    <div className="rounded-xl border border-slate-200/80 px-4 py-3">
      <dt className="text-sm text-slate-500">{label}</dt>
      <dd className="mt-1 text-3xl font-semibold tracking-tight tabular-nums">{value}</dd>
      <dd className="mt-1 text-xs text-slate-500">{context}</dd>
    </div>
  )
}

export default function ShareOfVoice({ brand, summary, performance, displacement }) {
  const {
    total_queries: total,
    mentioned,
    mention_rate: rate,
    simulated,
    model_only_queries: modelOnlyQueries = 0,
  } = summary
  const omitted = total - mentioned
  const topCompetitors = displacement?.topCompetitors ?? []
  const displacementSummary = displacement?.summary ?? null
  const showDisplacement = topCompetitors.length > 0 || Boolean(displacementSummary)

  return (
    <Card
      title="AI Share-of-Voice & Visibility Performance"
      description={performanceSummary(brand, performance)}
      aside={simulated
        ? <Badge tone="amber">Simulated data</Badge>
        : modelOnlyQueries > 0 && <Badge tone="amber">Includes model-only results</Badge>}
    >
      {simulated || total === 0 ? (
        <div className="m-6 rounded-xl border border-amber-200 bg-amber-50 px-5 py-4 text-sm text-amber-950">
          <p className="font-semibold">{simulated ? 'Preview only — simulated visibility' : 'Visibility not measured'}</p>
          <p className="mt-1">{simulated
            ? 'These synthetic results are excluded from visibility scores, comparisons, and recommendations.'
            : 'No live search-grounded results are available. Configure the search provider and rerun this audit to measure GEO visibility.'}</p>
        </div>
      ) : (
      <div className="grid gap-8 p-6 lg:grid-cols-[14rem_1fr] lg:items-center">
        <Ring rate={rate} />
        <div className="space-y-6">
          <dl className="grid gap-3 sm:grid-cols-3">
            <Metric label="Queries analyzed" value={total} context="Unbranded consumer searches" />
            <Metric
              label="Brand mentions"
              value={mentioned}
              context={`${brand} named in ${mentioned} of ${total} answers`}
            />
            <Metric
              label="Omissions"
              value={omitted}
              context={omitted ? 'Answers that leave the brand out' : 'No omissions found'}
            />
          </dl>
          <ul aria-label="Visibility by intent" className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-6">
            {performance.map((item) => {
              const { tone } = visibilityLevel(item.rate)
              return (
                <li key={item.type} className="rounded-xl bg-slate-50 px-3 py-3">
                  <p className="text-sm font-medium text-slate-700">{titleCase(item.type)}</p>
                  <p className="mt-1 text-lg font-semibold tabular-nums">
                    {formatPercent(item.rate)}
                  </p>
                  <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-200" aria-hidden="true">
                    <div
                      className={`h-full rounded-full ${BAR_COLOURS[tone]}`}
                      style={{ width: `${(item.rate ?? 0) * 100}%` }}
                    />
                  </div>
                  <p className="mt-1.5 text-xs text-slate-500">
                    {item.total ? `${item.mentioned} of ${item.total} mentioned` : 'No queries'}
                  </p>
                </li>
              )
            })}
          </ul>
          {showDisplacement && (
            <div className="rounded-xl border border-rose-200/80 bg-rose-50/50 px-4 py-3.5">
              <p className="text-xs font-semibold tracking-wide text-rose-900 uppercase">
                Competitor displacement across omitted queries
              </p>
              {topCompetitors.length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  {topCompetitors.map(({ name, count }) => (
                    <Badge key={name} tone="rose">
                      {name} · {count} {count === 1 ? 'query' : 'queries'}
                    </Badge>
                  ))}
                </div>
              )}
              {displacementSummary && (
                <p className="mt-2 text-sm text-slate-700">{displacementSummary}</p>
              )}
            </div>
          )}
        </div>
      </div>
      )}
      <p className="border-t border-slate-100 px-6 py-3 text-xs text-slate-500">
        Share-of-Voice here is the share of analyzed queries that mention {brand}. It does not compare
        against competitor mentions.
        {simulated && ' Synthetic data is not a measurement and is excluded from recommendations.'}
        {modelOnlyQueries > 0 && ` ${modelOnlyQueries} successful query evaluations used Gemini without Google Search; these are model recommendations, not observed search-grounded results.`}
      </p>
    </Card>
  )
}
