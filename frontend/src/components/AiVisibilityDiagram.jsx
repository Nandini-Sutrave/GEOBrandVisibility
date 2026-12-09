import { safeHttpUrl, titleCase } from '../format.js'
import {
  availableIntents,
  classifyVisibility,
  competitorDisplacement,
  isGroundedResult,
} from '../lib/insights.js'
import {
  IconArrowDown,
  IconArrowRight,
  IconBarChart,
  IconLink,
  IconSearch,
  IconShield,
  IconSparkles,
} from './Icons.jsx'
import { Badge, Card, focusRing } from './ui.jsx'

function hostnameOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '').toLowerCase()
  } catch {
    return ''
  }
}

export default function AiVisibilityDiagram({
  brand,
  targetUrl,
  visibility,
  rows = [],
  actions = [],
}) {
  const vis = classifyVisibility(visibility, brand)
  const records = visibility?.records ?? []
  const groundedRecords = records.filter(isGroundedResult)
  const isLiveMeasured = vis.mode === 'grounded' && groundedRecords.length > 0

  const topics = availableIntents(rows)
  const displacement = competitorDisplacement(records, actions)

  // Real metrics strictly from live Search-grounded records (never simulated/preview)
  const ranks = groundedRecords
    .map((r) => r.serp_rank)
    .filter((rank) => typeof rank === 'number' && rank >= 1)
  const avgPosition = ranks.length > 0 ? (ranks.reduce((a, b) => a + b, 0) / ranks.length).toFixed(1) : null

  const allCitations = groundedRecords.flatMap((r) => (r.cited_urls ?? []).map(safeHttpUrl).filter(Boolean))
  const uniqueCitationHosts = [...new Set(allCitations.map(hostnameOf).filter(Boolean))]
  const targetHost = targetUrl ? hostnameOf(targetUrl) : ''
  const targetCitedCount = targetHost
    ? groundedRecords.filter((r) =>
        (r.cited_urls ?? []).some((u) => hostnameOf(u) === targetHost),
      ).length
    : null
  const citationRatePct =
    isLiveMeasured && groundedRecords.length > 0
      ? Math.round(
          (groundedRecords.filter((r) => (r.cited_urls ?? []).length > 0).length /
            groundedRecords.length) *
            100,
        )
      : null

  const statusTone = isLiveMeasured ? 'emerald' : vis.mode === 'model_preview' ? 'amber' : 'slate'
  const statusLabel = isLiveMeasured
    ? 'Live Search-grounded'
    : vis.mode === 'model_preview'
      ? 'Preview only · not measured'
      : 'Not measured'

  const stages = [
    {
      number: 1,
      title: 'Shopper Questions',
      icon: IconSearch,
      tone: rows.length > 0 ? 'indigo' : 'slate',
      badge: `${rows.length} questions`,
      lines: [
        topics.length > 0
          ? topics.slice(0, 3).map(titleCase).join(' · ')
          : 'Discovery · Comparison · Price',
        topics.length > 3 ? `+ ${topics.length - 3} more shopper categories` : 'Everyday unbranded prompts',
      ],
    },
    {
      number: 2,
      title: 'AI-Generated Answers',
      icon: IconSparkles,
      tone: statusTone,
      badge: isLiveMeasured
        ? `${groundedRecords.length} live`
        : vis.mode === 'model_preview'
          ? `${vis.modelOnlyCount} preview`
          : '0 evaluated',
      lines: [
        isLiveMeasured
          ? 'Google Search-grounded Gemini answers'
          : vis.mode === 'model_preview'
            ? 'Model preview only (no live Search)'
            : 'Live Search assessment not performed',
        vis.mode === 'model_preview'
          ? 'Excluded from visibility scores'
          : isLiveMeasured
            ? 'Real-time search evidence captured'
            : 'Configure live Search to measure',
      ],
    },
    {
      number: 3,
      title: 'Brand Analysis',
      icon: IconShield,
      tone: isLiveMeasured ? (vis.mentionedCount > 0 ? 'emerald' : 'amber') : 'slate',
      badge: isLiveMeasured ? `${vis.mentionedCount} mentions` : 'Not measured',
      lines: isLiveMeasured
        ? [
            `${brand} named in ${vis.mentionedCount} of ${vis.searchGroundedCount} answers`,
            displacement.topCompetitors.length > 0
              ? `Competitors: ${displacement.topCompetitors.slice(0, 2).map((c) => c.name).join(', ')}`
              : 'No competing brands recorded',
          ]
        : [
            'Brand mention & ranking check paused',
            'Requires live Search-grounded results',
          ],
    },
    {
      number: 4,
      title: 'Citation Analysis',
      icon: IconLink,
      tone: isLiveMeasured ? 'blue' : 'slate',
      badge: isLiveMeasured ? `${allCitations.length} sources` : 'Not measured',
      lines: isLiveMeasured
        ? [
            uniqueCitationHosts.length > 0
              ? `${uniqueCitationHosts.length} unique ${uniqueCitationHosts.length === 1 ? 'domain' : 'domains'} cited`
              : 'No external URLs cited',
            targetCitedCount !== null
              ? `Official site cited in ${targetCitedCount} ${targetCitedCount === 1 ? 'answer' : 'answers'}`
              : 'Citation provenance tracked',
          ]
        : [
            'Source URL citations unavailable',
            'Available only with live Search grounding',
          ],
    },
    {
      number: 5,
      title: 'AI Visibility Results',
      icon: IconBarChart,
      tone: isLiveMeasured ? 'emerald' : 'slate',
      badge: isLiveMeasured ? `${Math.round((vis.mentionRate ?? 0) * 100)}% Share-of-Voice` : 'Not measured',
      lines: isLiveMeasured
        ? [
            avgPosition ? `Avg. Search position: #${avgPosition}` : 'Mention rate & share of voice computed',
            citationRatePct !== null ? `Citation coverage: ${citationRatePct}% of answers` : 'Verified live measurements',
          ]
        : [
            'AI Visibility Not Measured',
            'Preview/simulated data never counted',
          ],
    },
  ]

  function jumpToAnswers() {
    document.getElementById('section-ai-answers')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <Card
      id="section-ai-diagram"
      title="How Your Brand Appears in AI Search"
      description="Understand how AI assistants respond to shopper questions and whether your brand gets mentioned or recommended."
      aside={<Badge tone={statusTone}>{statusLabel}</Badge>}
    >
      <div className="space-y-6 p-6 sm:p-7">
        {/* 5-Stage Connected AI Visibility Pipeline */}
        <ol className="grid grid-cols-1 gap-3 lg:grid-cols-5 lg:gap-2">
          {stages.map((stage, idx) => {
            const Icon = stage.icon
            const isLast = idx === stages.length - 1
            return (
              <li key={stage.number} className="flex flex-col lg:flex-row lg:items-stretch">
                <button
                  type="button"
                  onClick={jumpToAnswers}
                  className={`group flex w-full flex-col rounded-2xl border border-[#E2E8F0] bg-slate-50/70 p-4 text-left transition-all hover:-translate-y-0.5 hover:border-[#8B5CF6] hover:bg-white hover:shadow-sm dark:border-[#334155] dark:bg-[#1E293B]/60 dark:hover:border-[#8B5CF6] dark:hover:bg-[#1E293B] ${focusRing}`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="inline-flex size-7 items-center justify-center rounded-xl bg-indigo-50 text-[#6D28D9] dark:bg-violet-500/20 dark:text-[#8B5CF6]">
                      <Icon className="size-3.5" />
                    </span>
                    <Badge tone={stage.tone}>{stage.badge}</Badge>
                  </div>

                  <p className="mt-3 text-[10px] font-extrabold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                    Stage {stage.number}
                  </p>
                  <h4 className="mt-0.5 text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                    {stage.title}
                  </h4>

                  <ul className="mt-2 space-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {stage.lines.map((line) => (
                      <li key={line} className="leading-snug">
                        {line}
                      </li>
                    ))}
                  </ul>
                </button>

                {!isLast && (
                  <>
                    <div aria-hidden="true" className="flex justify-center py-1 text-[#8B5CF6] lg:hidden">
                      <IconArrowDown className="size-4" />
                    </div>
                    <div aria-hidden="true" className="hidden items-center justify-center px-1 text-[#8B5CF6] lg:flex">
                      <IconArrowRight className="size-4 shrink-0" />
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ol>

        {/* Honest Summary Strip: Real Live Metrics OR Clear Explanation */}
        {isLiveMeasured ? (
          <div className="grid gap-3 rounded-2xl border border-emerald-200/80 bg-emerald-50/40 p-4 sm:grid-cols-4 dark:border-emerald-500/30 dark:bg-emerald-500/10">
            <div>
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">Brand mention rate</p>
              <p className="mt-1 text-xl font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                {Math.round((vis.mentionRate ?? 0) * 100)}%
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">Questions mentioned</p>
              <p className="mt-1 text-xl font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                {vis.mentionedCount} / {vis.searchGroundedCount}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">Avg. mention position</p>
              <p className="mt-1 text-xl font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                {avgPosition ? `#${avgPosition}` : '—'}
              </p>
            </div>
            <div>
              <p className="text-xs font-semibold text-[#64748B] dark:text-[#94A3B8]">Answers with citations</p>
              <p className="mt-1 text-xl font-extrabold tabular-nums text-[#0F172A] dark:text-[#F8FAFC]">
                {citationRatePct !== null ? `${citationRatePct}%` : '—'}
              </p>
            </div>
          </div>
        ) : (
          <div className="rounded-2xl border border-[#E2E8F0] bg-slate-50/80 px-5 py-4 text-sm dark:border-[#334155] dark:bg-[#1E293B]/60">
            <p className="font-bold text-[#0F172A] dark:text-[#F8FAFC]">
              {vis.mode === 'model_preview'
                ? 'AI Visibility Not Measured (Preview Responses Only)'
                : 'AI Visibility Assessment Not Performed'}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              {vis.mode === 'model_preview'
                ? 'Preview answers from Gemini without live Google Search grounding are shown below for exploration only and are never counted as real brand visibility scores or rankings.'
                : 'Live Google Search grounding was not available for this audit run. Configure a Gemini API key with Google Search grounding enabled and re-run the audit to measure mention rates, recommendations, and citations.'}
            </p>
          </div>
        )}
      </div>
    </Card>
  )
}
