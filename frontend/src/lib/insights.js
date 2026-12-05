// Turns API data into business language. Pure functions, no network access.
import { formatINR, INTENT_TYPES, joinList } from '../format.js'

const LEGACY_GAP_INTENTS = {
  product_jsonld: INTENT_TYPES,
  price: ['price', 'price_value'],
  material: ['durability', 'occasion', 'comparison', 'specs_performance'],
  cushioning_spec: ['comfort', 'comparison', 'specs_performance'],
}

const GAP_PHRASES = {
  price: 'pricing',
  material: 'material details',
  cushioning_spec: 'cushioning specifications',
}

function gapLabelText(gap) {
  if (GAP_PHRASES[gap]) return GAP_PHRASES[gap]
  return String(gap || '').replace(/_spec$/i, '').replace(/_/g, ' ').trim()
}

function gapMatchesRow(gap, row) {
  if (gap === 'product_jsonld') return true
  if (LEGACY_GAP_INTENTS[gap]?.includes(row.intent_type)) return true
  const tokens = String(gap || '')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 2 && t !== 'spec')
  const haystack = `${row.intent_type ?? ''} ${row.query_text ?? ''}`.toLowerCase()
  return tokens.some((t) => haystack.includes(t))
}

export function availableIntents(rows = []) {
  const present = []
  const seen = new Set()
  for (const row of rows) {
    const type = row.intent_type
    if (type && !seen.has(type)) {
      seen.add(type)
      present.push(type)
    }
  }
  if (present.length === 0) return INTENT_TYPES
  return present.sort((a, b) => {
    const ia = INTENT_TYPES.indexOf(a)
    const ib = INTENT_TYPES.indexOf(b)
    if (ia !== -1 && ib !== -1) return ia - ib
    if (ia !== -1) return -1
    if (ib !== -1) return 1
    return 0
  })
}

// Presentation thresholds for the share of queries that mention the brand.
export function visibilityLevel(rate) {
  if (rate === null || rate === undefined) return { label: 'Not measured', tone: 'slate' }
  if (rate >= 0.7) return { label: 'Strong', tone: 'emerald' }
  if (rate >= 0.4) return { label: 'Moderate', tone: 'amber' }
  return { label: 'Low', tone: 'rose' }
}

// One row per query, joined with its visibility result.
export function buildQueryRows(intents, records) {
  const byQuery = new Map(records.map((record) => [record.query_id, record]))
  const order = availableIntents(intents)
  return [...intents]
    .sort((a, b) => order.indexOf(a.intent_type) - order.indexOf(b.intent_type))
    .map((query) => ({ ...query, result: byQuery.get(query.id) ?? null }))
}

export function intentPerformance(rows) {
  return availableIntents(rows).map((type) => {
    const checked = rows.filter((row) => row.intent_type === type && row.result)
    const mentioned = checked.filter((row) => row.result.brand_mentioned).length
    return {
      type,
      mentioned,
      total: checked.length,
      rate: checked.length ? mentioned / checked.length : null,
    }
  })
}

export function performanceSummary(brand, performance) {
  const measured = performance.filter((item) => item.total > 0)
  if (measured.length === 0) return `Visibility for ${brand} has not been measured yet.`
  const full = measured.filter((item) => item.mentioned === item.total).map((item) => item.type)
  const gaps = measured.filter((item) => item.mentioned < item.total).map((item) => item.type)
  if (gaps.length === 0) {
    return `${brand} appears in every analyzed query across ${joinList(full)} intents.`
  }
  const missing = `is missing from some or all ${joinList(gaps)} queries`
  return full.length
    ? `${brand} appears in every ${joinList(full)} query, but ${missing}.`
    : `${brand} ${missing}.`
}

function sampleOmittedQueries(rows, intents, offset = 0, limit = 2) {
  const pool = []
  const seen = new Set()
  for (const row of rows) {
    if (!row.result || row.result.brand_mentioned || !intents.has(row.intent_type)) continue
    const text = (row.query_text ?? '').trim()
    if (text && !seen.has(text.toLowerCase())) {
      seen.add(text.toLowerCase())
      pool.push(text)
    }
  }
  if (pool.length <= limit) return pool
  const start = offset % pool.length
  return [...pool.slice(start), ...pool.slice(0, start)].slice(0, limit)
}

