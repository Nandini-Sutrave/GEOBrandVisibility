import { Fragment, useState } from 'react'
import { safeHttpUrl, titleCase } from '../format.js'
import { availableIntents } from '../lib/insights.js'
import { Badge, Card, EmptyState, ExternalLink, focusRing, secondaryButton } from './ui.jsx'

const VISIBILITY_FILTERS = [
  ['all', 'All results'],
  ['mentioned', 'Mentioned'],
  ['omitted', 'Omitted'],
]

function matchesVisibility(row, filter) {
  if (filter === 'all') return true
  if (!row.result) return false
  return row.result.brand_mentioned === (filter === 'mentioned')
}

function Status({ result }) {
  if (!result) return <Badge>Not evaluated</Badge>
  if (!result.brand_mentioned) return <Badge tone="rose">Omitted</Badge>
  const modelOnly = result.evaluator?.startsWith('model_only:')
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <Badge tone="emerald">Mentioned</Badge>
      {result.serp_rank !== null && (
        <Badge tone="indigo">{modelOnly ? 'Model rank' : 'SERP rank'} #{result.serp_rank}</Badge>
      )}
    </span>
  )
}

function QueryRow({ row, open, onToggle }) {
  const panelId = `answer-${row.id}`
  const simulated = row.result?.evaluator === 'simulated'
  const modelOnly = row.result?.evaluator?.startsWith('model_only:')
  // The label above the text already says it is simulated.
  const answer = row.result?.llm_output_snippet.replace(/^\[SIMULATED\]\s*/, '')
  const competitors = row.result?.competitors_mentioned ?? []
  const omissionReason = row.result?.omission_reason
  const citedUrls = (row.result?.cited_urls ?? []).map((u) => safeHttpUrl(u)).filter(Boolean)
  return (
    <Fragment>
      <tr className="border-t border-slate-100 align-middle hover:bg-slate-50/70 max-md:flex max-md:flex-wrap max-md:items-center max-md:gap-2 max-md:px-6 max-md:py-3">
        <td className="px-6 py-3 font-medium text-slate-800 max-md:w-full max-md:p-0">{row.query_text}</td>
        <td className="px-3 py-3 max-md:p-0">
          <Badge>{titleCase(row.intent_type)}</Badge>
        </td>
        <td className="px-3 py-3 max-md:p-0">
          <Status result={row.result} />
        </td>
        <td className="px-6 py-3 text-right max-md:w-full max-md:p-0 max-md:text-left">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            aria-label={`${open ? 'Hide' : 'View'} AI response for ${row.query_text}`}
            onClick={onToggle}
            disabled={!row.result}
            className={`inline-flex items-center gap-1 rounded text-sm font-medium whitespace-nowrap text-indigo-700 hover:underline disabled:text-slate-400 ${focusRing}`}
          >
            {open ? 'Hide' : 'View'} response
            <span
              aria-hidden="true"
              className={`transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
            >
              ▾
            </span>
          </button>
        </td>
      </tr>
      <tr className="max-md:block">
        <td colSpan={4} className="p-0 max-md:block">
          <div
            id={panelId}
            inert={!open}
            className={`grid transition-[grid-template-rows,opacity] duration-300 motion-reduce:transition-none ${
              open ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
            }`}
          >
            <div className="overflow-hidden">
              <div className="mx-6 mb-4 space-y-2.5 rounded-xl border border-slate-200/80 bg-slate-50 px-4 py-3">
                <div>
                  <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                    {simulated ? 'Simulated AI response' : modelOnly ? 'Model-only response' : 'AI response'}
                  </p>
                  <p className="mt-1 text-sm break-words text-slate-700">{answer}</p>
                  {modelOnly && (
                    <p className="mt-1 text-xs text-amber-800">
                      Evaluated by Gemini without Google Search grounding.
                    </p>
                  )}
                </div>
                {competitors.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                      Competing brands named
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {competitors.map((comp) => (
                        <Badge key={comp} tone="amber">
                          {comp}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}
                {omissionReason && (
                  <p className="text-xs text-slate-600">
                    <span className="font-semibold text-slate-700">Attribute drivers: </span>
                    {omissionReason}
                  </p>
                )}
                {row.result && (
                  <p className="text-xs text-slate-500">
                    Confidence: {Math.round((row.result.confidence ?? 0) * 100)}% · {simulated ? 'simulated result' : modelOnly ? 'live model-only result' : 'live grounded result'}
                  </p>
                )}
                {citedUrls.length > 0 && (
                  <div>
                    <p className="text-xs font-semibold tracking-wide text-slate-500 uppercase">
                      Grounded web citations
                    </p>
                    <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                      {citedUrls.map((href) => (
                        <li key={href}>
                          <ExternalLink href={href} label={`Open cited source ${href}`}>
                            <span className="max-w-xs truncate">{href.replace(/^https?:\/\//, '')}</span>
                          </ExternalLink>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>
          </div>
        </td>
      </tr>
    </Fragment>
  )
}

export default function IntentMatrix({ rows }) {
  const [search, setSearch] = useState('')
  const [intent, setIntent] = useState('all')
  const [visibility, setVisibility] = useState('all')
  const [openId, setOpenId] = useState(null)

  const needle = search.trim().toLowerCase()
  const visible = rows.filter(
    (row) =>
      (intent === 'all' || row.intent_type === intent) &&
      matchesVisibility(row, visibility) &&
      row.query_text.toLowerCase().includes(needle),
  )
  const filtered = needle !== '' || intent !== 'all' || visibility !== 'all'

  function reset() {
    setSearch('')
    setIntent('all')
    setVisibility('all')
  }

  return (
    <Card
      title="AI Search Intent Analysis & Matrix"
      description="The questions shoppers ask, and whether the brand appears in each answer."
      aside={
        <p role="status" className="text-sm text-slate-500">
          {visible.length} of {rows.length} queries
        </p>
      }
    >
      <div className="space-y-3 border-b border-slate-100 px-6 py-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <input
            type="search"
            aria-label="Search queries"
            placeholder="Search queries"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm placeholder:text-slate-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 focus:outline-none sm:max-w-sm"
          />
          <div role="group" aria-label="Filter by visibility" className="inline-flex self-start rounded-lg bg-slate-100 p-1">
            {VISIBILITY_FILTERS.map(([value, label]) => (
              <button
                key={value}
                type="button"
                aria-pressed={visibility === value}
                onClick={() => setVisibility(value)}
                className={`rounded-md px-3 py-1 text-sm font-medium whitespace-nowrap ${focusRing} ${
                  visibility === value ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <div role="group" aria-label="Filter by intent" className="flex flex-wrap gap-2">
          {['all', ...availableIntents(rows)].map((value) => (
            <button
              key={value}
              type="button"
              aria-pressed={intent === value}
              onClick={() => setIntent(value)}
              className={`rounded-full border px-3 py-1 text-sm font-medium ${focusRing} ${
                intent === value
                  ? 'border-indigo-600 bg-indigo-600 text-white'
                  : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
              }`}
            >
              {value === 'all' ? 'All intents' : titleCase(value)}
            </button>
          ))}
        </div>
      </div>

      {visible.length === 0 ? (
        <EmptyState title={rows.length ? 'No queries match these filters' : 'No queries available'}>
          {filtered && (
            <button type="button" onClick={reset} className={`mt-2 ${secondaryButton}`}>
              Clear filters
            </button>
          )}
        </EmptyState>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm max-md:block">
            <thead className="bg-slate-50 text-xs font-semibold text-slate-500 max-md:sr-only">
              <tr>
                <th scope="col" className="px-6 py-3">Search query</th>
                <th scope="col" className="px-3 py-3">Intent</th>
                <th scope="col" className="px-3 py-3">Brand visibility</th>
                <th scope="col" className="px-6 py-3 text-right">AI response</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {visible.map((row) => (
                <QueryRow
                  key={row.id}
                  row={row}
                  open={openId === row.id}
                  onToggle={() => setOpenId(openId === row.id ? null : row.id)}
                />
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  )
}
