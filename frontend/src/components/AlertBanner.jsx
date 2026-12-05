import { describeError } from '../lib/insights.js'
import { focusRing } from './ui.jsx'

export default function AlertBanner({ error, onDismiss, children }) {
  const { title, message, hints, reference } = describeError(error)
  return (
    <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-5 py-4 text-rose-900">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-semibold">{title}</p>
          <p className="mt-1 text-sm">{[message, ...hints].join(' ')}</p>
          {reference && (
            <p className="mt-2 text-xs break-all text-rose-700">Support reference: {reference}</p>
          )}
          {children && <div className="mt-3">{children}</div>}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          className={`rounded-md px-2 py-1 text-sm font-medium text-rose-800 hover:bg-rose-100 ${focusRing}`}
        >
          Dismiss
        </button>
      </div>
    </div>
  )
}
