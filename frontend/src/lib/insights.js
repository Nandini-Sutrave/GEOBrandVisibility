// Turns API data into plain, trustworthy brand-owner language. Pure functions, no network access.
import { formatINR, INTENT_TYPES, joinList, safeHttpUrl, titleCase } from '../format.js'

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

function summarizeList(items = [], cap = 4) {
  const clean = items.map((s) => String(s || '').trim()).filter(Boolean)
  if (clean.length === 0) return ''
  if (clean.length <= cap) return joinList(clean)
  return `${joinList(clean.slice(0, cap))} (+${clean.length - cap} more)`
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
  const mode = String(result.evaluation_mode ?? '').toLowerCase()
  if (mode === 'model_only' || mode === 'ungrounded' || mode === 'no_search' || mode === 'ai_recommendations') return false
  const evaluator = String(result.evaluator ?? '').toLowerCase().replaceAll('-', '_')
  if (evaluator.startsWith('model_only:') || evaluator.startsWith('ai_recommendations:') || evaluator === 'simulated' || evaluator.includes('fallback')) {
    return false
  }
  return evaluator.startsWith('grounded:') || evaluator.startsWith('search_grounded:') || evaluator.startsWith('gemini_') || mode === 'search_grounded'
}

export function isModelOnlyResult(result) {
  if (!result) return false
  const mode = String(result.evaluation_mode ?? '').toLowerCase()
  const evaluator = String(result.evaluator ?? '').toLowerCase().replaceAll('-', '_')
  return evaluator.startsWith('model_only:') || evaluator.startsWith('ai_recommendations:') || mode === 'ai_recommendations'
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
  const searchMentioned = groundedRecords.length > 0
    ? groundedRecords.filter((r) => r.brand_mentioned).length
    : (summary.mentioned ?? 0)
  const searchMentionRate = groundedRecords.length > 0
    ? searchMentioned / groundedRecords.length
    : (summary.search_mention_rate ?? (searchGroundedCount > 0 ? (summary.mention_rate ?? (searchMentioned / searchGroundedCount)) : null))
  const modelMentioned = modelOnlyRecords.length > 0
    ? modelOnlyRecords.filter((r) => r.brand_mentioned).length
    : (summary.mentioned ?? 0)
  const modelOnlyMentionRate = modelOnlyRecords.length > 0
    ? modelMentioned / modelOnlyRecords.length
    : (summary.model_only_mention_rate ?? (modelOnlyCount > 0 ? modelMentioned / modelOnlyCount : null))
  const searchRunCount = summary.search_run_count ?? groundedRecords.length
  const modelOnlyRunCount = summary.model_only_run_count ?? modelOnlyRecords.length

  if (simulated) {
    return {
      mode: 'unmeasured',
      simulated: true,
      searchGroundedCount: 0,
      modelOnlyCount: 0,
      mentionedCount: 0,
      mentionRate: null,
      searchMentionRate: null,
      modelOnlyMentionRate: null,
      searchRunCount: 0,
      modelOnlyRunCount: 0,
      showPercentage: false,
      percentageLabel: null,
      badgeLabel: 'Not measured',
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
      searchMentionRate: searchMentionRate ?? rate,
      modelOnlyMentionRate,
      searchRunCount,
      modelOnlyRunCount,
      showPercentage: true,
      percentageLabel: `${pct}% Mention Rate`,
      badgeLabel: 'Live search',
      shortStatus: `${pct}% · Live search`,
      headline: `${mentionedCount} of ${searchGroundedCount} queries`,
      detail: `${brand} appeared in ${mentionedCount} of ${searchGroundedCount} shopper questions.${modelOnlyCount > 0 && modelOnlyMentionRate !== null ? ` Also evaluated ${Math.round(modelOnlyMentionRate * 100)}% across ${modelOnlyCount} AI recommendation runs.` : ''}`,
      disclaimer: 'Measured across unbranded shopper questions.',
    }
  }

  if (modelOnlyCount > 0) {
    const denominator = modelOnlyRecords.length > 0 ? modelOnlyRecords.length : modelOnlyCount
    const rate = modelOnlyMentionRate ?? (denominator > 0 ? modelMentioned / denominator : 0)
    const pct = Math.round(rate * 100)
    return {
      mode: 'ai_recommendations',
      simulated: false,
      searchGroundedCount: 0,
      modelOnlyCount: denominator,
      mentionedCount: modelMentioned,
      mentionRate: rate,
      searchMentionRate: null,
      modelOnlyMentionRate: rate,
      searchRunCount: 0,
      modelOnlyRunCount,
      showPercentage: true,
      percentageLabel: `${pct}% Mention Rate`,
      badgeLabel: 'AI recommendations',
      shortStatus: `${pct}% · AI recommendations`,
      headline: `${modelMentioned} of ${denominator} AI recommendations`,
      detail: `${brand} appeared in ${modelMentioned} of ${denominator} shopper questions answered by Gemini.`,
      disclaimer: 'Measured across unbranded shopper questions answered by Gemini AI.',
    }
  }

  return {
    mode: 'unmeasured',
    simulated: false,
    searchGroundedCount: 0,
    modelOnlyCount: 0,
    mentionedCount: 0,
    mentionRate: null,
    searchMentionRate: null,
    modelOnlyMentionRate: null,
    searchRunCount: 0,
    modelOnlyRunCount: 0,
    showPercentage: false,
    percentageLabel: null,
    badgeLabel: 'Visibility not measured',
    shortStatus: 'Not measured',
    headline: 'Visibility not measured',
    detail: 'No AI recommendation results were available for this run.',
    disclaimer: 'Configure Gemini evaluation and run the audit again to measure AI visibility.',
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
  const byQuery = new Map()
  for (const record of records) {
    const group = byQuery.get(record.query_id) ?? { grounded: [], model: [] }
    const isModel = isModelOnlyResult(record)
    group[isModel ? 'model' : 'grounded'].push(record)
    byQuery.set(record.query_id, group)
  }
  const summarize = (items) => {
    if (!items?.length) return null
    const mentioned = items.filter((item) => item.brand_mentioned).length
    const ranks = items.map((item) => item.serp_rank).filter((rank) => Number.isFinite(rank))
    const latest = items[items.length - 1]
    return {
      ...latest,
      brand_mentioned: mentioned / items.length >= 0.5,
      mention_rate: mentioned / items.length,
      run_count: items.length,
      run_index: undefined,
      serp_rank: ranks.length ? ranks.sort((a, b) => a - b)[Math.floor(ranks.length / 2)] : null,
      competitors_mentioned: [...new Set(items.flatMap((item) => item.competitors_mentioned ?? []))],
      cited_urls: [...new Set(items.flatMap((item) => item.cited_urls ?? []))],
    }
  }
  const order = availableIntents(intents)
  return [...intents]
    .sort((a, b) => order.indexOf(a.intent_type) - order.indexOf(b.intent_type))
    .map((query) => {
      const results = byQuery.get(query.id) ?? { grounded: [], model: [] }
      const grounded = summarize(results.grounded)
      const model = summarize(results.model)
      return { ...query, result: grounded ?? model, groundedResult: grounded, modelResult: model }
    })
}

export function intentPerformance(rows, includeModelOnly = false) {
  return availableIntents(rows).map((type) => {
    const checked = rows.filter(
      (row) =>
        row.intent_type === type &&
        (isGroundedResult(row.result) || (includeModelOnly && isModelOnlyResult(row.result))),
    )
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
  const targetDetail = missingLabels.length ? summarizeList(missingLabels, 4) : 'core product details'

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
    : `For any detail not yet shown on the page, publish its confirmed value first. Then add only verified ${targetDetail} values to this product’s structured information.`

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

function buildShortChips(product) {
  const gaps = product?.structured_gaps ?? []
  const labels = product?.schema_audit_labels ?? {}
  return gaps.map((gap) => {
    if (labels[gap]) {
      return String(labels[gap])
        .replace(/Missing\s+/i, '')
        .replace(/from structured (product )?info(rmation)?/i, '')
        .replace(/JSON-LD schema/gi, 'structured product card')
        .replace(/JSON-LD/gi, 'structured info')
        .replace(/_spec/gi, '')
        .trim()
        .replace(/^\w/, (c) => c.toUpperCase())
    }
    const text = gapLabelText(gap)
    if (gap === 'product_jsonld') return 'Structured product card'
    if (gap === 'price') return 'Price'
    if (gap === 'material') return 'Material details'
    if (gap === 'cushioning_spec') return 'Cushioning details'
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : 'Structured info'
  })
}

function buildSharedTemplatePatch(gaps = []) {
  const patch = {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: '<PRODUCT_NAME>',
  }
  const properties = []
  for (const gap of gaps) {
    if (gap === 'product_jsonld') continue
    if (gap === 'material') {
      patch.material = '<VERIFIED_MATERIAL>'
    } else if (gap === 'price' || gap === 'product_jsonld') {
      patch.offers = {
        '@type': 'Offer',
        price: '<PRODUCT_PRICE>',
        priceCurrency: 'INR',
      }
    } else {
      properties.push({
        '@type': 'PropertyValue',
        name: gap.replace(/_spec$/i, '').replace(/_/g, ' '),
        value: `<VERIFIED_${gap.replace(/[^a-z0-9]/gi, '_').toUpperCase()}>`,
      })
    }
  }
  if (gaps.includes('product_jsonld') && !patch.offers) {
    patch.offers = { '@type': 'Offer', price: '<PRODUCT_PRICE>', priceCurrency: 'INR' }
  }
  if (properties.length > 0) patch.additionalProperty = properties
  return JSON.stringify(patch, null, 2)
}

function normalizeAttributeKey(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .replace(/_spec$/, '')
}

function findSchemaLabel(labels, attribute) {
  const key = normalizeAttributeKey(attribute)
  const found = Object.entries(labels ?? {}).find(([name]) => normalizeAttributeKey(name) === key)
  return String(found?.[1] ?? '')
}

/** Classifies what the audit actually established about an expected attribute. */
export function classifyProductAttribute(product = {}, attribute) {
  const key = normalizeAttributeKey(attribute)
  const gaps = (product.structured_gaps ?? []).map(normalizeAttributeKey)
  const gap = gaps.includes(key)
  const auditLabel = findSchemaLabel(product.schema_audit_labels, attribute).toLowerCase()
  const presentInText = /present in text|present on page|found in page/i.test(auditLabel)

  if (gap && presentInText) {
    return { key, status: 'in_text_not_schema', statusLabel: 'On page · add to structured data' }
  }
  if (gap) {
    return { key, status: 'missing_both', statusLabel: 'Add factual content + structured data' }
  }
  return { key, status: 'verified', statusLabel: 'Verified & aligned' }
}

function readableIntent(value) {
  return String(value ?? '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
}

function buildContextRecommendations(evidence, rows, reportData) {
  const investigation = reportData?.investigation ?? {}
  const visibility = classifyVisibility(reportData, investigation.brand_name)
  const target = Number(reportData?.coverage?.product_target ?? 0)
  const inspectable = evidence.filter((p) => p?.fetch_status !== 'fetch_failed')
  const audited = inspectable.length
  const warnings = investigation.warnings ?? []
  const diagnostics = investigation.discovery_diagnostics ?? {}
  const backendActions = reportData?.agent_4_actions ?? []
  const hasCatalogBackend = backendActions.some((a) => String(a?.root_cause ?? '').toLowerCase() === 'catalog gap')
  const deferred = Number(diagnostics?.static_crawl?.candidate_urls_deferred ?? 0)
  const hasDiscoveryLimit = investigation.status === 'partial' || warnings.some((item) =>
    /time budget|time limit|crawl limit|discovery incomplete|product page skipped|no product urls|robots/i.test(String(item)),
  ) || Object.values(diagnostics).some((item) => /limited|partial|timeout|blocked/i.test(String(item?.status ?? '')))
  const recs = []

  if ((audited === 0 || (target > 0 && audited < target && hasDiscoveryLimit && !hasCatalogBackend)) && (warnings.length > 0 || deferred > 0 || audited === 0)) {
    const why = warnings.find((item) => /time budget|time limit|crawl limit|discovery incomplete|product page skipped|no product urls|robots/i.test(String(item)))
    const blocked = audited === 0 || diagnostics?.robots?.status === 'blocked' || diagnostics?.robots?.status === 'blocked_or_unavailable'
    const cleanWhy = why ? String(why).replace(/^warning:\s*/i, '') : null
    recs.push({
      id: 'catalog-discoverability', priority: -100, category: blocked ? 'Site access' : 'Catalog coverage',
      isPriceFix: false, isPriceTierMismatch: false, isStoreWide: false, usesVisibility: false,
      rootCause: blocked ? 'unexplained' : 'catalog gap',
      product: null, affectedProducts: [], affectedCount: 0, missingChips: [], priceComparison: null,
      shortHeadline: blocked ? 'Storefront pages could not be crawled' : 'Expand crawled product coverage',
      shortSummary: blocked
        ? `0 of ${target || 'target'} official product pages loaded (${cleanWhy || 'site access blocked crawling'}).`
        : `${audited} of ${target} target product pages loaded${cleanWhy ? `; ${cleanWhy}` : ''}${deferred > 0 ? ` (${deferred} deferred by crawl limit)` : ''}.`,
      title: blocked ? 'Resolve storefront crawl access' : 'Expand crawled product coverage',
      whatWeFound: blocked
        ? `0 official product pages could be inspected (${cleanWhy || 'site rules or HTTP errors prevented loading'}).`
        : `Inspected ${audited} of ${target} target product pages${cleanWhy ? ` (${cleanWhy})` : ''}.`,
      whyItMatters: blocked
        ? 'Without loading actual store pages, product copy and structured data cannot be verified or diagnosed.'
        : 'Skipped or deferred product pages leave part of your assortment unverified against shopper queries.',
      whatToDo: blocked
        ? 'Verify that robots rules or firewall settings allow access to product and collection pages (or supply a reachable HTTPS collection URL) before re-running.'
        : 'Ensure product URLs are linked cleanly from the provided collection page and re-run to inspect the deferred products.',
      headline: blocked ? 'Resolve storefront crawl access' : 'Expand crawled product coverage',
      rationale: `${audited} official product pages verified.`,
      competitorGapSummary: null, competitorEvidenceMode: null, jsonldPatch: null,
      impactScore: 0, effort: 'medium', validationStep: 'Rerun the audit and confirm target product pages load cleanly.',
    })
  }

  if (visibility.mode !== 'unmeasured' && audited > 0) {
    const includeModelOnly = visibility.mode === 'ai_recommendations'
    const performance = intentPerformance(rows, includeModelOnly)
    const missed = performance.filter((item) => item.total > 0 && item.mentioned < item.total)
    const lowVisibility = visibility.mentionRate < 0.75 || missed.length > 0
    if (lowVisibility) {
      const records = reportData?.agent_2_visibility?.records ?? []
      const displacement = competitorDisplacement(records)
      const competitors = displacement.topCompetitors.slice(0, 3).map((item) => `${item.name} (${item.count})`)
      const basis = visibility.mode === 'grounded'
        ? 'evaluated answers'
        : 'Gemini AI recommendation responses'
      const missedLabels = missed.slice(0, 3).map((item) => readableIntent(item.type))
      const missedQueries = rows
        .filter((row) => missed.some((item) => item.type === row.intent_type) && row.result && !row.result.brand_mentioned)
        .map((row) => row.query_text)
        .filter(Boolean)
        .slice(0, 2)
      const sourceUrls = [...new Set(records
        .filter((record) => includeModelOnly ? isModelOnlyResult(record) : isGroundedResult(record))
        .flatMap((record) => record.cited_urls ?? [])
        .map((url) => safeHttpUrl(url))
        .filter(Boolean))].slice(0, 5)
      const topCompetitorText = competitors.length ? ` Competitors named in omitted answers included ${joinList(competitors)}.` : ''
      const whatWeFound = `${visibility.mentionedCount} of ${visibility.mode === 'grounded' ? visibility.searchGroundedCount : visibility.modelOnlyCount} ${basis} mentioned ${investigation.brand_name || 'the brand'}.${missedLabels.length ? ` Gaps appeared in ${joinList(missedLabels)} questions.` : ''}${topCompetitorText}`
      const headline = visibility.mentionRate < 0.4 ? 'Address low visibility on missed shopper intents' : 'Close remaining missed intent gaps'
      const whatToDo = `Update inspected collection and product pages to state explicit ${joinList(missedLabels) || 'category'} differentiators that directly answer the omitted shopper questions.`
      recs.push({
        id: 'intent-visibility-strategy', priority: 0, category: 'AI answer strategy',
        isPriceFix: false, isPriceTierMismatch: false, isStoreWide: false, usesVisibility: true,
        rootCause: 'unclear fit',
        product: null, affectedProducts: [], affectedCount: 0, missingChips: [], priceComparison: null,
        evidenceQueries: missedQueries, sourceUrls,
        shortHeadline: headline, shortSummary: whatWeFound,
        title: headline, whatWeFound,
        whyItMatters: 'Shopper questions combine product use, fit, price, and verified features. Clear answers on relevant pages help AI assistants match your products.',
        whatToDo, headline, rationale: whatWeFound, competitorGapSummary: null, competitorEvidenceMode: null,
        jsonldPatch: null, impactScore: 0, effort: 'medium',
        validationStep: 'Rerun the missed queries and measure whether mention rate increases in those intents.',
      })
    }
  }
  return recs
}

export function buildRecommendations(actions = [], evidence = [], rows = [], reportData = null) {
  const products = new Map(evidence.map((item) => [item.id, item]))
  const hasGroundedRows = rows.some((row) => isGroundedResult(row.result))
  const hasModelOnlyRows = rows.some((row) => isModelOnlyResult(row.result))
  const recommendations = [...actions]
    .sort((a, b) => a.priority - b.priority)
    .map((action, index) => {
      const product = products.get(action.linked_evidence_id) ?? null
      const isPrice = action.action_type === 'price_harmonization'
      const isBackendStoreWide = String(action.description ?? '').includes('[Store-wide template root cause]')
      const isCatalogCoverage = String(action.description ?? '').startsWith('[Catalog coverage]')
      const rootCauseLabel = String(action.description ?? '').replace(/^\[Store-wide template root cause\]\s*/, '').match(/^\[([^\]]+)\]/)?.[1] ?? null
      const sharedGaps = (product?.structured_gaps ?? []).map((gap) => String(gap).toLowerCase()).sort()
      const rowById = new Map(rows.map((r) => [String(r.id), r]))
      const explicitAffectedProducts = Array.isArray(action.affected_product_ids) && action.affected_product_ids.length > 0
        ? action.affected_product_ids.map((id) => products.get(id)).filter(Boolean)
        : []
      const affectedProducts = explicitAffectedProducts.length > 0
        ? explicitAffectedProducts
        : isBackendStoreWide
          ? evidence.filter((item) => JSON.stringify([...(item.structured_gaps ?? [])].map((gap) => String(gap).toLowerCase()).sort()) === JSON.stringify(sharedGaps))
          : []
      const affectedQueries = Array.isArray(action.affected_query_ids)
        ? action.affected_query_ids.map((id) => rowById.get(String(id))).filter(Boolean)
        : []
      const isStoreWide = affectedProducts.length > 1
      const rootCauseText = String(action.description ?? '').replace(/^\[Store-wide template root cause\]\s*/, '').replace(/\[[^\]]+\]\s*/g, '')
      const rootCauseFix = rootCauseText.match(/:\s*(.+?)(?:\s+alongside\s+(?:Search-grounded|model preview|visibility not measured)|\. Affected product pages:|$)/i)?.[1]?.replace(/\.$/, '')
      const rawCompetitorSummary = hasGroundedRows || hasModelOnlyRows ? action.competitor_gap_summary ?? null : null
      const [schemaCompetitorSummary, ...tierParts] = (rawCompetitorSummary ?? '').split(
        /\s*\|\s*(?=Assortment \/ Price-Tier Mismatch)/i,
      )
      const hasPriceTierMismatch = tierParts.length > 0 || /Assortment \/ Price-Tier Mismatch/i.test(rawCompetitorSummary ?? '')
      const competitorGapSummary = schemaCompetitorSummary?.trim() || null
      const priceTierSummary = tierParts.length > 0
        ? tierParts.join(' | ')
        : hasPriceTierMismatch
          ? rawCompetitorSummary
          : null
      const competitorEvidenceMode = /model-preview omission signal|model preview\s*\(?\s*no live search/i.test(rawCompetitorSummary ?? '')
        ? 'AI recommendations'
        : hasGroundedRows
          ? 'Live search'
          : hasModelOnlyRows
            ? 'AI recommendations'
            : null
      const copy = isCatalogCoverage
        ? {
          title: 'Improve catalog discovery coverage',
          whatWeFound: String(action.description).replace(/^\[Catalog coverage\]\s*/, ''),
          whyItMatters: 'A limited crawl sample cannot represent the full product assortment, so product and readiness conclusions may be incomplete.',
          whatToDo: 'Improve links from category pages to product details and rerun the audit to confirm broader coverage.',
        }
        : isStoreWide
          ? {
            title: 'Fix the shared product template',
            whatWeFound: `The same issue was found across ${affectedProducts.length} product pages. ${rootCauseFix || 'The shared product template needs attention.'}`,
            whyItMatters: `${affectedProducts.length} product pages share the same root cause, so a template-level correction can resolve the repeated issue while keeping each product’s own facts accurate.`,
            whatToDo: rootCauseFix || 'Update the shared template using each product’s verified values.',
          }
          : isPrice
            ? buildPriceFixCopy(action, product, rows, index)
            : product
              ? buildSchemaFixCopy(product, rows, index)
              : {
                title: 'Review product pages we couldn’t verify',
                whatWeFound: 'Some product details could not be confirmed from the store pages checked.',
                whyItMatters: 'Clear, machine-readable facts help AI assistants recommend the right products.',
                whatToDo: 'Check that key product pages load reliably and include verified pricing and specifications.',
              }

      const missingChips = isPrice || !product ? [] : buildShortChips(product)
      const priceMatch = isPrice ? PRICE_PATTERN.exec(action.description ?? '') : null
      const priceComparison = priceMatch
        ? { official: Number(priceMatch[1]), marketplace: Number(priceMatch[2]) }
        : null

      const shortHeadline = isCatalogCoverage
        ? 'Improve catalog discovery coverage'
        : isStoreWide
          ? `Fix the shared product template for ${affectedProducts.length} products`
          : isPrice
            ? `Align pricing for ${product?.product_name ?? 'this product'}`
            : product
              ? missingChips.length > 1
                ? `Add ${missingChips.length} missing product details`
                : missingChips.length === 1
                  ? `Add ${missingChips[0].toLowerCase()}`
                  : 'Update structured product details'
              : copy.title

      const onPageFacts = !isPrice && product ? describeOnPageEvidence(product, product.structured_gaps ?? []) : []
      const shortSummary = isCatalogCoverage || isStoreWide
        ? copy.whatWeFound
        : isPrice
          ? copy.whatWeFound
          : product
            ? onPageFacts.length > 0
              ? `${joinList(onPageFacts).replace(/^\w/, (c) => c.toUpperCase())}, but ${onPageFacts.length === 1 ? 'it is' : 'they are'} missing from machine-readable tags.`
              : (product.structured_gaps ?? []).includes('product_jsonld')
                ? 'This page has no machine-readable product card (Schema.org JSON-LD) for AI assistants to read.'
                : 'Add these verified product details to the page’s structured data so AI assistants can quote them accurately.'
            : copy.whatWeFound

      return {
        id: action.id,
        priority: action.priority,
        category: isPrice
          ? 'Price consistency'
          : isCatalogCoverage
            ? 'Catalog coverage'
            : isStoreWide
              ? `Shared template · ${rootCauseLabel || 'Product details'}`
              : rootCauseLabel || 'Product details',
        isPriceFix: isPrice,
        isPriceTierMismatch: false,
        isStoreWide,
        affectedProducts,
        affectedCount: affectedProducts.length,
        hasPriceTierMismatch,
        priceTierSummary,
        usesVisibility: !isPrice && (hasGroundedRows || hasModelOnlyRows),
        product: isStoreWide || isCatalogCoverage ? null : product,
        missingChips,
        priceComparison,
        shortHeadline,
        shortSummary,
        title: copy.title,
        whatWeFound: copy.whatWeFound,
        whyItMatters: copy.whyItMatters,
        whatToDo: copy.whatToDo,
        // Keep headline/rationale aliases cleanly in plain language too
        headline: copy.title,
        rationale: copy.whatWeFound,
        competitorGapSummary,
        competitorEvidenceMode,
        jsonldPatch: action.jsonld_patch ?? null,
        impactScore: action.impact_score ?? 0,
        effort: action.effort ?? 'medium',
        validationStep: action.validation_step ?? 'Run the audit again to confirm this fix is verified.',
        rootCause: action.root_cause ?? rootCauseLabel ?? 'unexplained',
        confidence: action.confidence ?? 0.7,
        tradeOff: action.trade_off ?? '',
        followUpMeasure: action.follow_up_measure ?? action.validation_step ?? 'Run the audit again to confirm this fix is verified.',
        affectedQueries,
        evidenceIds: Array.isArray(action.evidence_ids) ? action.evidence_ids : [],
      }
    })

  const priceTierRecommendations = recommendations
    .filter((recommendation) => recommendation.hasPriceTierMismatch && recommendation.product)
    .map((recommendation) => ({
      ...recommendation,
      id: `${recommendation.id}-price-tier`,
      category: 'Price-tier / assortment fit',
      isPriceFix: false,
      isPriceTierMismatch: true,
      hasPriceTierMismatch: false,
      missingChips: [],
      shortHeadline: `Review price-tier fit for ${recommendation.product.product_name}`,
      shortSummary: recommendation.priceTierSummary,
      title: `Review price-tier fit for ${recommendation.product.product_name}`,
      whatWeFound: recommendation.priceTierSummary,
      whyItMatters:
        'The product pages checked may not include an item in the budget or price range shoppers asked for. That is a catalog fit issue, not a structured-data fix.',
      whatToDo:
        'Confirm that the catalog carries products in the requested price range before changing product schema.',
      headline: `Review price-tier fit for ${recommendation.product.product_name}`,
      rationale: recommendation.priceTierSummary,
      competitorGapSummary: null,
      competitorEvidenceMode: null,
      jsonldPatch: null,
      validationStep:
        'Confirm the requested price range against the products your catalog actually carries.',
    }))
  const allRecommendations = [...recommendations, ...priceTierRecommendations]

  // Collapse exact, repeated product-schema gap sets into one template action.
  // Distinct gap sets, price-tier diagnoses, and price harmonization remain
  // product-specific so the report does not overgeneralize different issues.
  const schemaGroups = new Map()
  for (const recommendation of allRecommendations) {
    if (
      recommendation.isPriceFix ||
      recommendation.isPriceTierMismatch ||
      !recommendation.product ||
      recommendation.missingChips.length === 0
    ) continue
    const gaps = [...new Set(recommendation.product.structured_gaps ?? [])]
      .map((gap) => String(gap).toLowerCase())
      .sort()
    if (gaps.length === 0) continue
    const signature = JSON.stringify(gaps)
    const group = schemaGroups.get(signature) ?? []
    group.push(recommendation)
    schemaGroups.set(signature, group)
  }

  const emitted = new Set()
  const consolidated = []
  for (const recommendation of allRecommendations) {
    if (recommendation.isPriceFix || recommendation.isPriceTierMismatch || !recommendation.product) {
      consolidated.push(recommendation)
      continue
    }
    const signature = JSON.stringify(
      [...new Set(recommendation.product.structured_gaps ?? [])]
        .map((gap) => String(gap).toLowerCase())
        .sort(),
    )
    const group = schemaGroups.get(signature) ?? []
    if (group.length < 2) {
      consolidated.push(recommendation)
      continue
    }
    if (emitted.has(signature)) continue
    emitted.add(signature)
    const affectedProducts = group.map((item) => item.product)
    const missingChips = JSON.parse(signature).map((gap) => plainGapChip(gap))
    const names = summarizeList(affectedProducts.map((product) => product.product_name), 4)
    const attributes = summarizeList(missingChips, 4)
    const visibleCount = group.filter((item) =>
      JSON.parse(signature).some((gap) => classifyProductAttribute(item.product, gap).status === 'in_text_not_schema'),
    ).length
    const absentCount = group.filter((item) =>
      JSON.parse(signature).some((gap) => classifyProductAttribute(item.product, gap).status === 'missing_both'),
    ).length
    consolidated.push({
      id: `store-wide-${signature}`,
      priority: Math.min(...group.map((item) => item.priority)),
      category: 'Shared product template',
      isPriceFix: false,
      isPriceTierMismatch: false,
      isStoreWide: true,
      usesVisibility: group.some((item) => item.usesVisibility),
      product: null,
      affectedProducts,
      affectedCount: affectedProducts.length,
      missingChips,
      priceComparison: null,
      shortHeadline: `Update the shared product template for ${affectedProducts.length} products`,
      shortSummary: `${names} share the same structured-data gaps (${attributes}).`,
      title: 'Update the shared product template',
      whatWeFound: `Confirmed structured gaps across ${affectedProducts.length} product pages (${attributes}).${visibleCount ? ` Already visible in text on ${visibleCount} page${visibleCount === 1 ? '' : 's'}.` : ''}${absentCount ? ` Missing from visible text on ${absentCount} page${absentCount === 1 ? '' : 's'}.` : ''}`,
      whyItMatters:
        'Because these products share the same missing fields, one product-template update can address the repeated gap while preserving each item’s own verified values.',
      whatToDo: `First publish confirmed page content for details that are not yet shown. Then add ${attributes} to the shared product template, using each product’s own verified value.`,
      headline: 'Update the shared product template',
      rationale: `${affectedProducts.length} product pages have the same confirmed structured-data gaps.`,
      competitorGapSummary: null,
      competitorEvidenceMode: null,
      jsonldPatch: buildSharedTemplatePatch(JSON.parse(signature)),
      impactScore: Math.max(...group.map((item) => item.impactScore ?? 0)),
      effort: 'low',
      validationStep:
        'Validate the shared product template and confirm the affected pages publish their own correct structured attributes.',
    })
  }
  return [...buildContextRecommendations(evidence, rows, reportData), ...consolidated]
    .sort((a, b) => a.priority - b.priority)
}

export function summarizeProduct(product, expectedAttributes = []) {
  const gaps = product.structured_gaps ?? []
  const labels = product.schema_audit_labels ?? {}
  const isVisibleGap = (key) => {
    if (!gaps.includes(key)) return true
    const label = String(labels[key] ?? '').toLowerCase()
    return label.includes('present in text') || label.includes('present on page')
  }
  const foundFacts = []

  if (product.price !== null && product.price !== undefined && isVisibleGap('price')) {
    foundFacts.push({ label: 'Price', value: formatINR(product.price) })
  }
  if (product.material && isVisibleGap('material')) {
    foundFacts.push({
      label: 'Material',
      value: product.material.charAt(0).toUpperCase() + product.material.slice(1),
    })
  }
  if (product.cushioning_spec && isVisibleGap('cushioning_spec')) {
    foundFacts.push({
      label: 'Cushioning',
      value: product.cushioning_spec.charAt(0).toUpperCase() + product.cushioning_spec.slice(1),
    })
  }

  const extraSpecs = Object.entries(product.extracted_specs ?? {}).filter(
    ([key, val]) => val && !['material', 'cushioning_spec'].includes(key) && isVisibleGap(key),
  )
  for (const [key, val] of extraSpecs.slice(0, 3)) {
    const cleanKey = key.replace(/_spec$/i, '').replace(/_/g, ' ')
    foundFacts.push({
      label: cleanKey.charAt(0).toUpperCase() + cleanKey.slice(1),
      value: String(val),
    })
  }

  const attentionItems = gaps.map((gap) => plainGapChip(gap, labels[gap]))
  const checkedAttributes = new Set([
    ...expectedAttributes,
    ...gaps.filter((gap) => gap !== 'product_jsonld'),
    ...Object.keys(product.extracted_specs ?? {}),
    ...(product.material ? ['material'] : []),
    ...(product.cushioning_spec ? ['cushioning_spec'] : []),
  ].map(normalizeAttributeKey).filter(Boolean))
  const attributeStatuses = [...checkedAttributes].map((key) => ({
    ...classifyProductAttribute(product, key),
    label: gapLabelText(key),
  }))
  if (gaps.includes('product_jsonld')) {
    attributeStatuses.unshift({
      key: 'product_jsonld', status: 'missing_both', label: 'Product information card',
      detail: 'Add a structured product card',
    })
  }

  return {
    foundFacts,
    attentionItems,
    needsAttention: attentionItems.length > 0,
    attributeStatuses,
  }
}

const FINDING_EXPLANATIONS = {
  product_jsonld: {
    whyItMatters:
      'AI shopping assistants look for a standardized machine-readable product card (Schema.org) before quoting prices, specs, or availability.',
    solution:
      'Publish a Schema.org Product block on each affected page with name, price, currency, and core product attributes.',
  },
  price: {
    whyItMatters:
      'Shoppers frequently ask AI for products under a specific budget. Without machine-readable INR pricing, your product may be skipped.',
    solution:
      'Include a verified Offer price and INR currency in your structured product tags.',
  },
  material: {
    whyItMatters:
      'Buyers often filter by material or build quality (such as breathable mesh, leather, or metal finish).',
    solution:
      'Add the confirmed product material into your structured product specifications.',
  },
  cushioning_spec: {
    whyItMatters:
      'Comfort and support questions rely on cushioning specs; missing tags keep AI from matching your product for comfort searches.',
    solution:
      'Add verified cushioning or comfort details to your structured product information.',
  },
}

export function groupKeyFindings(products = [], actions = []) {
  const groups = new Map()
  const productById = new Map(products.map((p) => [p.id, p]))

  // 1. Price harmonization findings from actions
  const priceActions = actions.filter((a) => a.action_type === 'price_harmonization')
  if (priceActions.length > 0) {
    const affected = priceActions
      .map((a) => productById.get(a.linked_evidence_id))
      .filter(Boolean)
    groups.set('price_harmonization', {
      key: 'price_harmonization',
      title: 'Price mismatch between official store and marketplace',
      severity: 'High',
      tone: 'rose',
      explanation:
        'Your official website and a marketplace listing show different prices for the same item.',
      whyItMatters:
        'Conflicting prices reduce AI confidence and can cause assistants to recommend a marketplace over your official store.',
      solution:
        'Confirm your active selling price and align pricing across your official store and marketplace listings.',
      affectedProducts: affected,
      affectedCount: Math.max(affected.length, priceActions.length),
    })
  }

  // 2. Structured gap findings grouped across products
  for (const product of products) {
    const gaps = product.structured_gaps ?? []
    const labels = product.schema_audit_labels ?? {}
    for (const gap of gaps) {
      if (!groups.has(gap)) {
        const preset = FINDING_EXPLANATIONS[gap]
        const cleanLabel =
          gap === 'product_jsonld'
            ? 'structured product card'
            : gapLabelText(gap) || 'structured attribute'
        groups.set(gap, {
          key: gap,
          title: `Missing ${cleanLabel}`,
          chipLabel: cleanLabel.charAt(0).toUpperCase() + cleanLabel.slice(1),
          severity: gap === 'product_jsonld' || gap === 'price' ? 'High' : 'Medium',
          tone: gap === 'product_jsonld' || gap === 'price' ? 'rose' : 'amber',
          explanation:
            gap === 'product_jsonld'
              ? 'No machine-readable product card was found on these pages, even though product details appear in visible text.'
              : `Your page text may describe ${cleanLabel}, but it is missing from the machine-readable product tags AI assistants read.`,
          whyItMatters:
            preset?.whyItMatters ??
            `When shoppers compare ${cleanLabel}, AI systems need structured ${cleanLabel} fields to describe and recommend your product accurately.`,
          solution:
            preset?.solution ??
            `Add verified ${cleanLabel} to your store’s structured product template or product tags.`,
          affectedProducts: [],
          affectedCount: 0,
          presentInPageCount: 0,
          absentEverywhereCount: 0,
        })
      }
      const entry = groups.get(gap)
      entry.affectedProducts.push(product)
      entry.affectedCount = entry.affectedProducts.length
      const auditLabel = String(labels[gap] ?? '').toLowerCase()
      if (auditLabel.includes('present in text') || auditLabel.includes('present on page')) {
        entry.presentInPageCount += 1
      } else {
        entry.absentEverywhereCount += 1
      }
    }
  }

  for (const [key, finding] of groups) {
    if (key === 'price_harmonization' || key === 'product_jsonld') continue
    const visible = finding.presentInPageCount
    const absent = finding.absentEverywhereCount
    if (visible > 0 && absent === 0) {
      finding.explanation = `This detail was confirmed in visible product content on ${visible} ${visible === 1 ? 'page' : 'pages'}, but is missing from the structured product data on those pages.`
    } else if (visible > 0 && absent > 0) {
      finding.explanation = `This detail is present in visible content on ${visible} ${visible === 1 ? 'page' : 'pages'} but absent from structured data; it could not be confirmed anywhere on ${absent} other ${absent === 1 ? 'page' : 'pages'}.`
    } else {
      finding.explanation = `This detail could not be confirmed in visible product content or structured product data across ${finding.affectedCount} ${finding.affectedCount === 1 ? 'page' : 'pages'}.`
    }
  }

  return [...groups.values()].sort((a, b) => {
    const sevRank = (s) => (s === 'High' ? 0 : 1)
    return sevRank(a.severity) - sevRank(b.severity) || b.affectedCount - a.affectedCount
  })
}

export function competitorDisplacement(records = [], actions = []) {
  const counts = new Map()
  const reasons = []
  const seenReasons = new Set()

  const hasGroundedRows = records.some((record) => isGroundedResult(record))
  const pool = hasGroundedRows
    ? records.filter((record) => isGroundedResult(record))
    : records.filter((record) => isModelOnlyResult(record))

  for (const record of pool) {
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

  const actionSummary =
    pool.length > 0 ? actions.find((a) => a.competitor_gap_summary)?.competitor_gap_summary ?? null : null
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
  [/model_only|gemini|visibility not measured|incomplete/i, 'AI visibility evaluation was incomplete for some shopper questions.'],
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
  const step4Status = (vis.mode === 'grounded' || vis.mode === 'ai_recommendations') && actions.length > 0
    ? 'complete'
    : actions.length > 0 || vis.mode === 'ai_recommendations'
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
        ? `Checked AI answers and prioritized ${actions.length} recommended ${actions.length === 1 ? 'fix' : 'fixes'}.`
        : vis.mode === 'ai_recommendations'
          ? `Evaluated Gemini AI recommendations and prioritized ${actions.length} ${actions.length === 1 ? 'fix' : 'fixes'}.`
          : `Prepared ${actions.length} product-level ${actions.length === 1 ? 'fix' : 'fixes'}; AI visibility was not measured.`,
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

export function formatCountPct(count, total) {
  const safeTotal = Math.max(0, Number(total) || 0)
  const safeCount = Math.max(0, Number(count) || 0)
  const pct = safeTotal > 0 ? Math.round((safeCount / safeTotal) * 100) : 0
  return `${safeCount} of ${safeTotal} (${pct}%)`
}

export function decodeMojibake(text) {
  if (!text) return ''
  let out = String(text)
  // Repair double/triple UTF-8 mojibake sequences iteratively where segments fall in Latin-1 range
  for (let pass = 0; pass < 3; pass += 1) {
    if (!/[ÃÂÄâ]/.test(out)) break
    // Explicit fixes for Windows-1252 / triple-encoded Indian Rupee, apostrophes, and dashes
    const normalized = out
      .replace(/Äƒ¢Ã¢â€š¬Ã¢â€ž¢|Ã¢â‚¬â„¢|â€™|â€˜|Ã¢â‚¬Ëœ/g, '’')
      .replace(/Äƒ¢Ã¢â€š¬Ã…â€œ|Ã¢â‚¬Å“|Ã¢â‚¬Â|â€œ|â€/g, '"')
      .replace(/Ã¢â‚¬â€œ|â€“/g, '–')
      .replace(/Ã¢â‚¬â€|â€”/g, '—')
      .replace(/Ã¢â€šÂ¹|â‚¹/g, '₹')
      .replace(/Â·/g, '·')
      .replace(/Â\s+/g, ' ')
    if (normalized !== out) {
      out = normalized
      continue
    }
    // Attempt strict Latin-1 -> UTF-8 decode on contiguous <=0xFF chunks containing UTF-8 lead bytes
    const next = out.replace(/[\u0080-\u00ff]{2,}/g, (segment) => {
      try {
        const bytes = Uint8Array.from(segment, (ch) => ch.charCodeAt(0))
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
      } catch {
        return segment
      }
    })
    if (next === out) break
    out = next
  }
  return out
    .replace(/Äƒ[¢€š¬™œž¦]+/g, '’')
    .replace(/Ã¢[\u0080-\u00ff]{1,3}/g, '')
    .replace(/\uFFFD+/g, '')
}

export function sanitizePlainEnglish(text) {
  if (!text) return ''
  return decodeMojibake(text)
    .replace(/\[(?:Store-wide template root cause|Quick Schema Win|Content & Intent Gap|Grounded omission signal \/ schema opportunity|AI recommendation omission|Catalog \/ Price-Tier \/ Assortment Mismatch|Page-level schema finding|Catalog coverage|model preview \(no live Search\)|unclear fit|markup gap|content gap|catalog gap|off-site gap|unexplained)\]\s*/gi, '')
    .replace(/\bmodel preview\s*\(?\s*no live Search\)?/gi, 'AI recommendations')
    .replace(/Schema\.org Product JSON-LD/gi, 'structured product data')
    .replace(/JSON-LD schema/gi, 'structured product data')
    .replace(/JSON-LD/gi, 'structured product data')
    .replace(/\bproduct_jsonld\b/gi, 'structured product card')
    .replace(/\bstructured_gaps\b/gi, 'missing product details')
    .replace(/\bAIVisibilityRecord\b/g, 'AI answer record')
    .replace(/\bEvidenceRecord\b/g, 'product page record')
    .replace(/\bai_recommendations\b/gi, 'AI recommendations')
    .replace(/\bmodel_only\b/gi, 'AI recommendations')
    .replace(/\bsearch_grounded\b/gi, 'live search')
    .replace(/\bSERP\b/g, 'AI answer list')
    .replace(/\bschema_only\b/gi, 'only in structured data')
    .replace(/\bfetch_failed\b/gi, 'could not load')
    .replace(/\bcushioning_spec\b/gi, 'cushioning details')
    .replace(/\b([a-z]+)_spec\b/gi, (_, prefix) => `${prefix} details`)
    .replace(/jsonld/gi, 'structured data')
    .replace(/\s+/g, ' ')
    .trim()
}

function cleanCriterionLabel(raw) {
  const key = normalizeAttributeKey(raw)
  if (!key) return 'Product detail'
  if (key === 'product_jsonld') return 'Structured product card'
  if (key === 'price') return 'Price'
  if (key === 'material') return 'Material'
  if (key === 'cushioning') return 'Cushioning'
  return key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase())
}

const CAUSE_PLAIN_MAP = {
  'unclear fit': {
    cause: 'Product fit and specifications are unclear',
    change: 'Rewrite visible product copy so key specs, sizing, and intended use are explicitly stated in clear language.',
  },
  'markup gap': {
    cause: 'Facts are on the page but missing from structured product data',
    change: 'Publish the already-verified page facts inside your structured product data so AI systems can read them reliably.',
  },
  'content gap': {
    cause: 'Key shopper details are missing from both page text and structured data',
    change: 'Add confirmed specification and use-case details to the visible page first, then include them in structured product data.',
  },
  'catalog gap': {
    cause: 'Catalog coverage or price tier does not match this shopper question',
    change: 'Confirm product assortment and price-tier coverage in this category, and improve links from collection pages.',
  },
  'off-site gap': {
    cause: 'Competing brands or marketplace listings show stronger third-party alignment',
    change: 'Align official store pricing and product details with external listings and clarify standout differentiators.',
  },
  unexplained: {
    cause: 'Checked pages cover basic facts, so omission likely reflects broader brand authority or uninspected pages',
    change: 'Review uninspected pages and expand verifiable comparisons, reviews, and category context.',
  },
}

function cleanModelDisplayName(evaluator) {
  const raw = String(evaluator ?? '').trim()
  if (!raw) return 'Not measured'
  const stripped = raw.replace(/^(ai_recommendations|model_only|grounded|search_grounded):/i, '').trim()
  if (!stripped || stripped === 'simulated') return 'Preview simulator (not measured)'
  return stripped
}

/**
 * Single source of truth for the 4-Page + Appendix GEO Report structure
 * shared identically by ReportView and PrintReportView.
 */
export function buildStructuredReport(data, replayHistory = {}) {
  const investigation = data?.investigation ?? {}
  const intents = data?.agent_1_intents ?? []
  const visibility = data?.agent_2_visibility ?? { summary: {}, records: [] }
  const products = data?.agent_3_evidence ?? []
  const actions = data?.agent_4_actions ?? []
  const brand = investigation.brand_name || 'Your brand'
  const vis = classifyVisibility(data, brand)
  const rows = buildQueryRows(intents, visibility.records ?? [])
  const recs = buildRecommendations(actions, products, rows, data)

  const records = visibility.records ?? []
  const groundedRecords = records.filter(isGroundedResult)
  const modelOnlyRecords = records.filter(isModelOnlyResult)
  const validFallbackRecords = records.filter((r) => {
    const ev = String(r?.evaluator ?? '').toLowerCase()
    return ev && ev !== 'simulated' && !ev.includes('fallback') && !ev.includes('unavailable')
  })

  const activePool = groundedRecords.length > 0
    ? groundedRecords
    : !vis.simulated
      ? (modelOnlyRecords.length > 0 ? modelOnlyRecords : validFallbackRecords)
      : []

  const testMode = vis.simulated || activePool.length === 0
    ? 'not measured'
    : groundedRecords.length > 0 && modelOnlyRecords.length === 0
      ? 'live search'
      : 'AI recommendations'

  const evaluatedCount = activePool.length > 0
    ? activePool.length
    : (vis.mode === 'grounded' ? vis.searchGroundedCount : vis.mode === 'ai_recommendations' ? vis.modelOnlyCount : 0)
  const mentionedCount = activePool.length > 0
    ? activePool.filter((r) => r.brand_mentioned).length
    : vis.mentionedCount
  const verdictRate = evaluatedCount > 0 ? mentionedCount / evaluatedCount : null
  const verdictTone = verdictRate === null
    ? 'slate'
    : verdictRate >= 0.6
      ? 'emerald'
      : verdictRate >= 0.3
        ? 'amber'
        : 'rose'

  // Mentions by intent (counting evaluated answers per intent cleanly)
  const activeIntents = availableIntents(rows)
  const mentionsByIntent = activeIntents
    .map((type) => {
      const intentQueryIds = new Set(rows.filter((r) => r.intent_type === type).map((r) => r.id))
      const pool = activePool.filter((rec) => intentQueryIds.has(rec.query_id))
      const total = pool.length > 0 ? pool.length : rows.filter((r) => r.intent_type === type && r.result && r.result.evaluator !== 'simulated').length
      const mentioned = pool.length > 0
        ? pool.filter((rec) => rec.brand_mentioned).length
        : rows.filter((r) => r.intent_type === type && r.result?.brand_mentioned && r.result.evaluator !== 'simulated').length
      const pct = total > 0 ? Math.round((mentioned / total) * 100) : 0
      const tone = total === 0 ? 'slate' : pct >= 70 ? 'emerald' : pct >= 40 ? 'amber' : 'rose'
      return {
        type,
        label: readableIntent(type),
        mentioned,
        total,
        pct,
        countPct: formatCountPct(mentioned, total),
        tone,
      }
    })
    .filter((item) => item.total > 0 || rows.some((r) => r.intent_type === item.type))

  // Competitors named: count, share %, and typical recommendation position
  const compStats = new Map()
  for (const rec of activePool) {
    const comps = rec.competitors_mentioned ?? []
    comps.forEach((rawName, idx) => {
      const name = String(rawName || '').trim()
      if (!name) return
      const entry = compStats.get(name) ?? { name, count: 0, positions: [] }
      entry.count += 1
      entry.positions.push(idx + 1)
      compStats.set(name, entry)
    })
  }
  const competitorsNamed = [...compStats.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, 6)
    .map((item) => {
      const avgPos = item.positions.length
        ? item.positions.reduce((s, p) => s + p, 0) / item.positions.length
        : null
      return {
        name: item.name,
        count: item.count,
        totalAnswers: evaluatedCount,
        countPct: formatCountPct(item.count, evaluatedCount),
        typicalRank: avgPos !== null ? Number(avgPos.toFixed(1)) : null,
        rankText: avgPos !== null ? `Usually #${Math.round(avgPos)} in list` : 'Rank unavailable',
      }
    })

  // Always-on plain-English unmeasured notice
  const unevaluatedQueries = rows.filter((r) => !r.result || r.result.evaluator === 'simulated').length
  const failedProducts = products.filter((p) => p.fetch_status === 'fetch_failed')
  const diag = investigation.discovery_diagnostics ?? {}
  const deferredPages = Number(diag.static_crawl?.candidate_urls_deferred ?? 0)
  const unmeasuredParts = []
  if (testMode === 'not measured') {
    unmeasuredParts.push('AI recommendation answers were not measured in this run.')
  }
  if (unevaluatedQueries > 0) {
    unmeasuredParts.push(`${unevaluatedQueries} of ${rows.length} shopper ${unevaluatedQueries === 1 ? 'question was' : 'questions were'} not evaluated.`)
  }
  if (failedProducts.length > 0) {
    unmeasuredParts.push(`${failedProducts.length} store ${failedProducts.length === 1 ? 'page could not be' : 'pages could not be'} loaded.`)
  }
  if (deferredPages > 0) {
    unmeasuredParts.push(`${deferredPages} extra discovered store ${deferredPages === 1 ? 'page was' : 'pages were'} skipped by the crawl limit.`)
  }
  if (products.length === 0) {
    unmeasuredParts.push('No official product pages were inspected.')
  }
  const unmeasuredNote = unmeasuredParts.length > 0
    ? unmeasuredParts.join(' ')
    : 'All prepared questions were evaluated, though full-store inventory beyond the inspected sample remains unmeasured.'

  // Page 2: Why You're Losing (one row per intent)
  const productPageSignals = (intentType) => {
    const inspectable = products.filter((p) => p.fetch_status !== 'fetch_failed')
    if (inspectable.length === 0) return { label: 'Not measured', tone: 'slate' }
    const statuses = []
    for (const p of inspectable) {
      for (const c of p.criteria_results ?? []) {
        if (c?.status) statuses.push(String(c.status).toLowerCase())
      }
      if ((p.structured_gaps ?? []).length > 0) {
        const labels = p.schema_audit_labels ?? {}
        for (const g of p.structured_gaps) {
          const text = String(labels[g] ?? '').toLowerCase()
          if (text.includes('present in text') || text.includes('present on page')) {
            statuses.push('unclear')
          } else {
            statuses.push('not_found')
          }
        }
      }
    }
    const intentMatchesGap = inspectable.some((p) =>
      (p.structured_gaps ?? []).some((gap) => gapMatchesRow(gap, { intent_type: intentType, query_text: intentType })),
    )
    if (statuses.includes('not_found') && (intentMatchesGap || statuses.every((s) => s === 'not_found'))) {
      return { label: 'Missing', tone: 'rose' }
    }
    if (statuses.includes('unclear') || statuses.includes('hidden') || statuses.includes('schema_only') || intentMatchesGap) {
      return { label: 'Unclear', tone: 'amber' }
    }
    if (inspectable.some((p) => (p.structured_gaps ?? []).length > 0)) {
      return { label: 'Unclear', tone: 'amber' }
    }
    return { label: 'Clear', tone: 'emerald' }
  }

  const whyLosing = mentionsByIntent.map((intentRow) => {
    const intentQueryIds = new Set(rows.filter((r) => r.intent_type === intentRow.type).map((r) => r.id))
    const intentRecords = activePool.filter((rec) => intentQueryIds.has(rec.query_id) && !rec.brand_mentioned)
    const intentComps = [...new Set(intentRecords.flatMap((rec) => rec.competitors_mentioned ?? []))]
    const quotedReasons = [...new Set(
      intentRecords
        .flatMap((rec) => [
          ...(Array.isArray(rec.quoted_sentences) ? rec.quoted_sentences : []),
          rec.omission_reason || '',
        ])
        .map((s) => sanitizePlainEnglish(s))
        .filter(Boolean),
    )]
    const pageStatus = productPageSignals(intentRow.type)
    return {
      type: intentRow.type,
      label: intentRow.label,
      yourResult: intentRow.countPct,
      resultTone: intentRow.tone,
      whoWins: intentComps.length > 0 ? intentComps.slice(0, 4).join(', ') : (intentRow.mentioned === intentRow.total && intentRow.total > 0 ? `${brand} leading` : 'No brand named'),
      whyAiStated: quotedReasons.length > 0 ? quotedReasons.slice(0, 2).join(' ') : (intentRow.mentioned === intentRow.total && intentRow.total > 0 ? `${brand} answered this topic directly.` : 'No specific reason quoted.'),
      yourPageStatus: pageStatus.label,
      pageStatusTone: pageStatus.tone,
    }
  })

  // Page 3: What to Fix (severity-driven, 0 to 5 genuine cards grounded strictly in observed gaps)
  const officialProducts = products.filter((p) => p.source_type === 'official' && p.fetch_status !== 'fetch_failed')
  const collectionPages = products.filter(
    (p) => p.structured_data?.page_role === 'official_collection' || p.evidence_method === 'official_collection',
  )
  const omittedRows = rows.filter((r) => r.result && !r.result.brand_mentioned)
  const usedLostQuestions = new Set()
  const usedQuoteSignatures = new Set()
  const usedPageQuotes = new Set()
  const usedProductIds = new Set()
  const whatToFixRaw = []

  const ANGLE_LABELS = {
    access: 'Site Access',
    price: 'Price Alignment',
    catalog: 'Catalog & Discovery',
    positioning: 'Positioning & Use Case',
    content: 'Page Content Gap',
    markup: 'Structured Markup',
    visibility: 'Competitor Advantage',
    other: 'Audit Finding',
  }

  const cardAngleFor = (rec) => {
    const ck = String(rec.rootCause ?? '').toLowerCase()
    if (rec.id === 'catalog-discoverability' && officialProducts.length === 0) return 'access'
    if (rec.isPriceFix || ck === 'off-site gap') return 'price'
    if (rec.id === 'catalog-discoverability' || ck === 'catalog gap' || rec.isPriceTierMismatch) return 'catalog'
    if (rec.id === 'intent-visibility-strategy' || ck === 'unclear fit') return 'positioning'
    if (ck === 'content gap') return 'content'
    if (ck === 'markup gap' || rec.isStoreWide) return 'markup'
    return ck || 'other'
  }

  const severityFor = (rec, angle) => {
    const ck = String(rec.rootCause ?? '').toLowerCase()
    if (
      angle === 'access' ||
      angle === 'price' ||
      ck === 'content gap' ||
      (angle === 'catalog' && (rec.isPriceTierMismatch || officialProducts.length === 0 || (vis.mentionRate !== null && vis.mentionRate < 0.4))) ||
      (angle === 'positioning' && vis.mentionRate !== null && vis.mentionRate < 0.45)
    ) {
      return { severity: 'High', tone: 'rose', rank: 0 }
    }
    if (
      ck === 'markup gap' ||
      ck === 'unclear fit' ||
      angle === 'positioning' ||
      angle === 'catalog'
    ) {
      return { severity: 'Medium', tone: 'amber', rank: 1 }
    }
    return { severity: 'Low', tone: 'slate', rank: 2 }
  }

  // Filter out empty/unwarranted schema/copy cards when zero official pages were inspectable
  const validCandidates = recs.filter((rec) => {
    const angle = cardAngleFor(rec)
    if (officialProducts.length === 0 && ['markup', 'content', 'positioning'].includes(angle)) {
      return false
    }
    const ck = String(rec.rootCause ?? '').toLowerCase()
    const hasMissing = (rec.missingChips?.length ?? 0) > 0 || (rec.product?.structured_gaps?.length ?? 0) > 0
    if ((ck === 'markup gap' || ck === 'content gap') && !hasMissing && !rec.isStoreWide) {
      return false
    }
    return true
  })

  // Order strictly by Severity -> distinct angle -> original priority (never fixed at 3, max 5)
  const sortedBySeverity = [...validCandidates].sort((a, b) => {
    const sa = severityFor(a, cardAngleFor(a)).rank
    const sb = severityFor(b, cardAngleFor(b)).rank
    return sa - sb || a.priority - b.priority
  })
  const orderedCandidates = []
  const seenIds = new Set()
  const seenAngles = new Set()
  for (const rec of sortedBySeverity) {
    const ang = cardAngleFor(rec)
    if (!seenAngles.has(ang)) {
      seenAngles.add(ang)
      seenIds.add(rec.id)
      orderedCandidates.push(rec)
    }
  }
  for (const rec of sortedBySeverity) {
    if (!seenIds.has(rec.id)) {
      orderedCandidates.push(rec)
    }
  }

  const pickBestSnippet = (prod, keywords) => {
    const text = sanitizePlainEnglish(prod?.visible_text || '')
    if (!text) return null
    const sentences = text.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
    const relevant = sentences.find((s) =>
      keywords.some((kw) => kw && kw.length > 2 && s.toLowerCase().includes(kw.toLowerCase())),
    )
    const chosen = relevant || text
    const trimmed = chosen.slice(0, 160)
    return `“${trimmed}${chosen.length > 160 ? '…' : ''}”`
  }

  const maxFixCards = 5
  for (const rec of orderedCandidates) {
    if (whatToFixRaw.length >= maxFixCards) break
    const causeKey = String(rec.rootCause ?? '').toLowerCase()
    const angle = cardAngleFor(rec)
    const sev = severityFor(rec, angle)
    const isDiscoveryCard = rec.id === 'catalog-discoverability'
    const isStrategyCard = rec.id === 'intent-visibility-strategy'

    // Target question/intent: only set lostQuestion when real missed queries exist!
    const hasOmissions = vis.mode !== 'unmeasured' && omittedRows.length > 0
    const candidateQueries = isDiscoveryCard
      ? (Array.isArray(rec.evidenceQueries) ? rec.evidenceQueries : [])
      : [
          ...(Array.isArray(rec.affectedQueries) ? rec.affectedQueries.map((aq) => aq.query_text) : []),
          ...(Array.isArray(rec.evidenceQueries) ? rec.evidenceQueries : []),
          ...omittedRows
            .filter((r) => angle !== 'price' || /under|₹|rs|budget|price/i.test(r.query_text))
            .map((r) => r.query_text),
          ...omittedRows.map((r) => r.query_text),
        ].filter(Boolean)

    const chosenQuery = hasOmissions
      ? (candidateQueries.find((q) => !usedLostQuestions.has(String(q).trim().toLowerCase())) || candidateQueries[0] || null)
      : null
    if (chosenQuery && !isDiscoveryCard) {
      usedLostQuestions.add(String(chosenQuery).trim().toLowerCase())
    }
    const lostQuestion = chosenQuery ? decodeMojibake(chosenQuery) : null
    const targetScope = lostQuestion
      ? `“${lostQuestion}”`
      : officialProducts.length === 0
        ? 'Storefront crawl & page access'
        : `Inspected ${officialProducts.length} store ${officialProducts.length === 1 ? 'page' : 'pages'}`

    const matchingRec = chosenQuery
      ? (activePool.find((r) => {
          const qRow = rows.find((item) => item.id === r.query_id)
          return qRow && qRow.query_text === chosenQuery && !r.brand_mentioned
        }) ||
        activePool.find((r) => {
          const qMatch = rec.affectedQueries?.some((aq) => aq.id === r.query_id)
          return (qMatch || !rec.affectedQueries?.length) && !r.brand_mentioned
        }))
      : null

    const winnerBrand = matchingRec?.competitors_mentioned?.[0] || competitorsNamed[0]?.name || 'Competing brands'
    const rawWinnerQuote = matchingRec?.quoted_sentences?.[0] || matchingRec?.omission_reason || rec.competitorGapSummary || ''
    const cleanWinnerText = sanitizePlainEnglish(rawWinnerQuote)
    const winnerReason = vis.mode === 'unmeasured'
      ? 'AI visibility was not measured in this run; recommendation is grounded in inspected store evidence.'
      : !hasOmissions
        ? `${brand} appeared across evaluated answers; recommendation addresses a store page gap.`
        : cleanWinnerText
          ? `${winnerBrand}: “${cleanWinnerText}”`
          : `${winnerBrand} matched this shopper question clearly.`

    const missingLabels = (rec.missingChips ?? [])
      .map((c) => String(c).replace(/^missing\s+|\s+missing$/gi, '').trim().toLowerCase())
      .filter(Boolean)
    const cleanMissingList = summarizeList(missingLabels, 4) || 'key product details'

    const poolForCard = [
      ...(rec.product ? [rec.product] : []),
      ...(Array.isArray(rec.affectedProducts) ? rec.affectedProducts : []),
      ...(angle === 'catalog' || isStrategyCard ? collectionPages : []),
      ...officialProducts,
    ].filter(Boolean)
    const linkedProd =
      poolForCard.find((p) => !usedProductIds.has(p.id) && p.visible_text) ||
      poolForCard.find((p) => !usedProductIds.has(p.id)) ||
      poolForCard[0] ||
      null

    const cardKeywords = [
      ...missingLabels.slice(0, 4),
      ...String(chosenQuery || '').split(/\s+/).filter((w) => w.length > 3),
    ]
    let yourPageQuote
    if (officialProducts.length === 0) {
      const firstWarn = describeWarnings(investigation.warnings ?? [])[0]?.message || 'crawling was blocked or timed out'
      yourPageQuote = `0 official product pages could be inspected (${firstWarn}).`
    } else if (rec.isPriceFix) {
      yourPageQuote = sanitizePlainEnglish(rec.whatWeFound)
    } else if (angle === 'catalog') {
      const prices = officialProducts.map((p) => Number(p.price)).filter((n) => Number.isFinite(n) && n > 0)
      const rangeStr = prices.length > 0
        ? `${formatINR(Math.min(...prices))}–${formatINR(Math.max(...prices))}`
        : 'unconfirmed price range'
      const colSummary = collectionPages.length > 0
        ? `${collectionPages.length} collection page inspected (${collectionPages[0].product_name})`
        : 'no dedicated collection evidence captured'
      yourPageQuote = `Inspected ${officialProducts.length} store product page${officialProducts.length === 1 ? '' : 's'} (${rangeStr}; ${colSummary}).`
    } else if (linkedProd) {
      const candidateSnippet = pickBestSnippet(linkedProd, cardKeywords)
      if (candidateSnippet && !usedPageQuotes.has(candidateSnippet.toLowerCase())) {
        yourPageQuote = candidateSnippet
      } else {
        const priceNote = linkedProd.price != null ? ` (${formatINR(linkedProd.price)})` : ''
        yourPageQuote = chosenQuery
          ? `${linkedProd.product_name}${priceNote}: omits explicit ${cleanMissingList} for “${decodeMojibake(chosenQuery)}”.`
          : `${linkedProd.product_name}${priceNote}: omits ${cleanMissingList} in structured tags or page copy.`
      }
    } else {
      yourPageQuote = 'No matching store copy could be extracted for this finding.'
    }
    if (linkedProd?.id) usedProductIds.add(linkedProd.id)
    usedPageQuotes.add(yourPageQuote.toLowerCase())

    const quoteSignature = `${angle}::${(chosenQuery || targetScope).trim().toLowerCase()}::${yourPageQuote.trim().toLowerCase()}`
    if (usedQuoteSignatures.has(quoteSignature)) {
      const existing = whatToFixRaw[whatToFixRaw.length - 1]
      if (existing && rec.affectedProducts?.length) {
        const mergedNames = [...new Set([...existing.affectedProducts, ...rec.affectedProducts.map((p) => decodeMojibake(p.product_name))])]
        existing.affectedProducts = mergedNames
        existing.affectedCount = mergedNames.length
      }
      continue
    }
    usedQuoteSignatures.add(quoteSignature)

    const affectedList = [...new Set(
      rec.affectedProducts?.length
        ? rec.affectedProducts.map((p) => decodeMojibake(p.product_name))
        : rec.product
          ? [decodeMojibake(rec.product.product_name)]
          : [],
    )]
    const confNum = rec.confidence != null ? Math.round(rec.confidence * 100) : 70
    const replayEntry = replayHistory[rec.id] || null
    const replayCount = replayEntry?.count ?? 0

    const productScope = affectedList.length > 0
      ? summarizeList(affectedList, 4)
      : officialProducts.length > 0
        ? `inspected ${brand} pages`
        : 'store crawl'

    let likelyCause = sanitizePlainEnglish(rec.whatWeFound)
    if (!likelyCause) {
      likelyCause = CAUSE_PLAIN_MAP[causeKey]?.cause || 'Page facts need clearer coverage for shopper questions.'
    }
    if (evaluatedCount > 0 && likelyCause) {
      likelyCause = likelyCause.replace(
        new RegExp(`\\bof\\s+${rows.length}\\b(?=\\s+(?:Gemini|AI)\\b)`, 'gi'),
        `of ${evaluatedCount}`,
      )
    }
    if (officialProducts.length > 0 && !rec.isPriceFix && !isDiscoveryCard && !isStrategyCard && hasOmissions && cleanWinnerText && chosenQuery) {
      likelyCause = `${likelyCause.replace(/\.$/, '')}. For “${decodeMojibake(chosenQuery)}”, ${winnerBrand} stood out for ${cleanWinnerText.charAt(0).toLowerCase()}${cleanWinnerText.slice(1).replace(/\.$/, '')}.`
    }

    let suggestedChange = sanitizePlainEnglish(rec.whatToDo)
    if (officialProducts.length === 0 && angle !== 'access') {
      suggestedChange = `Verify once pages load cleanly: check if your site covers what ${winnerBrand} cited (${cleanWinnerText || 'key shopper criteria'}).`
    } else if (rec.isPriceFix && rec.product) {
      suggestedChange = chosenQuery
        ? `Align pricing for ${decodeMojibake(rec.product.product_name)} between your official store and external listings for “${decodeMojibake(chosenQuery)}”.`
        : `Align official store and marketplace prices for ${decodeMojibake(rec.product.product_name)}.`
    } else if (isStrategyCard && mentionsByIntent.length > 0) {
      const weakest = [...mentionsByIntent]
        .filter((m) => m.total > 0 && m.mentioned < m.total)
        .sort((a, b) => a.pct - b.pct)
        .slice(0, 2)
        .map((m) => `${m.label} (${m.countPct})`)
      const colHint = collectionPages[0] ? ` on collection page ${collectionPages[0].product_name}` : ''
      suggestedChange = weakest.length > 0
        ? `Address weak ${joinList(weakest)} questions${colHint} by stating concrete ${investigation.category ? `${String(investigation.category).toLowerCase()} ` : ''}use-case fit and differentiators comparing cleanly against ${winnerBrand}.`
        : suggestedChange
    } else if (causeKey === 'markup gap' && affectedList.length > 0) {
      suggestedChange = chosenQuery
        ? `Add confirmed ${cleanMissingList} from ${productScope} into structured product tags so AI assistants verify these facts for queries like “${decodeMojibake(chosenQuery)}”.`
        : `Add confirmed ${cleanMissingList} from ${productScope} into structured product tags.`
    } else if ((causeKey === 'content gap' || causeKey === 'unclear fit') && affectedList.length > 0) {
      const driverCue = cleanWinnerText ? ` (${cleanWinnerText.replace(/\.$/, '')})` : ''
      suggestedChange = chosenQuery
        ? `Publish verified ${cleanMissingList} above the fold and in structured tags on ${productScope} to answer criteria${driverCue} for “${decodeMojibake(chosenQuery)}”.`
        : `Publish verified ${cleanMissingList} above the fold and in structured tags on ${productScope}.`
    }
    if (vis.mode === 'unmeasured' && !rec.isPriceFix && angle !== 'access') {
      suggestedChange = `Based on inspected store pages (AI visibility not measured): ${suggestedChange}`
    }

    whatToFixRaw.push({
      id: rec.id,
      priority: whatToFixRaw.length + 1,
      severity: sev.severity,
      rootCause: rec.rootCause || 'unexplained',
      angle,
      angleLabel: ANGLE_LABELS[angle] || 'Audit Finding',
      headline: sanitizePlainEnglish(rec.shortHeadline || rec.title),
      lostQuestion,
      targetScope,
      winnerReason,
      yourPageQuote,
      likelyCause,
      suggestedChange,
      affectedProducts: affectedList,
      affectedCount: affectedList.length,
      confidenceText: `${confNum}%`,
      effort: rec.effort ? `${rec.effort.charAt(0).toUpperCase()}${rec.effort.slice(1)}` : 'Medium',
      tradeOff: sanitizePlainEnglish(rec.tradeOff) || 'Updating page copy and structured tags requires keeping product facts in sync.',
      howToRetest: sanitizePlainEnglish(rec.followUpMeasure || rec.validationStep),
      replayData: replayEntry?.data ?? null,
      replayCount,
      replayError: replayEntry?.error ?? null,
      replayLoading: Boolean(replayEntry?.loading),
      jsonldSnippet: officialProducts.length > 0 ? (rec.jsonldPatch ?? null) : null,
      product: rec.product ?? null,
      tone: sev.tone,
    })
  }
  const whatToFix = whatToFixRaw

  // Page 1 shows top 3 prioritized action summaries while Page 3 holds all severity-driven fix cards
  const top3Actions = whatToFix.slice(0, 3).map((fix) => ({
    id: fix.id,
    priority: fix.priority,
    headline: fix.headline,
    likelyCause: fix.likelyCause,
    effort: fix.effort,
    confidenceText: fix.confidenceText,
    tone: fix.tone,
  }))

  // Page 4: Site and Catalog Check
  const catalogBand = intents.find((i) => i.price_band)?.price_band ?? null
  const catalogMinPrice = catalogBand?.min != null ? Number(catalogBand.min) : null
  const catalogMaxPrice = catalogBand?.max != null ? Number(catalogBand.max) : null
  const inferPriceBandLabel = (price) => {
    if (price == null) return 'Price not confirmed'
    const num = Number(price)
    if (catalogMinPrice != null && catalogMaxPrice != null && catalogMaxPrice > catalogMinPrice) {
      const span = catalogMaxPrice - catalogMinPrice
      if (num <= catalogMinPrice + span * 0.33) return 'Budget tier'
      if (num <= catalogMinPrice + span * 0.67) return 'Mid-range tier'
      return 'Premium tier'
    }
    if (num < 2000) return 'Under ₹2,000'
    if (num < 5000) return '₹2,000 – ₹4,999'
    return '₹5,000+'
  }

  const factBreakdownForProduct = (prod) => {
    if (prod.fetch_status === 'fetch_failed') {
      return [{ label: 'Page fetch', stateLabel: 'Not found', tone: 'rose', detail: 'Page could not be loaded.' }]
    }
    const criteriaRows = Array.isArray(prod.criteria_results) && prod.criteria_results.length > 0
      ? prod.criteria_results
      : null
    if (criteriaRows) {
      return criteriaRows.map((c) => {
        const rawStatus = String(c.status || '').toLowerCase()
        const stateMap = {
          clear: { stateLabel: 'Visible', tone: 'emerald' },
          unclear: { stateLabel: 'Hidden', tone: 'amber', note: 'Unclear wording on visible page' },
          hidden: { stateLabel: 'Hidden', tone: 'amber' },
          schema_only: { stateLabel: 'Only in structured data', tone: 'amber' },
          not_found: { stateLabel: 'Not found', tone: 'rose' },
          fetch_failed: { stateLabel: 'Not found', tone: 'rose' },
        }
        const mapped = stateMap[rawStatus] || { stateLabel: 'Not found', tone: 'rose' }
        const val = c.visible_value || c.schema_value || c.hidden_value || mapped.note || ''
        return {
          label: cleanCriterionLabel(c.criterion),
          stateLabel: mapped.stateLabel,
          tone: mapped.tone,
          detail: sanitizePlainEnglish(val),
        }
      })
    }
    const { attributeStatuses } = summarizeProduct(prod, investigation.expected_attributes ?? [])
    return attributeStatuses.map((item) => {
      if (item.status === 'verified') return { label: cleanCriterionLabel(item.label), stateLabel: 'Visible', tone: 'emerald', detail: 'Shown in visible text and structured data' }
      if (item.status === 'in_text_not_schema') return { label: cleanCriterionLabel(item.label), stateLabel: 'Visible', tone: 'emerald', detail: 'Visible on page; missing from structured data' }
      return { label: cleanCriterionLabel(item.label), stateLabel: 'Not found', tone: 'rose', detail: 'Not found on page or in structured data' }
    })
  }

  const collectionPagesCount = products.filter((p) => p.structured_data?.page_role === 'official_collection' || p.evidence_method === 'official_collection').length
  const totalPagesFound = Math.max(
    products.length,
    Number(diag.sitemap?.candidate_urls || diag.sitemap?.urls_found || diag.rendered_crawl?.links_found || diag.static_crawl?.candidate_urls || products.length),
  )

  const catalogProducts = products.map((p) => {
    const rawFacts = factBreakdownForProduct(p)
    // Deduplicate facts by clean label, keeping best verified signal first
    const statusPriority = { Visible: 0, 'Only in structured data': 1, Hidden: 2, 'Not found': 3 }
    const dedupedByLabel = new Map()
    for (const fact of rawFacts) {
      const key = String(fact.label || '').trim().toLowerCase()
      if (!key) continue
      const prev = dedupedByLabel.get(key)
      if (!prev || (statusPriority[fact.stateLabel] ?? 9) < (statusPriority[prev.stateLabel] ?? 9)) {
        dedupedByLabel.set(key, fact)
      }
    }
    const facts = [...dedupedByLabel.values()]
    const roleRaw = p.structured_data?.page_role || p.evidence_method || ''
    const pageRoleLabel = roleRaw === 'official_collection'
      ? 'Collection page'
      : roleRaw === 'winner_page'
        ? 'Competitor winner page'
        : 'Product page'
    const hasRed = p.fetch_status === 'fetch_failed' || facts.some((f) => f.tone === 'rose')
    const hasAmber = facts.some((f) => f.tone === 'amber')
    const visibleCount = facts.filter((f) => f.stateLabel === 'Visible').length
    const hiddenCount = facts.filter((f) => f.stateLabel === 'Hidden').length
    const schemaOnlyCount = facts.filter((f) => f.stateLabel === 'Only in structured data').length
    const notFoundCount = facts.filter((f) => f.stateLabel === 'Not found').length
    // Trim Page 4 attribute wall: expose strictly Visible / Schema-only / Hidden facts (capped concisely at 8)
    const highlightedFacts = facts
      .filter((f) => f.stateLabel !== 'Not found')
      .slice(0, 8)
    const notFoundSummary = notFoundCount > 0
      ? `${notFoundCount} ${notFoundCount === 1 ? 'detail' : 'details'} not found`
      : null
    return {
      id: p.id,
      title: decodeMojibake(p.product_name),
      sourceUrl: safeHttpUrl(p.source_url),
      priceText: p.price != null ? formatINR(p.price) : 'Price not listed',
      priceBandText: inferPriceBandLabel(p.price),
      pageRoleLabel,
      overallTone: hasRed ? 'rose' : hasAmber ? 'amber' : 'emerald',
      facts,
      highlightedFacts,
      notFoundSummary,
      visibleCount,
      hiddenCount,
      schemaOnlyCount,
      notFoundCount,
      freshnessDate: p.freshness_date,
    }
  })

  // Catalog gaps: queries that no audited product can answer
  const catalogGaps = intents
    .filter((q) => {
      const noEligible = Array.isArray(q.eligible_products) && q.eligible_products.length === 0 && officialProducts.length > 0
      return noEligible
    })
    .map((q) => ({
      queryText: q.query_text,
      intentLabel: readableIntent(q.intent_type),
      reason: q.constraints?.max_price
        ? `No inspected product meets the budget ceiling of ${formatINR(q.constraints.max_price)}.`
        : 'No inspected product matched this question’s constraints.',
    }))
  for (const act of actions) {
    if (act.root_cause === 'catalog gap' && !catalogGaps.some((g) => g.reason === sanitizePlainEnglish(act.description))) {
      catalogGaps.push({
        queryText: 'Catalog assortment check',
        intentLabel: 'Catalog coverage',
        reason: sanitizePlainEnglish(act.description),
      })
    }
  }

  // Wins to protect (strictly deduplicated, only shown when present)
  const winsToProtect = []
  const seenWins = new Set()
  const pushWin = (label, detail) => {
    const cleanLabel = decodeMojibake(label)
    const key = cleanLabel.trim().toLowerCase()
    if (!key || seenWins.has(key)) return
    seenWins.add(key)
    winsToProtect.push({ label: cleanLabel, detail: decodeMojibake(detail) })
  }
  for (const row of mentionsByIntent) {
    if (row.total > 0 && row.pct >= 50) {
      pushWin(`${row.label} visibility`, `Appeared in ${row.countPct} answers`)
    }
  }
  // Aggregate repeat observation runs per unique query before emitting query-level wins
  const queryWinMap = new Map()
  for (const r of activePool.filter((item) => item.brand_mentioned)) {
    const qText = intents.find((q) => q.id === r.query_id)?.query_text
    const key = String(qText || r.query_id || '').trim().toLowerCase()
    if (!key) continue
    const prev = queryWinMap.get(key) ?? { queryText: qText, bestRank: null, runs: 0 }
    prev.runs += 1
    if (r.serp_rank != null && (prev.bestRank === null || r.serp_rank < prev.bestRank)) {
      prev.bestRank = r.serp_rank
    }
    queryWinMap.set(key, prev)
  }
  for (const entry of [...queryWinMap.values()].slice(0, 3)) {
    const label = entry.queryText ? `“${entry.queryText}”` : `${brand} recommendation`
    const rankStr = entry.bestRank ? `Ranked #${entry.bestRank} in AI answer` : 'Mentioned directly in AI answer'
    const runsNote = entry.runs > 1 ? ` (${entry.runs} runs)` : ''
    pushWin(label, `${rankStr}${runsNote}`)
  }
  for (const p of catalogProducts) {
    const visibleFacts = p.facts.filter((f) => f.stateLabel === 'Visible')
    if (visibleFacts.length > 0 && p.facts.every((f) => f.tone === 'emerald')) {
      pushWin(p.title, `All ${visibleFacts.length} checked facts clearly visible`)
    }
  }

  // Appendix
  const allQuestions = rows.map((row) => {
    const r = row.result
    const isEvaluated = Boolean(r && r.evaluator !== 'simulated' && !String(r.evaluator || '').includes('unavailable'))
    const statusLabel = !isEvaluated ? 'Not measured' : r.brand_mentioned ? 'Appeared' : 'Missed'
    const tone = !isEvaluated ? 'slate' : r.brand_mentioned ? 'emerald' : 'rose'
    const reasonText = r?.quoted_sentences?.[0] || r?.omission_reason || r?.llm_output_snippet || ''
    return {
      id: row.id,
      queryText: row.query_text,
      intentLabel: readableIntent(row.intent_type),
      statusLabel,
      tone,
      rankText: isEvaluated && r.brand_mentioned && r.serp_rank ? `#${r.serp_rank}` : '—',
      competitors: (r?.competitors_mentioned ?? []).join(', ') || '—',
      reason: sanitizePlainEnglish(reasonText) || 'No explanation recorded',
      runCount: (row.groundedResult?.run_count ?? 0) + (row.modelResult?.run_count ?? 0) || (r?.run_count ?? (isEvaluated ? 1 : 0)),
      modeLabel: isGroundedResult(r) ? 'Live search' : isModelOnlyResult(r) ? 'AI recommendations' : 'Not measured',
    }
  })

  const totalReplaysRun = whatToFix.reduce((sum, fix) => sum + (fix.replayCount || 0), 0)
  const modelDisplayName = cleanModelDisplayName(activePool[0]?.evaluator || records[0]?.evaluator)
  const runCountSummary = activePool.length > 0
    ? `${activePool.length} AI recommendation runs${totalReplaysRun > 0 ? ` · ${totalReplaysRun} fix replay simulations` : ''}`
    : '0 evaluated runs'

  const failuresAndSkips = [
    ...failedProducts.map((p) => `Page could not be loaded: ${p.source_url}`),
    ...describeWarnings(investigation.warnings ?? []).map((w) => `${w.message}${w.count > 1 ? ` (${w.count}x)` : ''}`),
    ...(deferredPages > 0 ? [`${deferredPages} discovered store pages were skipped because of the crawl page limit.`] : []),
    ...(unevaluatedQueries > 0 ? [`${unevaluatedQueries} shopper questions were not evaluated.`] : []),
  ]

  const limitations = [
    'Shopper questions are AI-generated from your category and catalog context rather than pulled from live search query logs.',
    'AI assistant answers can vary across repeated runs, time, and wording—especially in model-only evaluations without live search.',
    'Identified causes and suggested changes are likely explanations inferred from inspected pages and AI citations, not guaranteed causal proof.',
  ]

  return {
    summary: {
      brandName: brand,
      category: titleCase(investigation.category || 'Category'),
      auditDate: investigation.created_at,
      targetUrl: safeHttpUrl(investigation.target_url),
      testMode,
      verdictText: evaluatedCount > 0 ? `Appeared in ${formatCountPct(mentionedCount, evaluatedCount)} answers` : 'Not measured yet (0 of 0 answers)',
      verdictRate,
      verdictTone,
      mentionedCount,
      evaluatedCount,
      mentionsByIntent,
      competitorsNamed,
      top3Actions,
      unmeasuredNote,
    },
    whyLosing,
    whatToFix,
    siteAndCatalog: {
      pagesChecked: products.length,
      pagesFound: totalPagesFound,
      collectionPagesChecked: collectionPagesCount,
      coverageText: `Checked ${products.length} of ${totalPagesFound} discovered store ${totalPagesFound === 1 ? 'page' : 'pages'}, including ${collectionPagesCount} collection ${collectionPagesCount === 1 ? 'page' : 'pages'}.`,
      products: catalogProducts,
      catalogGaps,
      winsToProtect: winsToProtect.slice(0, 6),
    },
    appendix: {
      allQuestions,
      runMetadata: {
        modelName: modelDisplayName,
        runCountSummary,
        totalReplaysRun,
        auditDate: investigation.created_at,
      },
      failuresAndSkips,
      limitations,
    },
    vis,
    rows,
  }
}
