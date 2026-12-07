import { focusRing } from './ui.jsx'

export default function TopNav({
  activeView,
  hasReport,
  historyCount,
  busy,
  onNavigate,
}) {
  const navBtn = (view, label, badge = null) => {
    const active = activeView === view
    return (
      <button
        key={view}
        type="button"
        onClick={() => onNavigate(view)}
        disabled={busy && view !== activeView}
        aria-current={active ? 'page' : undefined}
        className={`inline-flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focusRing} ${
          active
            ? 'bg-slate-900 text-white shadow-xs'
            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
        }`}
      >
        <span>{label}</span>
        {badge !== null && badge > 0 && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums ${
              active ? 'bg-white/20 text-white' : 'bg-slate-200/80 text-slate-700'
            }`}
          >
            {badge}
          </span>
        )}
      </button>
    )
  }

  return (
    <header className="print-hide sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('new')}
          className={`group flex items-center gap-2.5 rounded-lg text-left ${focusRing}`}
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-lg bg-gradient-to-br from-indigo-600 to-violet-600 text-xs font-extrabold tracking-tight text-white shadow-xs"
          >
            G
          </span>
          <span className="text-sm font-extrabold tracking-wider text-slate-900 uppercase">
            GEO Insights
          </span>
        </button>

        <nav aria-label="Main navigation" className="flex flex-wrap items-center gap-1.5">
          {navBtn('new', 'New audit')}
          {hasReport && navBtn('report', 'Current report')}
          {navBtn('history', 'Audit history', historyCount)}
        </nav>
      </div>
    </header>
  )
}
