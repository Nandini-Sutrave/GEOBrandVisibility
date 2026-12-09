import { useMemo, useState } from 'react'
import { previewQueries } from '../api.js'
import { IconChevronDown, IconGlobe, IconSearch, IconSparkles } from './Icons.jsx'
import { Badge, focusRing, primaryButton, secondaryButton } from './ui.jsx'

export const WEBSITE_CATEGORIES = [
  'Running Shoes',
  'Sneakers',
  'Wireless Earbuds',
  'Casual Shoes',
  'Smartwatches',
  'Footwear',
  'Electronics',
  'Fashion & Apparel',
  'Beauty & Personal Care',
  'Health & Wellness',
  'Home & Furniture',
  'Food & Beverages',
  'Sports & Fitness',
  'Automotive',
  'Other',
]

const KNOWN_DOMAIN_BRANDS = {
  'campusshoes.com': 'Campus',
  'bata.com': 'Bata',
  'in.puma.com': 'Puma',
  'puma.com': 'Puma',
  'decathlon.in': 'Decathlon',
  'woodlandworldwide.com': 'Woodland',
  'keenfootwear.com': 'Keen',
  'neemans.com': "Neeman's",
  'boat-lifestyle.com': 'boAt',
}

const TRACKING_PARAMS = new Set([
  'srsltid', 'gad_source', 'gad_campaignid', 'gbraid', 'gclid', 'irclickid',
  'sharedid', 'irpid', 'irgwc', 'afsrc', 'fbclid', 'msclkid',
])

export function normalizeHttpsUrl(raw) {
  if (typeof raw !== 'string' || raw.trim().length > 2048) {
    throw new Error('Enter a public HTTPS storefront URL without credentials or a custom port.')
  }
  const parsed = new URL(raw.trim())
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  const blockedSuffixes = ['.local', '.localhost', '.internal', '.arpa']
  const isIPv4 = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)
  const octets = isIPv4 ? hostname.split('.').map(Number) : []
  const validIPv4 = isIPv4 && octets.every((part) => part >= 0 && part <= 255)
  const ipv4Number = validIPv4
    ? (((octets[0] * 256 + octets[1]) * 256 + octets[2]) * 256 + octets[3])
    : null
  const blockedIPv4Ranges = [
    ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
    ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
    ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
    ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
  ]
  const privateIPv4 = validIPv4 && blockedIPv4Ranges.some(([base, prefix]) => {
    const baseNumber = base.split('.').map(Number).reduce((value, part) => value * 256 + part, 0)
    const mask = 0xffffffff << (32 - prefix)
    if (base === '192.0.0.0' && (ipv4Number === 0xc0000009 || ipv4Number === 0xc000000a)) {
      return false
    }
    return (ipv4Number & mask) === (baseNumber & mask)
  })
  const ipv6Literal = hostname.includes(':')
  const publicIPv6 = ipv6Literal && /^[23]/i.test(hostname) && !hostname.startsWith('2001:db8:')
  if (
    parsed.protocol !== 'https:' ||
    !hostname.includes('.') && !ipv6Literal ||
    parsed.username || parsed.password ||
    (parsed.port && parsed.port !== '443') ||
    blockedSuffixes.some((suffix) => hostname.endsWith(suffix)) ||
    (isIPv4 && (!validIPv4 || privateIPv4)) ||
    (ipv6Literal && !publicIPv6)
  ) {
    throw new Error('Enter a public HTTPS storefront URL without credentials or a custom port.')
  }
  const cleanParams = new URLSearchParams()
  for (const [key, val] of parsed.searchParams.entries()) {
    const low = key.toLowerCase()
    if (!TRACKING_PARAMS.has(low) && !low.startsWith('utm_')) {
      cleanParams.append(key, val)
    }
  }
  parsed.search = cleanParams.toString()
  parsed.hash = ''
  return parsed.toString()
}