function schemaRecommendation(product, rows, offset = 0) {
  const omitted = rows.filter((row) => row.result && !row.result.brand_mentioned)
  const productGaps = product.structured_gaps ?? []
  if (productGaps.length === 0) return null
  if (omitted.length === 0) {
    const fields = productGaps
      .filter((gap) => gap !== 'product_jsonld')
      .map(gapLabelText)
    const change = productGaps.includes('product_jsonld')
      ? `Add Product JSON-LD to ${product.product_name}`
      : `Update the Product JSON-LD for ${product.product_name}`
    return {
      headline: `${change}${fields.length ? ` with ${joinList(fields)}` : ''}.`,
      rationale: `The official product page was audited and its structured data is missing ${joinList(fields.length ? fields : ['product information'])}. This is a page-level schema finding; visibility was not used to infer impact.`,
    }
  }

  const matchedGaps = productGaps.filter((gap) => omitted.some((row) => gapMatchesRow(gap, row)))
  const gaps = matchedGaps.length > 0 ? matchedGaps : productGaps
  const related = omitted.filter((row) => gaps.some((gap) => gapMatchesRow(gap, row)))
  const effectiveRelated = related.length > 0 ? related : omitted
  if (effectiveRelated.length === 0) return null

  const order = availableIntents(rows)
  const relatedTypes = order.filter((type) => effectiveRelated.some((r) => r.intent_type === type))
  const fields = gaps.filter((gap) => gap !== 'product_jsonld').map((gap) => gapLabelText(gap))
  let change
  if (gaps.includes('product_jsonld')) {
    change = `Add product schema to ${product.product_name}`
    if (fields.length) change += `, including ${joinList(fields)},`
  } else {
    change = `Update product schema on ${product.product_name} to include ${joinList(fields)}`
  }
  const matchedIntents = new Set(relatedTypes)
  const examples = sampleOmittedQueries(rows, matchedIntents, offset, 2)
  const examplesText = examples.length
    ? `, such as ${examples.map((q) => `"${q}"`).join(' and ')}`
    : ''
  // "can better match", not "will recommend": the link to visibility is not proven.
  return {
    headline: `${change} so AI search engines can better match it to ${joinList(relatedTypes)} queries.`,
    rationale: `The brand is currently omitted from ${effectiveRelated.length} related ${
      effectiveRelated.length === 1 ? 'query' : 'queries'
    }${examplesText}.`,
  }
}

// Format produced by the backend for price mismatches.
const PRICE_PATTERN = /official INR ([\d.]+) vs marketplace INR ([\d.]+)/

function priceRecommendation(action, product, rows = [], offset = 0) {
  const name = product?.product_name ?? 'this product'
  const match = PRICE_PATTERN.exec(action.description)
  const base = match
    ? `Official store: ${formatINR(Number(match[1]))}. Marketplace: ${formatINR(Number(match[2]))}.`
    : 'The two sources currently show different prices.'
  const priceExamples = sampleOmittedQueries(rows, new Set(['price']), offset, 2)
  const extra = priceExamples.length
    ? ` Affects omitted price queries such as ${priceExamples.map((q) => `"${q}"`).join(' and ')}.`
    : ''
  return {
    headline: `Align the price of ${name} between your official store and the marketplace listing so AI search engines see one consistent price.`,
    rationale: base + extra,
  }
}

export function buildRecommendations(actions, evidence, rows) {
  const products = new Map(evidence.map((item) => [item.id, item]))
  return [...actions]
    .sort((a, b) => a.priority - b.priority)
    .map((action, index) => {
      const product = products.get(action.linked_evidence_id) ?? null
      const isPrice = action.action_type === 'price_harmonization'
      const text = isPrice
        ? priceRecommendation(action, product, rows, index)
        : (product && schemaRecommendation(product, rows, index)) || {
            headline: `Review the product schema for ${product?.product_name ?? 'the affected product'}.`,
            rationale: 'A gap was found that may limit how AI search engines describe it.',
          }
      return {
        id: action.id,
        priority: action.priority,
        category: isPrice
          ? 'Price consistency'
          : action.action_type === 'schema_patch'
            ? 'Product schema'
            : 'Optimization',
        usesVisibility: !isPrice && rows.some((row) => row.result && row.result.evaluator !== 'simulated'),
        product,
        competitorGapSummary: action.competitor_gap_summary ?? null,
        jsonldPatch: action.jsonld_patch ?? null,
        impactScore: action.impact_score ?? 0,
        effort: action.effort ?? 'medium',
        validationStep: action.validation_step ?? 'Re-run the audit and confirm the issue is resolved.',
        ...text,
      }
    })
}

