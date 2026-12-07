import { useState } from 'react'
import { focusRing, primaryButton } from './ui.jsx'

// Mirrors the backend registry (app/services/brands.py). The server has the final say.
const BRAND_SUGGESTIONS = ['Campus', 'Bata', 'Puma', 'Decathlon', 'Woodland', 'Keen', "Neeman's", 'boAt']

export const DEMO_PRESETS = [
  {
    label: 'Campus · Running Shoes',
    brandName: 'Campus',
    category: 'Running Shoes',
    targetUrl: 'https://www.campusshoes.com/',
  },
  {
    label: "Neeman's · Sneakers",
    brandName: "Neeman's",
    category: 'Sneakers',
    targetUrl: 'https://neemans.com/',
  },
  {
    label: 'boAt · Wireless Earbuds',
    brandName: 'boAt',
    category: 'Wireless Earbuds',
    targetUrl: 'https://www.boat-lifestyle.com/',
  },
]

const CATEGORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 '&+/-]*$/

function validate({ brandName, category, targetUrl }) {
  const errors = {}
  if (!brandName) errors.brandName = 'Enter a brand name.'
  if (category.length < 2) errors.category = 'Enter a category of at least 2 characters.'
  else if (!CATEGORY_PATTERN.test(category)) {
    errors.category = "Use letters, numbers, spaces, apostrophes, +, /, & or - only."
  }
  if (targetUrl) {
    try {
      const parsed = new URL(targetUrl)
      if (parsed.protocol !== 'https:' || !parsed.hostname.includes('.')) {
        errors.targetUrl = 'Enter a valid secure URL (e.g. https://www.campusshoes.com).'
      }
    } catch {
      errors.targetUrl = 'Enter a valid secure URL (e.g. https://www.campusshoes.com).'
    }
  }
  return errors
}

function Field({ id, label, hint, error, ...inputProps }) {
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="block text-sm font-semibold text-slate-800">
          {label}
        </label>
        {hint && <span className="text-xs text-slate-400">{hint}</span>}
      </div>
      <input
        id={id}
        name={id}
        type="text"
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="block w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs transition-colors placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/20 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 aria-invalid:border-rose-500"
        {...inputProps}
      />
      {error && (
        <p id={`${id}-error`} className="mt-1.5 text-xs font-medium text-rose-700">
          {error}
        </p>
      )}
    </div>
  )
}

export default function NewAuditView({ onSubmit, busy, initialValues = null, historyCount = 0, onOpenHistory }) {
  const [values, setValues] = useState({
    brandName: initialValues?.brandName ?? '',
    category: initialValues?.category ?? '',
    targetUrl: initialValues?.targetUrl ?? '',
  })
  const [errors, setErrors] = useState({})

  const update = (key) => (event) => {
    setValues((current) => ({ ...current, [key]: event.target.value }))
    setErrors((current) => ({ ...current, [key]: undefined }))
  }

  function handleSubmit(event) {
    event.preventDefault()
    const trimmed = {
      brandName: values.brandName.trim(),
      category: values.category.trim().replace(/\s+/g, ' '),
      targetUrl: values.targetUrl.trim(),
    }
    const found = validate(trimmed)
    setErrors(found)
    if (Object.keys(found).length === 0) onSubmit(trimmed)
  }

  function applyPreset(preset) {
    setValues({
      brandName: preset.brandName,
      category: preset.category,
      targetUrl: preset.targetUrl,
    })
    setErrors({})
  }

  return (
    <div className="animate-fade-in-up mx-auto max-w-2xl py-4 sm:py-8">
      <div className="text-center">
        <p className="text-xs font-bold tracking-widest text-indigo-600 uppercase">
          AI-Readiness Store Audit
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-slate-900 sm:text-4xl">
          Check how ready your store is for AI shopping answers
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-base text-slate-600">
          Get a clear summary of your product pages, structured details that need attention, and what Gemini shares with shoppers.
        </p>
      </div>

      <div className="mt-8 overflow-hidden rounded-3xl border border-slate-200/90 bg-white shadow-sm">
        <div className="h-1.5 bg-gradient-to-r from-indigo-600 via-violet-600 to-indigo-500" />
        <form onSubmit={handleSubmit} noValidate className="space-y-6 p-6 sm:p-8">
          <div>
            <p className="mb-2 text-xs font-semibold tracking-wide text-slate-500 uppercase">
              Optional quick-fill presets
            </p>
            <div role="group" aria-label="Quick-fill presets" className="flex flex-wrap gap-2">
              {DEMO_PRESETS.map((preset) => {
                const selected =
                  values.brandName === preset.brandName &&
                  values.category === preset.category &&
                  values.targetUrl === preset.targetUrl
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => applyPreset(preset)}
                    disabled={busy}
                    className={`rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${focusRing} ${
                      selected
                        ? 'border-indigo-600 bg-indigo-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700'
                    }`}
                  >
                    {preset.label}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id="brand_name"
              label="Brand"
              placeholder="e.g. Campus"
              list="brand-suggestions"
              maxLength={80}
              value={values.brandName}
              onChange={update('brandName')}
              error={errors.brandName}
              disabled={busy}
            />
            <datalist id="brand-suggestions">
              {BRAND_SUGGESTIONS.map((brand) => (
                <option key={brand} value={brand} />
              ))}
            </datalist>

            <Field
              id="category"
              label="Product category"
              placeholder="e.g. Running shoes"
              maxLength={60}
              value={values.category}
              onChange={update('category')}
              error={errors.category}
              disabled={busy}
            />
          </div>

          <Field
            id="target_url"
            label="Store URL"
            hint="Optional"
            type="url"
            placeholder="https://www.campusshoes.com/"
            maxLength={2048}
            value={values.targetUrl}
            onChange={update('targetUrl')}
            error={errors.targetUrl}
            disabled={busy}
          />

          <div className="pt-1">
            <button
              type="submit"
              disabled={busy}
              className={`${primaryButton} w-full py-3 text-base`}
            >
              Start audit
            </button>
            <p className="mt-3 text-center text-sm text-slate-500">
              We’ll review product pages and structured product information, then check what Gemini can answer.
            </p>
          </div>
        </form>
      </div>

      {historyCount > 0 && onOpenHistory && (
        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={onOpenHistory}
            className={`text-sm font-semibold text-slate-600 hover:text-indigo-700 hover:underline ${focusRing}`}
          >
            Or open one of your {historyCount} past {historyCount === 1 ? 'audit' : 'audits'} →
          </button>
        </div>
      )}
    </div>
  )
}
