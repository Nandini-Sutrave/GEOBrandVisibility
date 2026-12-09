import { useState } from 'react'
import {
  IconAlert,
  IconArrowDown,
  IconArrowRight,
  IconCheckCircle,
  IconFileText,
  IconGlobe,
  IconLayers,
  IconRefresh,
  IconShield,
  IconWrench,
} from './Icons.jsx'
import { Badge, Card, focusRing } from './ui.jsx'

const STATUS_STYLES = {
  Completed: {
    badgeTone: 'emerald',
    ring: 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-500/30 dark:bg-emerald-500/10',
    iconBg: 'bg-emerald-100 text-[#059669] dark:bg-emerald-500/20 dark:text-emerald-300',
  },
  'Needs Attention': {
    badgeTone: 'amber',
    ring: 'border-amber-200 bg-amber-50/40 dark:border-amber-500/30 dark:bg-amber-500/10',
    iconBg: 'bg-amber-100 text-[#D97706] dark:bg-amber-500/20 dark:text-amber-300',
  },
  'Not Started': {
    badgeTone: 'slate',
    ring: 'border-[#E2E8F0] bg-slate-50/70 dark:border-[#334155] dark:bg-[#1E293B]/60',
    iconBg: 'bg-slate-200/80 text-[#64748B] dark:bg-[#1E293B] dark:text-[#94A3B8]',
  },
  'Not Applicable': {
    badgeTone: 'slate',
    ring: 'border-[#E2E8F0] bg-slate-50/60 dark:border-[#334155] dark:bg-[#1E293B]/40',
    iconBg: 'bg-slate-100 text-slate-400 dark:bg-[#1E293B] dark:text-slate-500',
  },
}