export function detectBrandFromUrl(rawUrl) {
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase().replace(/^www\./, '')
    if (KNOWN_DOMAIN_BRANDS[host]) return KNOWN_DOMAIN_BRANDS[host]
    const parts = host.split('.').filter(Boolean)
    const candidate = parts.length >= 2 && ['in', 'uk', 'co', 'shop', 'store'].includes(parts[0])
      ? parts[1]
      : parts[0]
    if (!candidate) return ''
    return candidate
      .split(/[-_]+/)
      .filter(Boolean)
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
      .join(' ')
  } catch {
    return ''
  }
}

const CATEGORY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 '&+/-]*$/

function validate({ targetUrl, category, brandName }) {
  const errors = {}
  if (!targetUrl) {
    errors.targetUrl = 'Enter your website URL (e.g. https://www.example.com).'
  } else {
    try {
      normalizeHttpsUrl(targetUrl)
    } catch {
      errors.targetUrl = 'Enter a valid HTTPS URL (e.g. https://www.example.com).'
    }
  }

  if (!category || category.length < 2) {
    errors.category = 'Select or enter a website category.'
  } else if (category.length > 60) {
    errors.category = 'Keep the category to 60 characters or fewer.'
  } else if (!CATEGORY_PATTERN.test(category)) {
    errors.category = "Use letters, numbers, spaces, apostrophes, +, /, & or - only."
  }

  if (!brandName) {
    errors.brandName = 'Could not detect brand automatically from URL. Enter a brand name.'
  }
  return errors
}

export const DEMO_PRESETS = [
  {
    label: 'Campus · Running Shoes',
    brandName: 'Campus',
    targetUrl: 'https://www.campusshoes.com/collections/mens-running-shoes',
    category: 'running shoes',
  },
  {
    label: "Neeman's · Sneakers",
    brandName: "Neeman's",
    targetUrl: 'https://neemans.com/collections/sneakers-for-men',
    category: 'sneakers',
  },
  {
    label: 'boAt · Wireless Earbuds',
    brandName: 'boAt',
    targetUrl: 'https://www.boat-lifestyle.com/collections/true-wireless-earbuds',
    category: 'wireless earbuds',
  },
]

