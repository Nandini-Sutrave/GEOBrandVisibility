import { describeError } from '../lib/insights.js'
import { focusRing } from './ui.jsx'

export default function AlertBanner({ error, onDismiss, children }) {
  const { title, message, hints, reference } = describeError(error)
  return (
    <div
      role="alert"
      className="animate-fade-in-up rounded-2xl border border-rose-200 bg-rose-50/90 px-5 py-4 text-rose-950 shadow-xs"
    >
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold">{title}</p>
          <p className="mt-1 text-sm text-rose-900">{[message, ...hints].join(' ')}</p>
          {reference && (
            <p className="mt-2 text-xs break-all text-rose-700">Support reference: {reference}</p>
          )}
          {children && <div className="mt-3 flex flex-wrap gap-2.5">{children}</div>}
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            className={`rounded-lg px-2.5 py-1 text-xs font-semibold text-rose-800 hover:bg-rose-100 ${focusRing}`}
          >
            Dismiss
          </button>
        )}
      </div>
    </div>
  )
}