export default function WebsiteJourneyDiagram({
  investigation,
  pagesChecked,
  pagesReady,
  pagesWithGaps,
  findingsCount,
  recommendationsCount,
  previousRun,
}) {
  const [selectedStage, setSelectedStage] = useState(1)

  const hasWebsite = Boolean(investigation?.target_url || investigation?.brand_name)
  const auditCompleted = pagesChecked > 0
  const hasFindings = findingsCount > 0 || pagesWithGaps > 0
  const hasRecommendations = recommendationsCount > 0

  const stages = [
    {
      number: 1,
      title: 'Website Submission',
      targetId: 'section-results',
      icon: IconGlobe,
      status: hasWebsite ? 'Completed' : 'Not Applicable',
      points: [
        investigation?.target_url
          ? investigation.target_url.replace(/^https?:\/\//, '').replace(/\/$/, '')
          : `${investigation?.brand_name ?? 'Store'} selected`,
        'Audit parameters configured',
      ],
    },
    {
      number: 2,
      title: 'Website Audit',
      targetId: 'section-products',
      icon: IconFileText,
      status: auditCompleted ? 'Completed' : 'Needs Attention',
      points: [
        `${pagesChecked} product ${pagesChecked === 1 ? 'page' : 'pages'} checked`,
        auditCompleted ? 'Product & schema data inspected' : 'No category pages confirmed',
      ],
    },
    {
      number: 3,
      title: 'Audit Findings',
      targetId: 'section-findings',
      icon: IconAlert,
      status: !auditCompleted ? 'Not Applicable' : hasFindings ? 'Needs Attention' : 'Completed',
      points: [
        auditCompleted
          ? `${findingsCount} issue ${findingsCount === 1 ? 'group' : 'groups'} detected`
          : 'Awaiting confirmed pages',
        hasFindings ? 'Structured data gaps identified' : 'No missing fields found',
      ],
    },
    {
      number: 4,
      title: 'Website Readiness',
      targetId: 'section-readiness',
      icon: IconShield,
      status: !auditCompleted ? 'Not Applicable' : pagesWithGaps > 0 ? 'Needs Attention' : 'Completed',
      points: [
        auditCompleted ? `${pagesReady} of ${pagesChecked} pages ready` : 'No verified pages yet',
        pagesWithGaps > 0 ? `${pagesWithGaps} requiring attention` : 'Schema verified',
      ],
    },
    {
      number: 5,
      title: 'Recommended Action Plan',
      targetId: 'section-fixes',
      icon: IconLayers,
      status: !auditCompleted ? 'Not Applicable' : hasRecommendations ? 'Completed' : 'Completed',
      points: [
        hasRecommendations
          ? `${recommendationsCount} prioritized ${recommendationsCount === 1 ? 'fix' : 'fixes'}`
          : 'No pending fixes',
        hasRecommendations ? 'Step-by-step updates ready' : 'All checked items verified',
      ],
    },
    {
      number: 6,
      title: 'Implement Improvements',
      targetId: 'section-fixes',
      icon: IconWrench,
      status: hasRecommendations ? 'Not Started' : 'Not Applicable',
      points: [
        'Update missing product facts',
        'Add structured schema tags on site',
      ],
    },
    {
      number: 7,
      title: 'Re-Run Audit',
      targetId: 'section-how-it-worked',
      icon: IconRefresh,
      status: previousRun ? 'Completed' : 'Not Started',
      points: [
        previousRun ? 'Compared against prior run' : 'Recheck store after updates',
        'Verify whether issues are resolved',
      ],
    },
  ]

  function handleStageClick(stage) {
    setSelectedStage(stage.number)
    document.getElementById(stage.targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <Card
      id="section-journey"
      title="Your Website Improvement Journey"
      description="Understand what we checked, what we discovered, and how you can improve your website. Click any stage to jump to its section."
      aside={
        <Badge tone="violet">Interactive 7-stage guide</Badge>
      }
    >
      <div className="p-6 sm:p-7">
        {/* Desktop connected grid (4 top + 3 bottom with directional arrows) & Mobile vertical timeline */}
        <ol className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4 lg:gap-4">
          {stages.map((stage, idx) => {
            const Icon = stage.icon
            const isSelected = selectedStage === stage.number
            const style = STATUS_STYLES[stage.status] ?? STATUS_STYLES['Not Started']
            const showRightArrow = idx < stages.length - 1

            return (
              <li key={stage.number} className="relative flex flex-col lg:flex-row lg:items-stretch">
                <button
                  type="button"
                  onClick={() => handleStageClick(stage)}
                  aria-current={isSelected ? 'step' : undefined}
                  className={`group flex w-full flex-col rounded-2xl border p-4 text-left transition-all hover:-translate-y-0.5 hover:shadow-md ${focusRing} ${
                    isSelected
                      ? 'border-[#6D28D9] bg-violet-50/50 ring-2 ring-[#6D28D9]/25 dark:border-[#8B5CF6] dark:bg-violet-500/15 dark:ring-[#8B5CF6]/30'
                      : `${style.ring} hover:border-[#8B5CF6]/60`
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className={`flex size-7 shrink-0 items-center justify-center rounded-xl transition-transform group-hover:scale-105 ${style.iconBg}`}
                      >
                        <Icon className="size-3.5" />
                      </span>
                      <span className="text-[11px] font-extrabold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
                        Stage {stage.number}
                      </span>
                    </div>
                    <Badge tone={style.badgeTone}>{stage.status}</Badge>
                  </div>

                  <h4 className="mt-3 text-sm font-extrabold text-[#0F172A] dark:text-[#F8FAFC]">
                    {stage.title}
                  </h4>

                  <ul className="mt-2 space-y-1 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    {stage.points.map((pt) => (
                      <li key={pt} className="flex items-start gap-1.5">
                        <IconCheckCircle className="mt-0.5 size-3 shrink-0 opacity-60" />
                        <span className="line-clamp-2">{pt}</span>
                      </li>
                    ))}
                  </ul>
                </button>

                {/* Directional arrows: downward on mobile, right arrow on desktop between nodes */}
                {showRightArrow && (
                  <>
                    <div
                      aria-hidden="true"
                      className="flex justify-center py-1 text-[#8B5CF6] lg:hidden"
                    >
                      <IconArrowDown className="size-4" />
                    </div>
                    <div
                      aria-hidden="true"
                      className={`hidden items-center justify-center pl-2 text-[#8B5CF6] ${
                        idx === 3 ? 'lg:hidden' : 'lg:flex'
                      }`}
                    >
                      <IconArrowRight className="size-4 shrink-0" />
                    </div>
                  </>
                )}
              </li>
            )
          })}
        </ol>
      </div>
    </Card>
  )
}
