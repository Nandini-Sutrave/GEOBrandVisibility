import { useState } from 'react'
import { IconMoon, IconSparkles, IconSun } from './Icons.jsx'
import { focusRing } from './ui.jsx'

export default function TopNav({
  activeView,
  hasReport,
  historyCount,
  busy,
  theme = 'dark',
  onToggleTheme,
  onNavigate,
}) {
  const [mobileOpen, setMobileOpen] = useState(false)

  const handleNav = (view) => {
    setMobileOpen(false)
    onNavigate(view)
  }

  const navBtn = (view, label, badge = null, fullWidth = false) => {
    const active = activeView === view
    return (
      <button
        key={view}
        type="button"
        onClick={() => handleNav(view)}
        disabled={busy && view !== activeView}
        aria-current={active ? 'page' : undefined}
        className={`inline-flex items-center justify-between gap-2 rounded-xl px-3.5 py-2 text-sm font-semibold transition-all disabled:cursor-not-allowed disabled:opacity-50 ${
          fullWidth ? 'w-full' : ''
        } ${focusRing} ${
          active
            ? 'bg-[#7C3AED] text-white shadow-xs dark:bg-[#8B5CF6]'
            : 'text-[#64748B] hover:bg-[#EEF2F8] hover:text-[#172033] dark:text-[#94A3B8] dark:hover:bg-[#1B263A] dark:hover:text-[#F8FAFC]'
        }`}
      >
        <span>{label}</span>
        {badge !== null && badge > 0 && (
          <span
            className={`rounded-full px-1.5 py-0.5 text-[11px] leading-none font-bold tabular-nums ${
              active
                ? 'bg-white/20 text-white'
                : 'bg-[#EEF2F8] text-[#7C3AED] dark:bg-[#1B263A] dark:text-[#A78BFA]'
            }`}
          >
            {badge}
          </span>
        )}
      </button>
    )
  }

  return (
    <header className="print-hide sticky top-0 z-30 border-b border-[#E2E8F0] bg-white/90 backdrop-blur-lg transition-colors dark:border-[#334155] dark:bg-[#0B1020]/90">
      <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <button
          type="button"
          onClick={() => handleNav('dashboard')}
          className={`group flex items-center gap-3 rounded-xl text-left ${focusRing}`}
        >
          <span
            aria-hidden="true"
            className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#7C3AED] to-[#6366F1] text-white shadow-sm transition-transform group-hover:scale-105 dark:from-[#8B5CF6] dark:to-[#6366F1]"
          >
            <IconSparkles className="size-4.5" />
          </span>
          <span className="flex flex-col">
            <span className="text-sm font-extrabold tracking-wider text-[#172033] uppercase dark:text-[#F8FAFC]">
              GEO Insights
            </span>
            <span className="hidden text-[11px] font-medium text-[#64748B] sm:block dark:text-[#94A3B8]">
              AI Readiness & Brand Visibility Console
            </span>
          </span>
        </button>

        {/* Desktop navigation */}
        <div className="hidden items-center gap-2.5 md:flex">
          <nav
            aria-label="Main navigation"
            className="flex items-center gap-1 rounded-2xl border border-[#E2E8F0] bg-[#EEF2F8]/80 p-1 dark:border-[#334155] dark:bg-[#101827]"
          >
            {navBtn('dashboard', 'Dashboard')}
            {navBtn('new', 'New Audit')}
            {hasReport && navBtn('report', 'Current Report')}
            {navBtn('history', 'Audit History', historyCount)}
          </nav>

          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className={`inline-flex size-9.5 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#172033] shadow-2xs transition-colors hover:bg-[#EEF2F8] dark:border-[#334155] dark:bg-[#151E30] dark:text-amber-300 dark:hover:bg-[#1B263A] ${focusRing}`}
            >
              {theme === 'dark' ? <IconSun className="size-4.5" /> : <IconMoon className="size-4.5" />}
            </button>
          )}
        </div>

        {/* Mobile controls */}
        <div className="flex items-center gap-2 md:hidden">
          {onToggleTheme && (
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
              className={`inline-flex size-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#172033] dark:border-[#334155] dark:bg-[#151E30] dark:text-amber-300 ${focusRing}`}
            >
              {theme === 'dark' ? <IconSun className="size-4" /> : <IconMoon className="size-4" />}
            </button>
          )}
          <button
            type="button"
            aria-expanded={mobileOpen}
            aria-label="Toggle navigation menu"
            onClick={() => setMobileOpen((prev) => !prev)}
            className={`inline-flex size-9 items-center justify-center rounded-xl border border-[#E2E8F0] bg-white text-[#172033] dark:border-[#334155] dark:bg-[#151E30] dark:text-[#F8FAFC] ${focusRing}`}
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4.5" aria-hidden="true">
              {mobileOpen ? (
                <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
              ) : (
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6.75h16.5M3.75 12h16.5m-16.5 5.25h16.5" />
              )}
            </svg>
          </button>
        </div>
      </div>

      {/* Mobile navigation drawer */}
      {mobileOpen && (
        <nav
          aria-label="Mobile navigation"
          className="space-y-1.5 border-t border-[#E2E8F0] bg-white px-4 py-3 md:hidden dark:border-[#334155] dark:bg-[#101827]"
        >
          {navBtn('dashboard', 'Dashboard', null, true)}
          {navBtn('new', 'New Audit', null, true)}
          {hasReport && navBtn('report', 'Current Report', null, true)}
          {navBtn('history', 'Audit History', historyCount, true)}
        </nav>
      )}
    </header>
  )
}
