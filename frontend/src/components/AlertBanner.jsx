import { describeError } from '../lib/insights.js'
import { IconAlert } from './Icons.jsx'
import { focusRing } from './ui.jsx'

export default function AlertBanner({ error, onDismiss, children }) {
  const { title, message, hints, reference } = describeError(error)
  return (
    <div
      role="alert"
      className="animate-fade-in-up rounded-2xl border border-rose-200 bg-rose-50/90 px-5 py-4 text-rose-950 shadow-xs dark:border-rose-500/30 dark:bg-rose-950/50 dark:text-rose-100"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 gap-3">
          <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-xl bg-rose-100 text-rose-700 dark:bg-rose-500/20 dark:text-rose-300">
            <IconAlert className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold">{title}</p>
            <p className="mt-1 text-sm text-rose-900 dark:text-rose-200">{[message, ...hints].join(' ')}</p>
            {reference && (
              <p className="mt-2 font-mono text-xs break-all text-rose-700 dark:text-rose-300">
                Support reference: {reference}
              </p>
            )}
            {children && <div className="mt-3 flex flex-wrap gap-2.5">{children}</div>}
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 dark:text-rose-200 dark:hover:bg-rose-900/50 ${focusRing}`}
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  )
}
