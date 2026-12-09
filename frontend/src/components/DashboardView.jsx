import { formatDateTime, safeHttpUrl, titleCase } from '../format.js'
import {
  IconAlert,
  IconArrowRight,
  IconCheckCircle,
  IconFileText,
  IconGlobe,
  IconLayers,
  IconSparkles,
} from './Icons.jsx'
import { Badge, Card, EmptyState, primaryButton, secondaryButton } from './ui.jsx'

const STATUS_META = {
  completed: ['Completed', 'emerald'],
  partial: ['Partial', 'amber'],
  failed: ['Failed', 'rose'],
  running: ['Processing', 'indigo'],
  pending: ['Pending', 'slate'],
}

function hostFromUrl(url) {
  const safe = safeHttpUrl(url)
  if (!safe) return null
  try {
    return new URL(safe).hostname.replace(/^www\./, '')
  } catch {
    return null
  }
}

export default function DashboardView({
  history = [],
  busy = false,
  onStartNewAudit,
  onOpenReport,
  onOpenHistory,
}) {
  const totalAudits = history.length
  const uniqueWebsites = new Set(
    history.map((item) => hostFromUrl(item.target_url) || String(item.brand_name || '').toLowerCase()).filter(Boolean),
  ).size
  const totalIssuesDetected = history.reduce((sum, item) => sum + (item.issues_count ?? item.pages_with_gaps ?? 0), 0)
  const completedReports = history.filter((item) =>
    ['completed', 'partial'].includes(item.status),
  ).length

  const recentAudits = [...history]
    .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
    .slice(0, 5)

  const stats = [
    {
      label: 'Total Audits',
      value: totalAudits,
      note: 'All audits started in this workspace',
      icon: IconLayers,
      tone: 'bg-violet-50 text-[#7C3AED] dark:bg-[#8B5CF6]/15 dark:text-[#A78BFA]',
    },
    {
      label: 'Websites Analyzed',
      value: uniqueWebsites,
      note: 'Unique brand domains inspected',
      icon: IconGlobe,
      tone: 'bg-blue-50 text-blue-600 dark:bg-[#3B82F6]/15 dark:text-blue-300',
    },
    {
      label: 'Issues Detected',
      value: totalIssuesDetected,
      note: 'Verified findings across recent audits',
      icon: IconAlert,
      tone: 'bg-amber-50 text-[#D97706] dark:bg-[#F59E0B]/15 dark:text-amber-300',
    },
    {
      label: 'Reports Generated',
      value: completedReports,
      note: 'Completed or partial audit reports ready',
      icon: IconFileText,
      tone: 'bg-emerald-50 text-[#059669] dark:bg-[#10B981]/15 dark:text-emerald-300',
    },
  ]

  return (
    <div className="animate-fade-in-up space-y-8">
      {/* 5.1 Welcome Section */}
      <section className="overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white p-6 shadow-xs sm:p-8 dark:border-[#334155] dark:bg-[#151E30]">
        <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-2xl">
            <Badge tone="violet">
              <IconSparkles className="size-3.5" />
              GEO Audit Workspace
            </Badge>
            <h1 className="mt-3 text-[28px] leading-tight font-extrabold tracking-tight text-[#172033] sm:text-[34px] dark:text-[#F8FAFC]">
              Understand how your brand performs in AI-powered search.
            </h1>
            <p className="mt-2.5 text-[15px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Analyze website readiness, discover structured-data gaps and evaluate how AI assistants represent your brand.
            </p>
          </div>
          <div className="shrink-0">
            <button
              type="button"
              onClick={onStartNewAudit}
              disabled={busy}
              className={`${primaryButton} px-6 py-3 text-base`}
            >
              Start New Audit
              <IconArrowRight className="size-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 5.2 Dashboard Statistics */}
      <section aria-label="Dashboard statistics" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat) => {
          const Icon = stat.icon
          return (
            <div
              key={stat.label}
              className="rounded-2xl border border-[#E2E8F0] bg-white p-5 shadow-2xs transition-colors dark:border-[#334155] dark:bg-[#151E30]"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold tracking-wide text-[#64748B] uppercase dark:text-[#94A3B8]">
                  {stat.label}
                </p>
                <span className={`flex size-8 items-center justify-center rounded-xl ${stat.tone}`}>
                  <Icon className="size-4" />
                </span>
              </div>
              <p className="mt-3 text-3xl font-extrabold tracking-tight tabular-nums text-[#172033] dark:text-[#F8FAFC]">
                {stat.value}
              </p>
              <p className="mt-1.5 text-xs text-[#64748B] dark:text-[#94A3B8]">{stat.note}</p>
            </div>
          )
        })}
      </section>

      {/* 5.3 Recent Audits / 5.4 Empty State */}
      <Card
        title="Recent Audits"
        description="Your latest website readiness and brand visibility evaluations."
        aside={
          history.length > 0 && (
            <button type="button" onClick={onOpenHistory} className={secondaryButton}>
              View All
            </button>
          )
        }
      >
        {recentAudits.length === 0 ? (
          <EmptyState
            title="No audits yet"
            action={
              <button type="button" onClick={onStartNewAudit} className={primaryButton}>
                Start Your First Audit
              </button>
            }
          >
            Start your first GEO audit to discover how your website performs in AI-powered search.
          </EmptyState>
        ) : (
          <>
            {/* Desktop table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E2E8F0] bg-[#EEF2F8]/50 text-xs font-bold tracking-wider text-[#64748B] uppercase dark:border-[#334155] dark:bg-[#101827] dark:text-[#94A3B8]">
                    <th className="px-6 py-3.5">Website</th>
                    <th className="px-4 py-3.5">Brand</th>
                    <th className="px-4 py-3.5">Category</th>
                    <th className="px-4 py-3.5">Audit date</th>
                    <th className="px-4 py-3.5">Status</th>
                    <th className="px-6 py-3.5 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E2E8F0] dark:divide-[#334155]">
                  {recentAudits.map((item) => {
                    const [label, tone] = STATUS_META[item.status] ?? ['Unknown', 'slate']
                    const host = hostFromUrl(item.target_url) || 'Official domain'
                    const incomplete = ['running', 'pending'].includes(item.status)
                    return (
                      <tr
                        key={item.id}
                        onClick={() => !busy && onOpenReport(item.id)}
                        className="cursor-pointer transition-colors hover:bg-[#EEF2F8]/60 dark:hover:bg-[#1B263A]/60"
                      >
                        <td className="px-6 py-4 font-medium text-[#172033] dark:text-[#F8FAFC]">
                          {host}
                        </td>
                        <td className="px-4 py-4 font-semibold text-[#172033] dark:text-[#F8FAFC]">
                          {item.brand_name}
                        </td>
                        <td className="px-4 py-4 text-[#64748B] dark:text-[#94A3B8]">
                          {titleCase(item.category)}
                        </td>
                        <td className="px-4 py-4 text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {formatDateTime(item.created_at)}
                        </td>
                        <td className="px-4 py-4">
                          <Badge tone={tone}>
                            <IconCheckCircle className="size-3" />
                            {label}
                          </Badge>
                        </td>
                        <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onOpenReport(item.id)}
                            className={`${secondaryButton} px-3 py-1.5 text-xs`}
                          >
                            {incomplete ? 'Continue' : 'View Report'}
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile card list */}
            <ul className="divide-y divide-[#E2E8F0] md:hidden dark:divide-[#334155]">
              {recentAudits.map((item) => {
                const [label, tone] = STATUS_META[item.status] ?? ['Unknown', 'slate']
                const host = hostFromUrl(item.target_url) || 'Official domain'
                const incomplete = ['running', 'pending'].includes(item.status)
                return (
                  <li key={item.id} className="space-y-3 p-5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-base font-bold text-[#172033] dark:text-[#F8FAFC]">
                          {item.brand_name}
                        </p>
                        <p className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                          {host} · {titleCase(item.category)}
                        </p>
                      </div>
                      <Badge tone={tone}>{label}</Badge>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">
                        {formatDateTime(item.created_at)}
                      </span>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => onOpenReport(item.id)}
                        className={`${secondaryButton} px-3 py-1.5 text-xs`}
                      >
                        {incomplete ? 'Continue' : 'View Report'}
                      </button>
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