export function competitorDisplacement(records = [], actions = []) {
  const counts = new Map()
  const reasons = []
  const seenReasons = new Set()

  for (const record of records) {
    if (record.brand_mentioned) continue
    for (const brand of record.competitors_mentioned ?? []) {
      const name = String(brand).trim()
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
    }
    const reason = (record.omission_reason ?? '').trim()
    if (reason && !seenReasons.has(reason.toLowerCase())) {
      seenReasons.add(reason.toLowerCase())
      reasons.push(reason)
    }
  }

  const topCompetitors = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 6)
    .map(([name, count]) => ({ name, count }))

  const actionSummary = actions.find((a) => a.competitor_gap_summary)?.competitor_gap_summary ?? null
  const summary = reasons[0] ?? actionSummary

  return { topCompetitors, summary }
}

// Ordered: the first matching rule wins.
const WARNING_RULES = [
  [/robots\.txt unavailable.*switching to search-grounded/i, 'Robots blocked direct crawling; product discovery continued through search results.'],
  [/robots\.txt/i, 'The site’s robots policy or robots endpoint limited direct crawling; see discovery diagnostics for fallback results.'],
  [/does not price in INR/i, 'The configured official store does not list rupee prices, so non-rupee prices were left out.'],
  [/no product urls/i, 'No product page URLs were found through the available discovery methods.'],
  [/no candidate product urls matched the category|no product pages matched/i, 'No discovered product page was confirmed for the requested category.'],
  [/unverified product excluded/i, 'Some candidate pages could not be confirmed as products in this category and were excluded.'],
  [/time budget/i, 'The audit reached its time limit, so coverage may be incomplete.'],
  [/^sitemap/i, 'Part of the official site index could not be read.'],
  [/product page|product data|redirected/i, 'Some product pages could not be audited.'],
]

export function describeWarnings(warnings) {
  const counts = new Map()
  for (const warning of warnings) {
    const rule = WARNING_RULES.find(([pattern]) => pattern.test(warning))
    const message = rule ? rule[1] : 'Some information could not be collected.'
    counts.set(message, (counts.get(message) ?? 0) + 1)
  }
  return [...counts].map(([message, count]) => ({ message, count }))
}

const SERVICE_DOWN = [
  'Service temporarily unavailable',
  'The analytics service cannot reach its data store. Try again shortly.',
]
const ERROR_COPY = {
  unsupported_brand: ['Brand not yet supported', 'Choose one of the supported brands.'],
  validation_error: ['Check your inputs', 'Review the brand, category and storefront URL, then try again.'],
  pipeline_capacity_reached: ['The platform is busy', 'Other audits are running right now.'],
  pipeline_failed: ['The audit could not be completed', 'Any results gathered before it stopped have been kept where possible.'],
  database_unavailable: SERVICE_DOWN,
  database_busy: SERVICE_DOWN,
  database_timeout: SERVICE_DOWN,
  network_error: ['Unable to connect', 'The analytics service could not be reached. Confirm it is running, then try again.'],
  client_timeout: ['This is taking longer than expected', 'A new audit may still be running. Running it again starts a separate audit.'],
  not_found: ['Report not found', 'This audit is no longer available.'],
}

export function describeError(error) {
  const [title, message] = ERROR_COPY[error.code] ?? [
    'Something went wrong',
    'The request could not be completed. Try again.',
  ]
  const hints = []
  if (error.details?.supported_brands) {
    hints.push(`Supported brands: ${joinList(error.details.supported_brands)}.`)
  }
  if (error.retryAfter) hints.push(`Try again in about ${error.retryAfter} seconds.`)
  // A short reference lets support find the server log without exposing internals.
  const reference = error.requestId ?? error.details?.investigation_id ?? null
  return { title, message, hints, reference }
}
