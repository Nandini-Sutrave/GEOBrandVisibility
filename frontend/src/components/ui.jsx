// Shared SaaS design system primitives aligned with centralized Light & Dark theme tokens.
import { IconCheckCircle, IconInfo } from './Icons.jsx'

const TONES = {
  slate:
    'bg-slate-100 text-[#64748B] ring-slate-500/15 dark:bg-[#1B263A] dark:text-[#94A3B8] dark:ring-[#334155]',
  violet:
    'bg-violet-50 text-[#7C3AED] ring-violet-600/20 dark:bg-[#8B5CF6]/15 dark:text-[#A78BFA] dark:ring-[#8B5CF6]/30',
  indigo:
    'bg-indigo-50 text-[#6366F1] ring-indigo-600/20 dark:bg-[#6366F1]/15 dark:text-indigo-300 dark:ring-[#6366F1]/30',
  emerald:
    'bg-emerald-50 text-[#059669] ring-emerald-600/20 dark:bg-[#10B981]/15 dark:text-emerald-300 dark:ring-[#10B981]/30',
  amber:
    'bg-amber-50 text-[#D97706] ring-amber-600/25 dark:bg-[#F59E0B]/15 dark:text-amber-300 dark:ring-[#F59E0B]/30',
  rose:
    'bg-rose-50 text-[#DC2626] ring-rose-600/20 dark:bg-[#EF4444]/15 dark:text-rose-300 dark:ring-[#EF4444]/30',
  blue:
    'bg-blue-50 text-blue-700 ring-blue-600/20 dark:bg-[#3B82F6]/15 dark:text-blue-300 dark:ring-[#3B82F6]/30',
}

export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C3AED] dark:focus-visible:outline-[#8B5CF6]'

export const primaryButton = `inline-flex items-center justify-center gap-2 rounded-xl bg-[#7C3AED] px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-all hover:bg-[#6D28D9] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-55 dark:bg-[#8B5CF6] dark:hover:bg-[#7C3AED] ${focusRing}`

export const secondaryButton = `inline-flex items-center justify-center gap-1.5 rounded-xl border border-[#E2E8F0] bg-white px-3.5 py-2 text-sm font-medium text-[#172033] shadow-2xs transition-all hover:bg-[#EEF2F8] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#F8FAFC] dark:hover:bg-slate-700/70 ${focusRing}`

export function Badge({ tone = 'slate', children, className = '' }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ring-1 ring-inset ${TONES[tone] ?? TONES.slate} ${className}`}
    >
      {children}
    </span>
  )
}

export function Card({ title, description, aside, children, id, className = '' }) {
  return (
    <section
      id={id}
      aria-label={title}
      className={`min-w-0 overflow-hidden rounded-2xl border border-[#E2E8F0] bg-white shadow-xs transition-colors dark:border-[#334155] dark:bg-[#151E30] ${className}`}
    >
      {title && (
        <header className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E2E8F0] bg-[#EEF2F8]/60 px-6 py-5 sm:px-7 dark:border-[#334155] dark:bg-[#101827]/70">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-[#172033] sm:text-xl dark:text-[#F8FAFC]">
              {title}
            </h2>
            {description && (
              <p className="mt-1 max-w-2xl text-sm text-[#64748B] dark:text-[#94A3B8]">
                {description}
              </p>
            )}
          </div>
          {aside}
        </header>
      )}
      {children}
    </section>
  )
}

export function ReadinessRing({ percentage, label, tone = 'amber', size = 'md' }) {
  const clamped = Math.max(0, Math.min(100, percentage ?? 0))
  const radius = 34
  const circumference = 2 * Math.PI * radius
  const strokeDashoffset = circumference - (clamped / 100) * circumference

  const strokeColor =
    tone === 'emerald'
      ? 'stroke-[#059669] dark:stroke-[#10B981]'
      : tone === 'amber'
        ? 'stroke-[#D97706] dark:stroke-[#F59E0B]'
        : tone === 'blue'
          ? 'stroke-blue-600 dark:stroke-[#3B82F6]'
          : 'stroke-[#DC2626] dark:stroke-[#EF4444]'

  const dim = size === 'sm' ? 'size-16' : 'size-22'

  return (
    <div className={`relative flex ${dim} shrink-0 items-center justify-center`}>
      <svg className={`${dim} -rotate-90`} viewBox="0 0 84 84" aria-hidden="true">
        <circle
          cx="42"
          cy="42"
          r={radius}
          fill="none"
          strokeWidth="7"
          className="stroke-[#E2E8F0] dark:stroke-[#1B263A]"
        />
        <circle
          cx="42"
          cy="42"
          r={radius}
          fill="none"
          strokeWidth="7"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={strokeDashoffset}
          className={`${strokeColor} transition-all duration-700`}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span
          className={`${
            size === 'sm' ? 'text-xs' : 'text-base'
          } font-extrabold tabular-nums text-[#172033] dark:text-[#F8FAFC]`}
        >
          {label ?? `${clamped}%`}
        </span>
      </div>
    </div>
  )
}

export function TooltipHint({ text, label = 'More information' }) {
  return (
    <span className="group relative inline-flex items-center">
      <button
        type="button"
        aria-label={label}
        className={`inline-flex size-4.5 items-center justify-center rounded-full text-[#64748B] transition-colors hover:text-[#7C3AED] dark:text-[#94A3B8] dark:hover:text-[#8B5CF6] ${focusRing}`}
      >
        <IconInfo className="size-3.5" />
      </button>
      <span
        role="tooltip"
        className="pointer-events-none absolute bottom-full left-1/2 z-30 mb-2 w-64 -translate-x-1/2 rounded-xl border border-[#E2E8F0] bg-[#172033] px-3 py-2 text-left text-xs font-medium leading-relaxed text-[#F8FAFC] opacity-0 shadow-lg transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 dark:border-[#334155] dark:bg-[#1B263A]"
      >
        {text}
      </span>
    </span>
  )
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="px-6 py-14 text-center">
      <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-2xl bg-[#EEF2F8] text-[#64748B] dark:bg-[#1B263A] dark:text-[#94A3B8]">
        <IconCheckCircle className="size-5" />
      </div>
      <p className="text-base font-semibold text-[#172033] dark:text-[#F8FAFC]">{title}</p>
      {children && (
        <p className="mx-auto mt-1.5 max-w-md text-sm text-[#64748B] dark:text-[#94A3B8]">
          {children}
        </p>
      )}
      {action && <div className="mt-5 flex justify-center gap-3">{action}</div>}
    </div>
  )
}

export function ExternalLink({ href, children, label, className = '' }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={label}
      className={`inline-flex items-center gap-1 rounded-lg text-sm font-semibold whitespace-nowrap text-[#7C3AED] transition-colors hover:underline dark:text-[#8B5CF6] ${focusRing} ${className}`}
    >
      {children}
      <span aria-hidden="true" className="text-[11px]">↗</span>
    </a>
  )
}
