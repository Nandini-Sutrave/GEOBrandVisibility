import { useMemo, useState } from 'react'
import { formatDateTime, safeHttpUrl, titleCase } from '../format.js'
import { IconSearch } from './Icons.jsx'
import { Badge, Card, EmptyState, primaryButton, secondaryButton } from './ui.jsx'

const STATUS_CHIP = {
  completed: ['Completed', 'emerald'],
  partial: ['Partial', 'amber'],
  failed: ['Failed', 'rose'],
  running: ['Processing', 'indigo'],
  pending: ['Pending', 'slate'],
}

function formatVisibilityCell(item) {
  if (
    (item.visibility_mode === 'grounded' || item.visibility_mode === 'ai_recommendations' || item.visibility_mode === 'model_preview') &&
    item.mention_rate !== null &&
    item.mention_rate !== undefined
  ) {
    return `${Math.round(item.mention_rate * 100)}% Mentioned`
  }
  if (item.visibility_mode === 'ai_recommendations' || item.visibility_mode === 'model_preview') {
    return 'AI recommendations'
  }
  return 'Not Measured'
}

function hostFromUrl(url) {
  const safe = safeHttpUrl(url)
  if (!safe) return '—'
  try {
    return new URL(safe).hostname.replace(/^www\./, '')
  } catch {
    return '—'
  }
}

