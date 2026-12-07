// Turns API data into plain, trustworthy brand-owner language. Pure functions, no network access.
import { formatINR, INTENT_TYPES, joinList } from '../format.js'

const LEGACY_GAP_INTENTS = {
  product_jsonld: INTENT_TYPES,
  price: ['price', 'price_value'],
  material: ['durability', 'occasion', 'comparison', 'specs_performance'],
  cushioning_spec: ['comfort', 'comparison', 'specs_performance'],
}

const GAP_PHRASES = {
  product_jsonld: 'structured product information',
  price: 'pricing',
  material: 'material details',
  cushioning_spec: 'cushioning details',
}

function gapLabelText(gap) {
  if (GAP_PHRASES[gap]) return GAP_PHRASES[gap]
  return String(gap || '')
    .replace(/_spec$/i, '')
    .replace(/_/g, ' ')
    .trim()
}

export function plainGapChip(gap, backendLabel = null) {
  if (backendLabel) {
    return String(backendLabel)
      .replace(/JSON-LD schema/gi, 'structured product information')
      .replace(/JSON-LD/gi, 'structured information')
      .replace(/_spec/gi, '')
  }
  if (gap === 'product_jsonld') return 'Missing structured product information'
  if (gap === 'price') return 'Price missing from structured info'
  if (gap === 'material') return 'Material missing from structured info'
  if (gap === 'cushioning_spec') return 'Cushioning details missing'
  const clean = gapLabelText(gap)
  return clean ? `Missing ${clean}` : 'Incomplete structured info'
}

export function isGroundedResult(result) {
  if (!result) return false
  const evaluator = String(result.evaluator ?? '').toLowerCase().replaceAll('-', '_')
  if (evaluator.startsWith('model_only:') || evaluator === 'simulated' || evaluator.includes('fallback')) {
    return false
  }
  return evaluator.startsWith('grounded:') || evaluator.startsWith('gemini_')
}

export function isModelOnlyResult(result) {
  if (!result) return false
  const evaluator = String(result.evaluator ?? '').toLowerCase().replaceAll('-', '_')
  return evaluator.startsWith('model_only:')
}

/**
 * Strictly classifies AI visibility so model-only previews are never
 * presented as live Search rankings or percentage Share-of-Voice.
 */