export default function NewAuditView({
  onSubmit,
  busy,
  initialValues = null,
  historyCount = 0,
  onOpenHistory,
}) {
  const [targetUrl, setTargetUrl] = useState(initialValues?.targetUrl ?? '')
  const [category, setCategory] = useState(initialValues?.category ?? '')
  const [categorySearch, setCategorySearch] = useState(initialValues?.category ?? '')
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [customBrand, setCustomBrand] = useState(initialValues?.brandName ?? '')
  const [editingBrand, setEditingBrand] = useState(false)
  const [errors, setErrors] = useState({})
  const [queryEditorOpen, setQueryEditorOpen] = useState(false)
  const [loadingQueries, setLoadingQueries] = useState(false)
  const [editableQueries, setEditableQueries] = useState([])
  const [newQueryText, setNewQueryText] = useState('')
  const [newQueryIntent, setNewQueryIntent] = useState('discovery')

  const autoBrand = useMemo(() => detectBrandFromUrl(targetUrl), [targetUrl])
  const effectiveBrand = (customBrand || autoBrand).trim()

  const filteredCategories = useMemo(() => {
    const q = categorySearch.trim().toLowerCase()
    if (!q || WEBSITE_CATEGORIES.some((c) => c.toLowerCase() === q)) {
      return WEBSITE_CATEGORIES
    }
    return WEBSITE_CATEGORIES.filter((item) => item.toLowerCase().includes(q))
  }, [categorySearch])

  const isFormReady = Boolean(targetUrl.trim() && (category || categorySearch).trim())

  function handleUrlChange(event) {
    const nextUrl = event.target.value
    setTargetUrl(nextUrl)
    if (!editingBrand) setCustomBrand('')
    setErrors((prev) => ({ ...prev, targetUrl: undefined, brandName: undefined }))
  }

  function handleSelectCategory(cat) {
    setCategory(cat)
    setCategorySearch(cat)
    setDropdownOpen(false)
    setErrors((prev) => ({ ...prev, category: undefined }))
  }

  function handleSubmit(event) {
    event.preventDefault()
    if (busy) return
    const selectedCategory = (category || categorySearch).trim().replace(/\s+/g, ' ')
    const found = validate({
      targetUrl: targetUrl.trim(),
      category: selectedCategory,
      brandName: effectiveBrand,
    })
    setErrors(found)
    if (Object.keys(found).length > 0) {
      if (found.brandName) setEditingBrand(true)
      return
    }
    const normalizedUrl = normalizeHttpsUrl(targetUrl.trim())
    const normalizedCategory = selectedCategory.toLowerCase()
    onSubmit({
      brandName: effectiveBrand,
      category: normalizedCategory,
      targetUrl: normalizedUrl,
      customQueries: editableQueries.length > 0 ? editableQueries : null,
    })
  }

  async function handleToggleQueryEditor() {
    const nextOpen = !queryEditorOpen
    setQueryEditorOpen(nextOpen)
    if (!nextOpen || editableQueries.length > 0) return
    const selectedCategory = (category || categorySearch).trim().replace(/\s+/g, ' ')
    if (!effectiveBrand || !selectedCategory) return
    setLoadingQueries(true)
    try {
      const res = await previewQueries({
        brandName: effectiveBrand,
        category: selectedCategory.toLowerCase(),
        targetUrl: normalizeHttpsUrl(targetUrl.trim()) || null,
      })
      if (Array.isArray(res?.queries)) {
        setEditableQueries(res.queries)
      }
    } catch {
      const c = selectedCategory.toLowerCase()
      setEditableQueries([
        { query_text: `best ${c} brands in India`, intent_type: 'discovery' },
        { query_text: `best budget ${c} in India`, intent_type: 'price_value' },
        { query_text: `high performance ${c} specifications`, intent_type: 'specs_performance' },
      ])
    } finally {
      setLoadingQueries(false)
    }
  }

  function updateQueryRow(idx, text) {
    setEditableQueries((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, query_text: text } : row)),
    )
  }

  function removeQueryRow(idx) {
    setEditableQueries((prev) => prev.filter((_, i) => i !== idx))
  }

  function addCustomQueryRow() {
    const clean = newQueryText.trim()
    if (!clean) return
    setEditableQueries((prev) => [...prev, { query_text: clean, intent_type: newQueryIntent }])
    setNewQueryText('')
  }

  function applyPreset(preset) {
    setTargetUrl(preset.targetUrl)
    setCategory(preset.category)
    setCategorySearch(preset.category)
    setCustomBrand(preset.brandName ?? '')
    setEditingBrand(false)
    setErrors({})
  }

  return (
    <div className="animate-fade-in-up mx-auto max-w-2xl py-4 sm:py-8">
      <div className="text-center">
        <Badge tone="violet">
          <IconSparkles className="size-3.5" />
          New Website Audit
        </Badge>
        <h1 className="mt-3 text-[28px] leading-tight font-extrabold tracking-tight text-[#172033] sm:text-[34px] dark:text-[#F8FAFC]">
          Let’s analyze your brand
        </h1>
        <p className="mx-auto mt-2.5 max-w-lg text-[15px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
          Enter your website details to begin your GEO audit.
        </p>
      </div>

      <div className="mt-8 overflow-visible rounded-2xl border border-[#E2E8F0] bg-white shadow-sm dark:border-[#334155] dark:bg-[#151E30]">
        <div className="h-1.5 rounded-t-2xl bg-gradient-to-r from-[#7C3AED] to-[#6366F1] dark:from-[#8B5CF6] dark:to-[#6366F1]" />
        <form onSubmit={handleSubmit} noValidate className="space-y-6 p-6 sm:p-8">
          {/* Input 1: Website URL */}
          <div>
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <label
                htmlFor="target_url"
                className="block text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]"
              >
                Website URL
              </label>
              <span className="text-xs text-[#64748B] dark:text-[#94A3B8]">HTTPS required</span>
            </div>
            <div className="relative">
              <IconGlobe className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
              <input
                id="target_url"
                name="target_url"
                type="url"
                maxLength={2048}
                required
                autoComplete="off"
                placeholder="https://www.example.com"
                value={targetUrl}
                onChange={handleUrlChange}
                disabled={busy}
                aria-invalid={Boolean(errors.targetUrl)}
                aria-describedby={errors.targetUrl ? 'target_url-error' : undefined}
                className="block w-full rounded-xl border border-[#E2E8F0] bg-white py-2.5 pr-4 pl-10 text-sm text-[#172033] transition-colors placeholder:text-[#64748B]/70 focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/20 focus:outline-none disabled:opacity-60 aria-invalid:border-[#DC2626] dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC] dark:placeholder:text-[#94A3B8]/60 dark:focus:border-[#8B5CF6] dark:focus:ring-[#8B5CF6]/20"
              />
            </div>
            {errors.targetUrl && (
              <p id="target_url-error" className="mt-1.5 text-xs font-medium text-[#DC2626] dark:text-[#EF4444]">
                {errors.targetUrl}
              </p>
            )}

            {/* Automatic Brand Identification strip */}
            {(effectiveBrand || editingBrand) && (
              <div className="mt-3 rounded-xl border border-[#E2E8F0] bg-[#EEF2F8]/70 px-3.5 py-2.5 dark:border-[#334155] dark:bg-[#1B263A]/70">
                {!editingBrand ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[#64748B] dark:text-[#94A3B8]">
                        Detected brand:
                      </span>
                      <Badge tone="violet">{effectiveBrand}</Badge>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setCustomBrand(effectiveBrand)
                        setEditingBrand(true)
                      }}
                      className={`font-semibold text-[#7C3AED] hover:underline dark:text-[#8B5CF6] ${focusRing}`}
                    >
                      Edit
                    </button>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label
                        htmlFor="brand_name"
                        className="text-xs font-semibold text-[#172033] dark:text-[#F8FAFC]"
                      >
                        Confirm Brand Name
                      </label>
                      {autoBrand && (
                        <button
                          type="button"
                          onClick={() => {
                            setCustomBrand('')
                            setEditingBrand(false)
                          }}
                          className="text-xs font-semibold text-[#64748B] hover:underline dark:text-[#94A3B8]"
                        >
                          Use detected ({autoBrand})
                        </button>
                      )}
                    </div>
                    <input
                      id="brand_name"
                      type="text"
                      maxLength={80}
                      value={customBrand}
                      onChange={(e) => {
                        setCustomBrand(e.target.value)
                        setErrors((prev) => ({ ...prev, brandName: undefined }))
                      }}
                      placeholder="Enter brand name"
                      className="block w-full rounded-lg border border-[#E2E8F0] bg-white px-3 py-1.5 text-sm text-[#172033] focus:border-[#7C3AED] focus:outline-none dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC]"
                    />
                    {errors.brandName && (
                      <p className="text-xs font-medium text-[#DC2626] dark:text-[#EF4444]">
                        {errors.brandName}
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Input 2: Website Category (Searchable Dropdown) */}
          <div className="relative">
            <label
              htmlFor="category"
              className="mb-1.5 block text-sm font-semibold text-[#172033] dark:text-[#F8FAFC]"
            >
              Website Category
            </label>
            <div className="relative">
              <IconSearch className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]" />
              <input
                id="category"
                name="category"
                type="text"
                maxLength={60}
                role="combobox"
                aria-expanded={dropdownOpen}
                aria-controls="category-listbox"
                aria-autocomplete="list"
                autoComplete="off"
                placeholder="Search or select a category…"
                value={categorySearch}
                onFocus={() => setDropdownOpen(true)}
                onBlur={() => setTimeout(() => setDropdownOpen(false), 160)}
                onChange={(e) => {
                  setCategorySearch(e.target.value)
                  setCategory(e.target.value)
                  setDropdownOpen(true)
                  setErrors((prev) => ({ ...prev, category: undefined }))
                }}
                disabled={busy}
                aria-invalid={Boolean(errors.category)}
                className="block w-full rounded-xl border border-[#E2E8F0] bg-white py-2.5 pr-10 pl-10 text-sm text-[#172033] transition-colors placeholder:text-[#64748B]/70 focus:border-[#7C3AED] focus:ring-2 focus:ring-[#7C3AED]/20 focus:outline-none disabled:opacity-60 aria-invalid:border-[#DC2626] dark:border-[#334155] dark:bg-[#0B1020] dark:text-[#F8FAFC] dark:placeholder:text-[#94A3B8]/60 dark:focus:border-[#8B5CF6] dark:focus:ring-[#8B5CF6]/20"
              />
              <button
                type="button"
                tabIndex={-1}
                aria-label="Toggle category list"
                onMouseDown={(e) => {
                  e.preventDefault()
                  setDropdownOpen((prev) => !prev)
                }}
                className="absolute top-1/2 right-3 -translate-y-1/2 text-[#64748B] dark:text-[#94A3B8]"
              >
                <IconChevronDown className={`size-4 transition-transform ${dropdownOpen ? 'rotate-180' : ''}`} />
              </button>
            </div>

            {dropdownOpen && (
              <ul
                id="category-listbox"
                role="listbox"
                className="absolute z-30 mt-1.5 max-h-56 w-full overflow-y-auto rounded-xl border border-[#E2E8F0] bg-white p-1.5 shadow-lg dark:border-[#334155] dark:bg-[#1B263A]"
              >
                {filteredCategories.length > 0 ? (
                  filteredCategories.map((option) => {
                    const selected = category === option
                    return (
                      <li key={option} role="none">
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onMouseDown={(e) => {
                            e.preventDefault()
                            handleSelectCategory(option)
                          }}
                          onClick={() => handleSelectCategory(option)}
                          className={`flex w-full items-center justify-between rounded-lg px-3 py-2 text-left text-sm transition-colors ${
                            selected
                              ? 'bg-[#7C3AED] font-semibold text-white dark:bg-[#8B5CF6]'
                              : 'text-[#172033] hover:bg-[#EEF2F8] dark:text-[#F8FAFC] dark:hover:bg-[#151E30]'
                          }`}
                        >
                          <span>{option}</span>
                        </button>
                      </li>
                    )
                  })
                ) : (
                  <li className="px-3 py-2 text-xs text-[#64748B] dark:text-[#94A3B8]">
                    Press “Start Website Audit” to use custom category “{categorySearch}”.
                  </li>
                )}
              </ul>
            )}

            {errors.category && (
              <p className="mt-1.5 text-xs font-medium text-[#DC2626] dark:text-[#EF4444]">
                {errors.category}
              </p>
            )}
          </div>

          {/* Optional Editable Query List */}
          <div className="rounded-xl border border-[#E2E8F0] bg-[#F4F6FB]/70 p-3.5 dark:border-[#334155] dark:bg-[#0B1020]/60">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-[#172033] dark:text-[#F8FAFC]">
                  Shopper Queries to Test {editableQueries.length > 0 ? `(${editableQueries.length})` : ''}
                </p>
                <p className="text-[11px] text-[#64748B] dark:text-[#94A3B8]">
                  Unbranded queries generated from your category; brand names and duplicates are automatically removed.
                </p>
              </div>
              <button
                type="button"
                disabled={busy || !isFormReady || loadingQueries}
                onClick={handleToggleQueryEditor}
                className={`${secondaryButton} px-3 py-1.5 text-xs`}
              >
                {loadingQueries ? 'Loading queries…' : queryEditorOpen ? 'Hide Query Editor' : 'Customize Queries'}
              </button>
            </div>

            {queryEditorOpen && (
              <div className="mt-3 space-y-2.5 border-t border-[#E2E8F0] pt-3 dark:border-[#334155]">
                {editableQueries.map((q, idx) => (
                  <div key={`${idx}-${q.intent_type}`} className="flex items-center gap-2">
                    <span className="shrink-0 rounded-md bg-[#EEF2F8] px-2 py-1 text-[10px] font-bold text-[#64748B] dark:bg-[#1B263A] dark:text-[#94A3B8]">
                      {q.intent_type}
                    </span>
                    <input
                      type="text"
                      aria-label={`Query ${idx + 1}`}
                      value={q.query_text}
                      onChange={(e) => updateQueryRow(idx, e.target.value)}
                      className="min-w-0 flex-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#172033] dark:border-[#334155] dark:bg-[#151E30] dark:text-[#F8FAFC]"
                    />
                    <button
                      type="button"
                      onClick={() => removeQueryRow(idx)}
                      className="rounded-lg px-2 py-1 text-xs font-semibold text-[#DC2626] hover:bg-rose-50 dark:text-[#EF4444] dark:hover:bg-rose-950/30"
                    >
                      Remove
                    </button>
                  </div>
                ))}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <select
                    aria-label="New query intent"
                    value={newQueryIntent}
                    onChange={(e) => setNewQueryIntent(e.target.value)}
                    className="rounded-lg border border-[#E2E8F0] bg-white px-2 py-1.5 text-xs text-[#172033] dark:border-[#334155] dark:bg-[#151E30] dark:text-[#F8FAFC]"
                  >
                    <option value="discovery">discovery</option>
                    <option value="price_value">price_value</option>
                    <option value="specs_performance">specs_performance</option>
                    <option value="use_case">use_case</option>
                    <option value="comparison">comparison</option>
                  </select>
                  <input
                    type="text"
                    aria-label="Add custom shopper query"
                    placeholder="Add custom unbranded query…"
                    value={newQueryText}
                    onChange={(e) => setNewQueryText(e.target.value)}
                    className="min-w-[180px] flex-1 rounded-lg border border-[#E2E8F0] bg-white px-2.5 py-1.5 text-xs text-[#172033] dark:border-[#334155] dark:bg-[#151E30] dark:text-[#F8FAFC]"
                  />
                  <button
                    type="button"
                    onClick={addCustomQueryRow}
                    className={`${secondaryButton} px-3 py-1.5 text-xs`}
                  >
                    Add Query
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Submit button */}
          <div className="pt-1">
            <button
              type="submit"
              disabled={busy || !isFormReady}
              className={`${primaryButton} w-full py-3 text-base`}
            >
              {busy ? 'Submitting Audit…' : 'Start Website Audit'}
            </button>
            <p className="mt-3 text-center text-xs text-[#64748B] dark:text-[#94A3B8]">
              We’ll inspect your product pages, structured data, and AI-generated brand visibility automatically.
            </p>
          </div>

          {/* Quick-fill demo presets */}
          <div className="border-t border-[#E2E8F0] pt-4 dark:border-[#334155]">
            <p className="mb-2 text-[11px] font-bold tracking-wider text-[#64748B] uppercase dark:text-[#94A3B8]">
              Quick demo examples
            </p>
            <div role="group" aria-label="Quick-fill presets" className="flex flex-wrap gap-2">
              {DEMO_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => applyPreset(preset)}
                  disabled={busy}
                  className={`rounded-full border border-[#E2E8F0] bg-[#EEF2F8]/70 px-3 py-1 text-xs font-medium text-[#172033] transition-colors hover:border-[#7C3AED] hover:text-[#7C3AED] disabled:opacity-50 dark:border-[#334155] dark:bg-[#1B263A] dark:text-[#F8FAFC] dark:hover:border-[#8B5CF6] dark:hover:text-[#A78BFA] ${focusRing}`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>
        </form>
      </div>

      {historyCount > 0 && onOpenHistory && (
        <div className="mt-5 text-center">
          <button
            type="button"
            onClick={onOpenHistory}
            className={`text-sm font-semibold text-[#64748B] hover:text-[#7C3AED] hover:underline dark:text-[#94A3B8] dark:hover:text-[#8B5CF6] ${focusRing}`}
          >
            View {historyCount} saved {historyCount === 1 ? 'audit' : 'audits'} in Audit History →
          </button>
        </div>
      )}
    </div>
  )
}