export default function PastAuditsView({
  history,
  activeReportId,
  busy,
  onOpenReport,
  onRunAgainFromHistory,
  onStartNewAudit,
}) {
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortOrder, setSortOrder] = useState('newest')

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return [...history]
      .filter((item) => {
        if (statusFilter !== 'all' && item.status !== statusFilter) return false
        if (!q) return true
        const hay = `${item.brand_name ?? ''} ${item.target_url ?? ''} ${item.category ?? ''}`.toLowerCase()
        return hay.includes(q)
      })
      .sort((a, b) => {
        const diff = new Date(b.created_at) - new Date(a.created_at)
        return sortOrder === 'newest' ? diff : -diff
      })
  }, [history, search, statusFilter, sortOrder])

  return (
    <div className="animate-fade-in-up space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-extrabold tracking-tight text-[#172033] sm:text-[32px] dark:text-[#F8FAFC]">
            Audit History
          </h1>
          <p className="mt-1 text-sm text-[#64748B] dark:text-[#94A3B8]">
            View and manage your previous website audits.
          </p>
        </div>
        <button
          type="button"
          onClick={onStartNewAudit}
          className={primaryButton}
        >
          Start New Audit
        </button>
      </div>

      {/* Filters: Search by brand/domain, Status, Sort by date */}
      {history.length > 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-[#E2E8F0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between dark:border-[#334155] dark:bg-[#151E30]">
          <div className="relative w-full sm:max-w-xs">
            <IconSearch className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
            <input
              type="search"
              aria-label="Search by brand or domain"
              placeholder="Search by brand or domain…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full rounded-xl border border-[#E2E8F0] bg-[#F4F6FB] py-2 pr-3.5 pl-9 text-sm text-[#172033] placeholder:text-[#64748B] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC] dark:placeholder:text-[#94A3B8] dark:focus:border-[#8B5CF6]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filter by status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#172033] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#F8FAFC]"
            >
              <option value="all">All statuses</option>
              <option value="completed">Completed</option>
              <option value="partial">Partial</option>
              <option value="failed">Failed</option>
              <option value="running">Processing</option>
            </select>

            <select
              aria-label="Sort by date"
              value={sortOrder}
              onChange={(e) => setSortOrder(e.target.value)}
              className="rounded-xl border border-[#E2E8F0] bg-white px-3 py-2 text-xs font-semibold text-[#172033] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#F8FAFC]"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
            </select>
          </div>
        </div>
      )}

      <Card>
        {history.length === 0 ? (
          <EmptyState
            title="No audit history available"
            action={
              <button type="button" onClick={onStartNewAudit} className={primaryButton}>
                Start New Audit
              </button>
            }
          >
            Your completed website audits will appear here.
          </EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState
            title="No audits match your filters"
            action={
              <button
                type="button"
                onClick={() => {
                  setSearch('')
                  setStatusFilter('all')
                }}
                className={secondaryButton}
              >
                Clear filters
              </button>
            }
          />
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#EEF2F8]/60 text-xs font-bold tracking-wider text-[#64748B] uppercase dark:border-[#334155] dark:bg-[#101827] dark:text-[#94A3B8]">
                    <th className="px-5 py-3.5">Brand</th>
                    <th className="px-4 py-3.5">Website URL</th>
                    <th className="px-4 py-3.5">Category</th>
                    <th className="px-4 py-3.5">Audit date</th>
                    <th className="px-4 py-3.5">Pages</th>
                    <th className="px-4 py-3.5">AI visibility</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-5 py-3.5 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                  {filtered.map((item) => {
                    const [statusLabel, statusTone] = STATUS_CHIP[item.status] ?? ['Unknown', 'slate']
                    const isCurrent = item.id === activeReportId
                    const incomplete = ['running', 'pending'].includes(item.status)
                    return (
                      <tr
                        key={item.id}
                        className={`transition-colors ${
                          isCurrent
                            ? 'bg-violet-50/40 dark:bg-[#8B5CF6]/10'
                            : 'hover:bg-[#EEF2F8]/50 dark:hover:bg-[#1B263A]/50'
                        }`}
                      >
                        <td className="px-5 py-4 font-bold text-[#172033] dark:text-[#F8FAFC]">
                          <div className="flex items-center gap-2">
                            <span>{item.brand_name}</span>
                            {isCurrent && <Badge tone="violet">Open</Badge>}
                          </div>
                        </td>
                        <td className="px-4 py-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {hostFromUrl(item.target_url)}
                        </td>
                        <td className="px-4 py-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {titleCase(item.category)}
                        </td>
                        <td className="px-4 py-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {formatDateTime(item.created_at)}
                        </td>
                        <td className="px-4 py-4 font-semibold tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                          {item.products_audited ?? 0}
                        </td>
                        <td className="px-4 py-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {formatVisibilityCell(item)}
                        </td>
                        <td className="px-4 py-4">
                          <Badge tone={statusTone}>{statusLabel}</Badge>
                        </td>
                        <td className="px-5 py-4 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onOpenReport(item.id)}
                              className={`${secondaryButton} px-3 py-1.5 text-xs`}
                            >
                              {incomplete ? 'Continue Audit' : 'View Report'}
                            </button>
                            {onRunAgainFromHistory && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => onRunAgainFromHistory(item)}
                                className="rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[#7C3AED] hover:bg-[#EEF2F8] dark:text-[#8B5CF6] dark:hover:bg-[#1B263A]"
                              >
                                Run Again
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Tablet/Mobile Cards */}
            <ul className="divide-y divide-[#E2E8F0] lg:hidden dark:divide-[#334155]">
              {filtered.map((item) => {
                const [statusLabel, statusTone] = STATUS_CHIP[item.status] ?? ['Unknown', 'slate']
                const incomplete = ['running', 'pending'].includes(item.status)
                return (
                  <li key={item.id} className="space-y-3 p-5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                          {item.brand_name}
                        </p>
                        <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {hostFromUrl(item.target_url)} · {titleCase(item.category)}
                        </p>
                      </div>
                      <Badge tone={statusTone}>{statusLabel}</Badge>
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                      <span>{formatDateTime(item.created_at)}</span>
                      <span>Pages: {item.products_audited ?? 0}</span>
                      <span>AI: {formatVisibilityCell(item)}</span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onOpenReport(item.id)}
                        className={`${secondaryButton} px-3 py-1.5 text-xs`}
                      >
                        {incomplete ? 'Continue Audit' : 'View Report'}
                      </button>
                      {onRunAgainFromHistory && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => onRunAgainFromHistory(item)}
                          className="rounded-xl px-3 py-1.5 text-xs font-semibold text-[#7C3AED] hover:bg-[#EEF2F8] dark:text-[#8B5CF6] dark:hover:bg-[#1B263A]"
                        >
                          Run Again
                        </button>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </Card>
    </div>
  )
}
