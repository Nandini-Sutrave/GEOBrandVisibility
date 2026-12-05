export const INTENT_TYPES = [
  'discovery',
  'price',
  'comfort',
  'durability',
  'occasion',
  'comparison',
]

const GAP_LABELS = {
  product_jsonld: 'No product schema',
  price: 'Missing price',
  material: 'Missing material',
  cushioning_spec: 'Missing cushioning specs',
}

export const gapLabel = (gap) => {
  if (GAP_LABELS[gap]) return GAP_LABELS[gap]
  const clean = String(gap || '')
    .replace(/_spec$/i, '')
    .replace(/_/g, ' ')
    .trim()
  return clean ? `Missing ${clean}` : 'Incomplete schema'
}

export const titleCase = (value) =>
  value.replace(/_/g, ' ').replace(/^\w/, (letter) => letter.toUpperCase())

// ['a', 'b', 'c'] -> 'a, b and c'
export const joinList = (items) =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`

// ₹1,339 for whole rupees, ₹1,339.50 when there are paise; Indian digit grouping.
export function formatINR(value) {
  if (value === null || value === undefined) return null
  const digits = Number.isInteger(value) ? 0 : 2
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

export const formatPercent = (ratio) =>
  ratio === null || ratio === undefined ? '—' : `${Math.round(ratio * 100)}%`

// A date without a time: format in UTC so it never shifts by a day.
export const formatDate = (isoDate) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'UTC' }).format(
    new Date(`${isoDate}T00:00:00Z`),
  )

export const formatDateTime = (isoDateTime) =>
  new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(
    new Date(isoDateTime),
  )

// Scraped URLs are untrusted: only link to web addresses.
export function safeHttpUrl(value) {
  try {
    const url = new URL(value)
    return ['https:', 'http:'].includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}
