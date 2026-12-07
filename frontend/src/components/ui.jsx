// Shared visual building blocks for the editorial brand report.
const TONES = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-500/15',
  indigo: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20',
  emerald: 'bg-emerald-50 text-emerald-800 ring-emerald-600/20',
  amber: 'bg-amber-50 text-amber-900 ring-amber-600/25',
  rose: 'bg-rose-50 text-rose-800 ring-rose-600/20',
}

export const focusRing =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600'

export const primaryButton = `inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-indigo-700 active:bg-indigo-800 disabled:cursor-not-allowed disabled:bg-indigo-400 ${focusRing}`

export const secondaryButton = `inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-xs transition-colors hover:border-slate-300 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50 ${focusRing}`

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
      className={`print-surface min-w-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-white shadow-xs ${className}`}
    >
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-6 py-5">
        <div>
          <h3 className="text-base font-bold tracking-tight text-slate-900">{title}</h3>
          {description && <p className="mt-1 max-w-2xl text-sm text-slate-500">{description}</p>}
        </div>
        {aside}
      </header>
      {children}
    </section>
  )
}

export function EmptyState({ title, children, action }) {
  return (
    <div className="px-6 py-14 text-center">
      <p className="text-base font-semibold text-slate-800">{title}</p>
      {children && <p className="mx-auto mt-1.5 max-w-md text-sm text-slate-500">{children}</p>}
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
      className={`inline-flex items-center gap-1 rounded text-sm font-semibold whitespace-nowrap text-indigo-700 hover:text-indigo-800 hover:underline ${focusRing} ${className}`}
    >
      {children}
      <span aria-hidden="true">↗</span>
    </a>
  )
}