export function classifyVisibility(reportOrVisibility, brandName = '') {
  const visibility = reportOrVisibility?.agent_2_visibility ?? reportOrVisibility ?? {}
  const summary = visibility.summary ?? {}
  const records = Array.isArray(visibility.records) ? visibility.records : []

  const simulated = Boolean(summary.simulated) || (
    records.length > 0 && records.every((r) => String(r.evaluator ?? '').toLowerCase() === 'simulated')
  )

  const groundedRecords = records.filter(isGroundedResult)
  const modelOnlyRecords = records.filter(isModelOnlyResult)

  const searchGroundedCount = simulated
    ? 0
    : (summary.grounded_queries ?? (groundedRecords.length || summary.total_queries || 0))
  const modelOnlyCount = simulated
    ? 0
    : (summary.model_only_queries ?? modelOnlyRecords.length)

  const mentionedCount = groundedRecords.length > 0
    ? groundedRecords.filter((r) => r.brand_mentioned).length
    : (summary.mentioned ?? 0)

  const brand = brandName || 'the brand'

  if (simulated) {
    return {
      mode: 'unmeasured',
      simulated: true,
      searchGroundedCount: 0,
      modelOnlyCount: 0,
      mentionedCount: 0,
      mentionRate: null,
      showPercentage: false,
      percentageLabel: null,
      badgeLabel: 'Preview only · no live Search',
      shortStatus: 'Not measured',
      headline: 'Visibility not measured',
      detail: 'Simulated preview data is excluded from visibility measurements and scores.',
      disclaimer: 'Simulated preview data is not a live measurement and is excluded from scores.',
    }
  }

  if (searchGroundedCount > 0) {
    const rate = summary.mention_rate ?? (mentionedCount / searchGroundedCount)
    const pct = Math.round(rate * 100)
    return {
      mode: 'grounded',
      simulated: false,
      searchGroundedCount,
      modelOnlyCount,
      mentionedCount,
      mentionRate: rate,
      showPercentage: true,
      percentageLabel: `${pct}% Share-of-Voice`,
      badgeLabel: 'Search-grounded result',
      shortStatus: `${pct}% Share-of-Voice`,
      headline: `${mentionedCount} of ${searchGroundedCount} Search-grounded answers`,
      detail: `${brand} appeared in ${mentionedCount} of ${searchGroundedCount} shopper questions checked with live Google Search.`,
      disclaimer:
        modelOnlyCount > 0
          ? `${modelOnlyCount} additional answers were Gemini previews without live Search and are excluded from this score.`
          : 'Measured across unbranded shopper questions using live Google Search grounding.',
    }
  }

  if (modelOnlyCount > 0) {
    return {
      mode: 'model_preview',
      simulated: false,
      searchGroundedCount: 0,
      modelOnlyCount,
      mentionedCount: 0,
      mentionRate: null,
      showPercentage: false,
      percentageLabel: null,
      badgeLabel: 'Gemini preview · no live Search',
      shortStatus: 'Not measured — Gemini preview available',
      headline: 'Gemini preview without live Search',
      detail: `${modelOnlyCount} Gemini ${modelOnlyCount === 1 ? 'answer is' : 'answers are'} available below as a model preview without live Search.`,
      disclaimer: 'These are model recommendations, not observed search-grounded results.',
    }
  }

  return {
    mode: 'unmeasured',
    simulated: false,
    searchGroundedCount: 0,
    modelOnlyCount: 0,
    mentionedCount: 0,
    mentionRate: null,
    showPercentage: false,
    percentageLabel: null,
    badgeLabel: 'Visibility not measured',
    shortStatus: 'Not measured',
    headline: 'Visibility not measured',
    detail: 'No live Search-grounded results were available for this run.',
    disclaimer: 'Configure live Search grounding and run the audit again to measure AI visibility.',
  }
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

export function visibilityLevel(rate) {
  if (rate === null || rate === undefined) return { label: 'Not measured', tone: 'slate' }
  if (rate >= 0.7) return { label: 'Strong', tone: 'emerald' }
  if (rate >= 0.4) return { label: 'Moderate', tone: 'amber' }
  return { label: 'Low', tone: 'rose' }
}

// One row per query, joined with its visibility result.
export function buildQueryRows(intents = [], records = []) {
  const byQuery = new Map(records.map((record) => [record.query_id, record]))
  const order = availableIntents(intents)
  return [...intents]
    .sort((a, b) => order.indexOf(a.intent_type) - order.indexOf(b.intent_type))
    .map((query) => ({ ...query, result: byQuery.get(query.id) ?? null }))
}

export function intentPerformance(rows) {
  return availableIntents(rows).map((type) => {
    const checked = rows.filter((row) => row.intent_type === type && isGroundedResult(row.result))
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
    if (!isGroundedResult(row.result) || row.result.brand_mentioned || !intents.has(row.intent_type)) continue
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

const PRICE_PATTERN = /official INR ([\d.]+) vs marketplace INR ([\d.]+)/

function describeOnPageEvidence(product, gaps) {
  const notes = []
  if (product?.material && gaps.includes('material')) {
    notes.push(`The page mentions "${product.material}" as the material`)
  }
  if (product?.cushioning_spec && gaps.includes('cushioning_spec')) {
    notes.push(`the page describes "${product.cushioning_spec}" cushioning`)
  }
  if (product?.price !== null && product?.price !== undefined && gaps.includes('price')) {
    notes.push(`the page displays a price of ${formatINR(product.price)}`)
  }
  return notes
}

function buildSchemaFixCopy(product, rows, offset = 0) {
  const gaps = product.structured_gaps ?? []
  const missingLabels = gaps
    .filter((g) => g !== 'product_jsonld')
    .map(gapLabelText)
  const omitted = rows.filter((row) => isGroundedResult(row.result) && !row.result.brand_mentioned)
  const matchedGaps = gaps.filter((gap) => omitted.some((row) => gapMatchesRow(gap, row)))
  const activeGaps = matchedGaps.length > 0 ? matchedGaps : gaps
  const related = omitted.filter((row) => activeGaps.some((gap) => gapMatchesRow(gap, row)))
  const order = availableIntents(rows)
  const relatedTypes = order.filter((type) => related.some((r) => r.intent_type === type))
  const examples = sampleOmittedQueries(rows, new Set(relatedTypes), offset, 2)

  const onPageFacts = describeOnPageEvidence(product, gaps)
  const targetDetail = missingLabels.length ? joinList(missingLabels) : 'core product details'

  const title = gaps.includes('product_jsonld')
    ? `Add structured product details to ${product.product_name}`
    : `Add ${targetDetail} to ${product.product_name}`

  const whatWeFound = onPageFacts.length > 0
    ? `${joinList(onPageFacts).replace(/^\w/, (c) => c.toUpperCase())}, but ${onPageFacts.length === 1 ? 'that detail is' : 'those details are'} missing from the product’s structured information.`
    : gaps.includes('product_jsonld')
      ? `No structured product information was found on the page for ${product.product_name}, even though product details appear in the page text.`
      : `The structured product information for ${product.product_name} is missing ${targetDetail}.`

  const whyItMatters = related.length > 0 && examples.length > 0
    ? `Adding verified ${targetDetail} helps AI systems match and describe ${product.product_name} accurately for shopper questions like ${examples.map((q) => `"${q}"`).join(' and ')}.`
    : `That detail helps AI systems read and describe the product accurately when shoppers compare options.`

  const whatToDo = gaps.includes('product_jsonld')
    ? `Publish structured product information on this page that includes ${targetDetail}.`
    : `Add the verified ${targetDetail} to this product’s structured product information.`

  return { title, whatWeFound, whyItMatters, whatToDo }
}

function buildPriceFixCopy(action, product, rows = [], offset = 0) {
  const name = product?.product_name ?? 'this product'
  const match = PRICE_PATTERN.exec(action.description ?? '')
  const priceExamples = sampleOmittedQueries(rows, new Set(['price']), offset, 2)

  const title = `Align listed pricing for ${name}`
  const whatWeFound = match
    ? `Your official store shows ${formatINR(Number(match[1]))}, while a marketplace listing shows ${formatINR(Number(match[2]))}.`
    : `Your official store and marketplace listing currently show different prices for ${name}.`
  const whyItMatters = priceExamples.length > 0
    ? `Conflicting prices make AI shopping answers less confident for budget searches like ${priceExamples.map((q) => `"${q}"`).join(' and ')}.`
    : `Consistent pricing helps AI shopping assistants quote accurate prices and recommend your official store.`
  const whatToDo = `Verify the active selling price for ${name} and align your official store and marketplace listings.`

  return { title, whatWeFound, whyItMatters, whatToDo }
}

export function buildRecommendations(actions = [], evidence = [], rows = []) {
  const products = new Map(evidence.map((item) => [item.id, item]))
  const hasGroundedRows = rows.some((row) => isGroundedResult(row.result))
  return [...actions]
    .sort((a, b) => a.priority - b.priority)
    .map((action, index) => {
      const product = products.get(action.linked_evidence_id) ?? null
      const isPrice = action.action_type === 'price_harmonization'
      const copy = isPrice
        ? buildPriceFixCopy(action, product, rows, index)
        : product
          ? buildSchemaFixCopy(product, rows, index)
          : {
              title: 'Review product pages we couldn’t verify',
              whatWeFound: 'Some product details could not be confirmed from the store pages checked.',
              whyItMatters: 'Clear, machine-readable facts help AI assistants recommend the right products.',
              whatToDo: 'Check that key product pages load reliably and include verified pricing and specifications.',
            }

      return {
        id: action.id,
        priority: action.priority,
        category: isPrice ? 'Price consistency' : 'Product details',
        usesVisibility: !isPrice && hasGroundedRows,
        product,
        title: copy.title,
        whatWeFound: copy.whatWeFound,
        whyItMatters: copy.whyItMatters,
        whatToDo: copy.whatToDo,
        // Keep headline/rationale aliases cleanly in plain language too
        headline: copy.title,
        rationale: copy.whatWeFound,
        competitorGapSummary: hasGroundedRows ? action.competitor_gap_summary ?? null : null,
        jsonldPatch: action.jsonld_patch ?? null,
        impactScore: action.impact_score ?? 0,
        effort: action.effort ?? 'medium',
        validationStep: action.validation_step ?? 'Run the audit again to confirm this fix is verified.',
      }
    })
}

export function summarizeProduct(product) {
  const gaps = product.structured_gaps ?? []
  const labels = product.schema_audit_labels ?? {}
  const foundFacts = []

  if (product.price !== null && product.price !== undefined) {
    foundFacts.push({ label: 'Price', value: formatINR(product.price) })
  }
  if (product.material) {
    foundFacts.push({
      label: 'Material',
      value: product.material.charAt(0).toUpperCase() + product.material.slice(1),
    })
  }
  if (product.cushioning_spec) {
    foundFacts.push({
      label: 'Cushioning',
      value: product.cushioning_spec.charAt(0).toUpperCase() + product.cushioning_spec.slice(1),
    })
  }

  const extraSpecs = Object.entries(product.extracted_specs ?? {}).filter(
    ([key, val]) => val && !['material', 'cushioning_spec'].includes(key),
  )
  for (const [key, val] of extraSpecs.slice(0, 3)) {
    const cleanKey = key.replace(/_spec$/i, '').replace(/_/g, ' ')
    foundFacts.push({
      label: cleanKey.charAt(0).toUpperCase() + cleanKey.slice(1),
      value: String(val),
    })
  }

  const attentionItems = gaps.map((gap) => plainGapChip(gap, labels[gap]))

  return {
    foundFacts,
    attentionItems,
    needsAttention: attentionItems.length > 0,
  }
}

export function competitorDisplacement(records = [], actions = []) {
  const counts = new Map()
  const reasons = []
  const seenReasons = new Set()

  for (const record of records) {
    if (!isGroundedResult(record)) continue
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

  const hasGroundedRows = records.some((record) => isGroundedResult(record))
  const actionSummary = hasGroundedRows
    ? actions.find((a) => a.competitor_gap_summary)?.competitor_gap_summary ?? null
    : null
  const summary = reasons[0] ?? actionSummary

  return { topCompetitors, summary }
}

// Ordered: the first matching rule wins. Kept free of raw technical jargon for main report notes.
const WARNING_RULES = [
  [/robots\.txt unavailable.*switching to search-grounded/i, 'Direct site crawling was restricted, so product discovery continued through search results.'],
  [/robots\.txt/i, 'The store’s access rules limited direct crawling; available pages were still checked where possible.'],
  [/does not price in INR/i, 'The configured store does not list prices in Indian Rupees, so non-rupee prices were left out.'],
  [/no product urls/i, 'No product page links could be found automatically for this store.'],
  [/no candidate product urls matched the category|no product pages matched/i, 'No discovered product page could be confirmed for this category.'],
  [/unverified product excluded/i, 'Some candidate pages could not be confirmed as matching products and were excluded.'],
  [/time budget/i, 'The audit reached its time limit, so some pages or answers may be incomplete.'],
  [/^sitemap/i, 'Part of the store’s page directory could not be read.'],
  [/product page|product data|redirected/i, 'Some product pages could not be verified.'],
  [/model_only|gemini|visibility not measured|incomplete/i, 'Live Search visibility could not be fully measured for every question.'],
]

export function describeWarnings(warnings = []) {
  const counts = new Map()
  for (const warning of warnings) {
    const rule = WARNING_RULES.find(([pattern]) => pattern.test(warning))
    const message = rule ? rule[1] : 'Some store details could not be collected.'
    counts.set(message, (counts.get(message) ?? 0) + 1)
  }
  return [...counts].map(([message, count]) => ({ message, count }))
}

export function summarizeAuditStages(data) {
  const { investigation, agent_1_intents: intents = [], agent_3_evidence: products = [], agent_4_actions: actions = [], coverage = {} } = data
  const vis = classifyVisibility(data, investigation.brand_name)
  const diag = investigation.discovery_diagnostics ?? {}

  const step1Status = intents.length > 0 ? 'complete' : 'unavailable'
  const step2Blocked = diag.robots?.status === 'blocked' || diag.robots?.status === 'unavailable'
  const step2Status = products.length > 0
    ? (step2Blocked || products.length < (coverage.product_target ?? 5) ? 'partial' : 'complete')
    : 'unavailable'
  const step3Status = products.length > 0
    ? (investigation.warnings?.length ? 'partial' : 'complete')
    : 'unavailable'
  const step4Status = vis.mode === 'grounded' && actions.length > 0
    ? 'complete'
    : actions.length > 0 || vis.mode === 'model_preview'
      ? 'partial'
      : investigation.status === 'completed'
        ? 'complete'
        : 'partial'

  return [
    {
      number: 1,
      title: 'Preparing shopper questions',
      status: step1Status,
      detail: intents.length > 0
        ? `Prepared ${intents.length} shopper questions for ${investigation.category}.`
        : 'Could not prepare shopper questions before the run stopped.',
    },
    {
      number: 2,
      title: 'Finding product pages',
      status: step2Status,
      detail: products.length > 0
        ? `Confirmed ${products.length} product ${products.length === 1 ? 'page' : 'pages'} for ${investigation.brand_name}.${step2Blocked ? ' Direct crawling was limited, so fallback discovery was used.' : ''}`
        : 'No matching product pages could be confirmed for this category.',
    },
    {
      number: 3,
      title: 'Checking product information',
      status: step3Status,
      detail: products.length > 0
        ? `Reviewed on-page facts and structured product data across ${products.length} ${products.length === 1 ? 'page' : 'pages'}.`
        : 'Product details could not be checked because no pages were confirmed.',
    },
    {
      number: 4,
      title: 'Preparing recommendations',
      status: step4Status,
      detail: vis.mode === 'grounded'
        ? `Checked live Search answers and prioritized ${actions.length} recommended ${actions.length === 1 ? 'fix' : 'fixes'}.`
        : vis.mode === 'model_preview'
          ? `Prepared ${actions.length} product-level ${actions.length === 1 ? 'fix' : 'fixes'} and a Gemini preview (no live Search grounding).`
          : `Prepared ${actions.length} product-level ${actions.length === 1 ? 'fix' : 'fixes'}; live AI visibility was not measured.`,
    },
  ]
}

export function checkComparability(runA, runB) {
  if (!runA || !runB || runA.id === runB.id) {
    return { comparable: false, reason: 'Select two different runs to compare.' }
  }
  const sameBrand = String(runA.brand_name).trim().toLowerCase() === String(runB.brand_name).trim().toLowerCase()
  const sameCategory = String(runA.category).trim().toLowerCase() === String(runB.category).trim().toLowerCase()
  if (!sameBrand || !sameCategory) {
    return { comparable: false, reason: 'Only audits for the same brand and product category can be compared.' }
  }
  const finishedStatuses = new Set(['completed', 'partial'])
  if (!finishedStatuses.has(runA.status) || !finishedStatuses.has(runB.status)) {
    return { comparable: false, reason: 'Incomplete or failed audits cannot be compared fairly.' }
  }
  if ((runA.products_audited ?? 0) === 0 || (runB.products_audited ?? 0) === 0) {
    return { comparable: false, reason: 'Both audits need checked product pages to compare.' }
  }
  return { comparable: true, reason: 'Same brand and category with verified product checks.' }
}

const SERVICE_DOWN = [
  'Service temporarily unavailable',
  'The audit service cannot reach its database right now. Try again shortly.',
]
const ERROR_COPY = {
  unsupported_brand: ['Brand not yet supported', 'Choose one of the supported brands or enter a valid public store URL.'],
  validation_error: ['Check your inputs', 'Review the brand, category and store URL, then try again.'],
  pipeline_capacity_reached: ['The audit queue is busy', 'Other audits are running right now.'],
  pipeline_failed: ['The audit stopped before finishing', 'Any results gathered before it stopped have been saved where possible.'],
  database_unavailable: SERVICE_DOWN,
  database_busy: SERVICE_DOWN,
  database_timeout: SERVICE_DOWN,
  network_error: ['Unable to connect', 'The audit service could not be reached. Confirm the backend is running, then try again.'],
  client_timeout: ['This run is taking longer than expected', 'The audit may still finish on the server. Check Audit history or open saved results if available.'],
  not_found: ['Report not found', 'This audit report is no longer available.'],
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
  const reference = error.requestId ?? error.details?.investigation_id ?? null
  return { title, message, hints, reference }
}
