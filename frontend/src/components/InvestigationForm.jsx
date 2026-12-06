import { useState } from 'react'
import Spinner from './Spinner.jsx'

// Mirrors the backend registry (app/services/brands.py). The server has the final say.
const BRAND_SUGGESTIONS = ['Campus', 'Bata', 'Puma', 'Decathlon', 'Woodland', 'Keen', "Neeman's", 'boAt']
const DEMO_PRESETS = [
  { label: 'Campus · Running Shoes', brandName: 'Campus', category: 'Running Shoes', targetUrl: 'https://www.campusshoes.com/' },
  { label: "Neeman's · Sneakers", brandName: "Neeman's", category: 'Sneakers', targetUrl: 'https://neemans.com/' },
  { label: 'boAt · Wireless Earbuds', brandName: 'boAt', category: 'Wireless Earbuds', targetUrl: 'https://www.boat-lifestyle.com/' },
]
// Mirrors the backend's category rule so mistakes are caught before a request.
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

function Field({ id, label, error, ...inputProps }) {
  return (
    <div className="flex-1">
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      <input
        id={id}
        name={id}
        type="text"
        autoComplete="off"
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        className="block w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm shadow-xs placeholder:text-slate-400 focus:border-indigo-600 focus:ring-2 focus:ring-indigo-600/20 focus:outline-none disabled:bg-slate-100 disabled:text-slate-500 aria-invalid:border-red-500"
        {...inputProps}
      />
      {error && (
        <p id={`${id}-error`} className="mt-1 text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  )
}

export default function InvestigationForm({ onSubmit, busy }) {
  const [values, setValues] = useState({ brandName: '', category: '', targetUrl: '' })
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
    <form
      onSubmit={handleSubmit}
      noValidate
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_1.35fr_auto] lg:items-start"
    >
      <div className="sm:col-span-2 lg:col-span-4">
        <p className="mb-1.5 text-xs font-medium text-slate-500">Quick-fill demo presets</p>
        <div role="group" aria-label="Verified demo presets" className="flex flex-wrap gap-2">
          {DEMO_PRESETS.map((preset) => (
            <button
              key={preset.brandName}
              type="button"
              onClick={() => applyPreset(preset)}
              disabled={busy}
              className="rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:border-indigo-300 hover:bg-indigo-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {preset.label}
            </button>
          ))}
        </div>
      </div>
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
        placeholder="e.g. running shoes, laptops"
        maxLength={60}
        value={values.category}
        onChange={update('category')}
        error={errors.category}
        disabled={busy}
      />
      <Field
        id="target_url"
        label="Target Storefront URL"
        type="url"
        placeholder="e.g. https://www.campusshoes.com"
        maxLength={2048}
        value={values.targetUrl}
        onChange={update('targetUrl')}
        error={errors.targetUrl}
        disabled={busy}
      />
      <button
        type="submit"
        disabled={busy}
        className="inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white shadow-xs hover:bg-indigo-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600 disabled:cursor-not-allowed disabled:bg-indigo-400 sm:col-span-2 lg:col-span-1 lg:mt-6 lg:min-w-44"
      >
        {busy && <Spinner />}
        {busy ? 'Analyzing…' : 'Run Visibility Audit'}
      </button>
    </form>
  )
}
