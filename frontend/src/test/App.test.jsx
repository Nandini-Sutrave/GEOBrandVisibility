import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { normalizeHttpsUrl } from '../components/NewAuditView.jsx'
import PrintReportView from '../components/PrintReportView.jsx'
import { buildBulkDashboardFixture } from './bulkFixtures.js'
import { formatINR, joinList, safeHttpUrl } from '../format.js'
import { buildReportMarkdown } from '../lib/exportReport.js'
import {
  buildRecommendations,
  buildQueryRows,
  buildStructuredReport,
  checkComparability,
  classifyProductAttribute,
  classifyVisibility,
  decodeMojibake,
  describeWarnings,
  formatCountPct,
  groupKeyFindings,
  performanceSummary,
  sanitizePlainEnglish,
  visibilityLevel,
} from '../lib/insights.js'

const SHOE_1 = 'aaaaaaaa-0000-0000-0000-000000000001'
const SHOE_2 = 'aaaaaaaa-0000-0000-0000-000000000002'

const payload = {
  investigation: {
    id: 'inv-1',
    brand_name: 'Campus',
    category: 'footwear',
    target_url: 'https://www.campusshoes.com/',
    status: 'partial',
    expected_attributes: ['material', 'cushioning_spec'],
    created_at: '2026-11-28T04:44:55Z',
    error_message: null,
    warnings: [
      'Product page skipped (HTTP 500): https://x/a',
      'Product page skipped (HTTP 500): https://x/b',
    ],
    discovery_diagnostics: {
      robots: { status: 'allowed' },
      static_crawl: { status: 'success', links_found: 8, product_pages_fetched: 2 },
      search_grounding: { status: 'unavailable', reason: 'Model preview only' },
    },
  },
  is_stale: false,
  agent_1_intents: [
    { id: 'q2', query_text: 'most comfortable running shoes', intent_type: 'comfort' },
    { id: 'q1', query_text: 'best running shoes under ₹2,000', intent_type: 'price' },
  ],
  agent_2_visibility: {
    summary: {
      total_queries: 0,
      live_queries: 2,
      grounded_queries: 0,
      model_only_queries: 2,
      mentioned: 0,
      mention_rate: null,
      simulated: false,
    },
    records: [
      {
        id: 'v1',
        query_id: 'q1',
        llm_output_snippet: 'Campus offers affordable everyday footwear.',
        brand_mentioned: true,
        serp_rank: 3,
        evaluator: 'model_only:gemini-2.5-flash-lite',
        competitors_mentioned: [],
        cited_urls: [],
      },
      {
        id: 'v2',
        query_id: 'q2',
        llm_output_snippet: 'Nike and Puma offer plush midsole cushioning.',
        brand_mentioned: false,
        serp_rank: null,
        evaluator: 'model_only:gemini-2.5-flash-lite',
        competitors_mentioned: ['Nike', 'Puma'],
        cited_urls: [],
      },
    ],
  },
  agent_3_evidence: [
    {
      id: SHOE_1,
      source_type: 'official',
      source_url: 'https://www.campusshoes.com/products/city-ride',
      product_name: 'City-Ride Sneakers',
      price: 1339,
      material: 'mesh',
      cushioning_spec: null,
      freshness_date: '2026-11-28',
      structured_gaps: ['material', 'cushioning_spec'],
      schema_audit_labels: {
        material: 'Material: Present in text, missing from JSON-LD schema',
        cushioning_spec: 'Missing cushioning',
      },
      evidence_method: 'jsonld',
    },
    {
      id: SHOE_2,
      source_type: 'official',
      source_url: 'https://www.campusshoes.com/products/nitro-run',
      product_name: 'Nitro Run Shoes',
      price: 1899,
      material: 'knit',
      cushioning_spec: 'EVA foam',
      freshness_date: '2026-11-28',
      structured_gaps: ['material', 'cushioning_spec'],
      schema_audit_labels: {
        material: 'Material: Present in text, missing from JSON-LD schema',
        cushioning_spec: 'Cushioning details missing',
      },
      evidence_method: 'jsonld',
    },
  ],
  agent_4_actions: [
    {
      id: 'a2',
      action_type: 'schema_patch',
      description: "Add to the JSON-LD of 'City-Ride Sneakers': material, cushioning_spec.",
      priority: 2,
      linked_evidence_id: SHOE_1,
      jsonld_patch: '{"@context":"https://schema.org","@type":"Product","name":"City-Ride Sneakers"}',
    },
    {
      id: 'a3',
      action_type: 'schema_patch',
      description: "Add to the JSON-LD of 'Nitro Run Shoes': material.",
      priority: 3,
      linked_evidence_id: SHOE_2,
      jsonld_patch: '{"@context":"https://schema.org","@type":"Product","name":"Nitro Run Shoes"}',
    },
    {
      id: 'a1',
      action_type: 'price_harmonization',
      description:
        "Harmonise price for 'City-Ride Sneakers': official INR 1339.00 vs marketplace INR 1199.00 (https://m.example/p).",
      priority: 1,
      linked_evidence_id: SHOE_1,
    },
  ],
  coverage: {
    intent_queries: 2,
    visibility_results: 2,
    products_audited: 2,
    product_target: 8,
    collection_warnings: 2,
  },
}

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status })
const failure = (status, code, details = null) =>
  reply({ error: { code, message: 'RAW SERVER TEXT', details, request_id: 'req-1' } }, status)

beforeEach(() => {
  window.localStorage.clear()
  window.history.replaceState({}, '', '/')
  document.documentElement.classList.add('dark')
})

function setup(...responses) {
  const fetchMock = vi.fn()
  for (const item of responses) {
    if (item instanceof Error) fetchMock.mockRejectedValueOnce(item)
    else fetchMock.mockResolvedValueOnce(item)
  }
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(
    <StrictMode>
      <App />
    </StrictMode>,
  )
  return { user, fetchMock }
}

async function startAuditFlow(user, url = 'https://www.campusshoes.com/', category = 'Footwear') {
  await user.click(screen.getByRole('button', { name: /Start New Audit/i }))
  await user.type(screen.getByLabelText('Website URL'), url)
  const combo = screen.getByRole('combobox', { name: 'Website Category' })
  await user.click(combo)
  await user.click(screen.getByRole('option', { name: category }))
  await user.click(screen.getByRole('button', { name: 'Start Website Audit' }))
}

async function openCompleteReport(customPayload = payload) {
  const { user, fetchMock } = setup(
    reply({ id: customPayload.investigation.id }, 201),
    reply(customPayload),
  )
  await startAuditFlow(user)
  await screen.findByRole('heading', { name: 'Your GEO audit is ready' })
  await user.click(screen.getByRole('button', { name: 'View Audit Report' }))
  await screen.findByRole('tablist', { name: 'Report sections' })
  return { user, fetchMock }
}

describe('GEO INSIGHTS enterprise console', () => {
  it('defaults to dark mode and toggles cleanly between dark and light themes', async () => {
    const { user } = setup()
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    const toggle = screen.getAllByRole('button', { name: 'Switch to light mode' })[0]
    await user.click(toggle)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
    expect(window.localStorage.getItem('geo_theme')).toBe('light')
  })

  it('shows welcoming Dashboard empty state, auto-detects brand from URL, and validates inputs', async () => {
    const { user, fetchMock } = setup()
    expect(
      screen.getByRole('heading', {
        name: 'Understand how your brand performs in AI-powered search.',
      }),
    ).toBeTruthy()
    expect(screen.getByText('No audits yet')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Start Your First Audit' }))
    await user.type(screen.getByLabelText('Website URL'), 'http://insecure.example.com')
    await user.type(screen.getByRole('combobox', { name: 'Website Category' }), 'Footwear')
    await user.click(screen.getByRole('button', { name: 'Start Website Audit' }))

    expect(screen.getByText(/Enter a valid HTTPS URL/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()

    // Quick-fill preset auto-populates exact collection URL, specific category, and brand
    await user.click(screen.getByRole('button', { name: 'Campus · Running Shoes' }))
    expect(screen.getByLabelText('Website URL').value).toBe(
      'https://www.campusshoes.com/collections/mens-running-shoes',
    )
    expect(screen.getByRole('combobox', { name: 'Website Category' }).value).toBe('running shoes')
    expect(screen.getByText('Campus')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: "Neeman's · Sneakers" }))
    expect(screen.getByLabelText('Website URL').value).toBe(
      'https://neemans.com/collections/sneakers-for-men',
    )
    expect(screen.getByRole('combobox', { name: 'Website Category' }).value).toBe('sneakers')

    await user.click(screen.getByRole('button', { name: 'boAt · Wireless Earbuds' }))
    expect(screen.getByLabelText('Website URL').value).toBe(
      'https://www.boat-lifestyle.com/collections/true-wireless-earbuds',
    )
    expect(screen.getByRole('combobox', { name: 'Website Category' }).value).toBe('wireless earbuds')
    expect(screen.getByText('boAt')).toBeTruthy()
  })

  it('walks through New Audit -> Audit Progress -> 4-Page + Appendix Report with progressive disclosure and Replay', async () => {
    const { user, fetchMock } = await openCompleteReport()
    expect(fetchMock.mock.calls.map(([, o]) => o.method ?? 'GET')).toEqual(['POST', 'GET'])
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      brand_name: 'Campus',
      category: 'footwear',
      target_url: 'https://www.campusshoes.com/',
    })

    // 5-Tab Navigation bar renders clean tab buttons (no giant vertical wall dump)
    const nav = screen.getByRole('tablist', { name: 'Report sections' })
    expect(within(nav).getAllByRole('tab').map((t) => t.textContent.replace(/\d+$/, '').trim())).toEqual([
      'Summary',
      "Why You're Losing",
      'What to Fix',
      'Site & Catalog',
      'Questions & Appendix',
    ])

    // Page 1 (Tab 1): Summary
    const summarySec = screen.getByRole('region', { name: 'Executive Summary' })
    expect(within(summarySec).getByText('Appeared in 1 of 2 (50%) answers')).toBeTruthy()
    expect(within(summarySec).getByText('AI recommendations')).toBeTruthy()
    expect(within(summarySec).getByText('Nike')).toBeTruthy()
    expect(within(summarySec).getByText(/Scope & unmeasured note:/)).toBeTruthy()
    // Ensure Why You're Losing / Appendix aren't dumped onto the same view while Summary tab is active
    expect(screen.queryByRole('region', { name: "Why You're Losing" })).toBeNull()

    // Tab 2: Why You're Losing
    await user.click(within(nav).getByRole('tab', { name: /Why You're Losing/i }))
    const losingSec = screen.getByRole('region', { name: "Why You're Losing" })
    expect(within(losingSec).getByText('Nike, Puma')).toBeTruthy()
    expect(within(losingSec).getAllByText('Missing').length).toBeGreaterThanOrEqual(1)

    // Tab 3: What to Fix (max 3 cards, progressive disclosure on dashboard)
    await user.click(within(nav).getByRole('tab', { name: /What to Fix/i }))
    const fixSec = screen.getByRole('region', { name: 'What to Fix' })
    expect(within(fixSec).queryByText('Winner’s reason (AI answer)')).toBeNull()
    await user.click(within(fixSec).getAllByRole('button', { name: 'View comparison, trade-off & re-test' })[0])
    expect(within(fixSec).getByText('Winner’s reason (AI answer)')).toBeTruthy()
    expect(within(fixSec).getByText('Your page quote')).toBeTruthy()
    expect(within(fixSec).getByText('How to re-test')).toBeTruthy()

    // Tab 4: Site & Catalog (compact counts + click Inspect details)
    await user.click(within(nav).getByRole('tab', { name: /Site & Catalog/i }))
    const catalogSec = screen.getByRole('region', { name: 'Site & Catalog Check' })
    expect(within(catalogSec).getByText(/2 of 2 pages checked/)).toBeTruthy()
    expect(within(catalogSec).getByText('City-Ride Sneakers')).toBeTruthy()
    expect(within(catalogSec).getAllByText(/1 Visible/).length).toBeGreaterThanOrEqual(1)
    await user.click(within(catalogSec).getAllByRole('button', { name: 'Inspect details' })[0])
    expect(within(catalogSec).getAllByText('Visible').length).toBeGreaterThanOrEqual(1)
    expect(within(catalogSec).getAllByText('Not found').length).toBeGreaterThanOrEqual(1)

    // Tab 5: Questions & Appendix
    await user.click(within(nav).getByRole('tab', { name: /Questions & Appendix/i }))
    const appendixSec = screen.getByRole('region', { name: 'Questions & Appendix' })
    expect(within(appendixSec).getByText(/All Questions Tested \(2\)/)).toBeTruthy()
    expect(within(appendixSec).getByText(/Questions are AI-generated|Shopper questions are AI-generated/i)).toBeTruthy()

    // Ensure no raw technical identifiers appear in visible report copy
    const webReportText = document.querySelector('.print-hide').textContent
    expect(webReportText).not.toMatch(/structured_gaps|model_only|AIVisibilityRecord|\bSERP\b|\bJSON-LD\b/i)
  })

  it('builds structured 4-page report with conditional Catalog Gaps, Wins to Protect, and all 4 fact visibility states', () => {
    const richPayload = {
      ...payload,
      agent_1_intents: [
        ...payload.agent_1_intents,
        { id: 'q3', query_text: 'running shoes under ₹500', intent_type: 'price', eligible_products: [], constraints: { max_price: 500 } },
      ],
      agent_3_evidence: [
        {
          id: 'p-rich',
          source_type: 'official',
          source_url: 'https://www.campusshoes.com/products/pro',
          product_name: 'Pro Stride',
          price: 2499,
          freshness_date: '2026-12-08',
          structured_data: { page_role: 'official_collection' },
          criteria_results: [
            { criterion: 'material', status: 'clear', visible_value: 'Mesh' },
            { criterion: 'warranty', status: 'hidden', hidden_value: '1 year' },
            { criterion: 'cushioning', status: 'schema_only', schema_value: 'EVA' },
            { criterion: 'waterproof', status: 'not_found' },
          ],
        },
      ],
    }
    const report = buildStructuredReport(richPayload)
    expect(report.siteAndCatalog.collectionPagesChecked).toBe(1)
    expect(report.siteAndCatalog.products[0].pageRoleLabel).toBe('Collection page')
    expect(report.siteAndCatalog.products[0].facts.map((f) => [f.stateLabel, f.tone])).toEqual([
      ['Visible', 'emerald'],
      ['Hidden', 'amber'],
      ['Only in structured data', 'amber'],
      ['Not found', 'rose'],
    ])
    expect(report.siteAndCatalog.catalogGaps).toHaveLength(1)
    expect(report.siteAndCatalog.winsToProtect.length).toBeGreaterThanOrEqual(1)
    expect(report.appendix.allQuestions.map((q) => [q.statusLabel, q.tone])).toContainEqual(['Not measured', 'slate'])
  })

  it('displays live Search-grounded verdict and count-with-percentage rates when grounded results exist', async () => {
    const groundedPayload = {
      ...payload,
      agent_2_visibility: {
        summary: {
          total_queries: 2,
          live_queries: 2,
          grounded_queries: 2,
          model_only_queries: 0,
          mentioned: 1,
          mention_rate: 0.5,
          simulated: false,
        },
        records: [
          {
            ...payload.agent_2_visibility.records[0],
            evaluator: 'grounded:gemini-2.5-flash',
            cited_urls: ['https://www.campusshoes.com/products/city-ride'],
          },
          {
            ...payload.agent_2_visibility.records[1],
            evaluator: 'grounded:gemini-2.5-flash',
          },
        ],
      },
    }
    const { fetchMock } = await openCompleteReport(groundedPayload)
    expect(fetchMock.mock.calls[0][0]).toContain('async_mode=true')
    const summarySec = screen.getByRole('region', { name: 'Executive Summary' })
    expect(within(summarySec).getByText('live search')).toBeTruthy()
    expect(within(summarySec).getByText('Appeared in 1 of 2 (50%) answers')).toBeTruthy()
  })

  it('recovers investigation_id on pipeline error and populates Dashboard & Audit History', async () => {
    const { user } = setup(
      failure(504, 'pipeline_failed', { investigation_id: 'inv-1' }),
      reply(payload),
    )
    await startAuditFlow(user)
    expect(await screen.findByText(/Agent 1 · Shopper Questions/)).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'View saved results' }))
    await screen.findByRole('tablist', { name: 'Report sections' })

    // Navigate to Audit History and verify search/filters
    await user.click(screen.getByRole('button', { name: /Audit History/ }))
    expect(screen.getByRole('heading', { name: 'Audit History' })).toBeTruthy()
    expect(screen.getAllByText('Campus').length).toBeGreaterThanOrEqual(1)
    await user.type(screen.getByLabelText('Search by brand or domain'), 'nonexistent')
    expect(screen.getByText('No audits match your filters')).toBeTruthy()
  })

  it('retries only the GET when loading the report fails', async () => {
    const { user, fetchMock } = setup(
      reply({ id: 'inv-1' }, 201),
      failure(503, 'database_unavailable'),
      reply(payload),
    )
    await startAuditFlow(user)
    await user.click(await screen.findByRole('button', { name: 'Retry loading report' }))
    await screen.findByRole('tablist', { name: 'Report sections' })
    expect(fetchMock.mock.calls.filter(([, o]) => o.method === 'POST')).toHaveLength(1)
  })
})

describe('insights & export helpers', () => {
  const rows = [
    {
      intent_type: 'durability',
      result: { brand_mentioned: false, evaluator: 'grounded:gemini-2.5-flash-lite' },
    },
  ]
  const product = { id: 'p', product_name: 'Trail', material: 'mesh', structured_gaps: ['product_jsonld', 'material'] }
  const action = {
    id: 'a',
    action_type: 'schema_patch',
    priority: 1,
    linked_evidence_id: 'p',
    description: '',
    jsonld_patch: '{"@type":"Product"}',
  }

  it('computes AI recommendations metrics for evaluated runs while keeping simulated runs unmeasured', () => {
    const preview = classifyVisibility({
      summary: { grounded_queries: 0, model_only_queries: 15, mentioned: 6, simulated: false },
      records: [],
    })
    expect(preview.mode).toBe('ai_recommendations')
    expect(preview.showPercentage).toBe(true)
    expect(preview.badgeLabel).toBe('AI recommendations')
    expect(preview.percentageLabel).toBe('40% Mention Rate')

    const simulated = classifyVisibility({
      summary: { grounded_queries: 0, model_only_queries: 0, simulated: true },
      records: [{ evaluator: 'simulated', brand_mentioned: true }],
    })
    expect(simulated.mode).toBe('unmeasured')
    expect(simulated.showPercentage).toBe(false)

    const grounded = classifyVisibility({
      summary: { grounded_queries: 3, model_only_queries: 0, mentioned: 2, mention_rate: 0.667, simulated: false },
      records: [],
    })
    expect(grounded.mode).toBe('grounded')
    expect(grounded.showPercentage).toBe(true)
    expect(grounded.percentageLabel).toBe('67% Mention Rate')
  })

  it('normalizes target URLs and rejects storefront URLs the backend would reject', () => {
    expect(
      normalizeHttpsUrl('https://www.campusshoes.com/?utm_source=demo&gclid=abc&variant=blue#details'),
    ).toBe('https://www.campusshoes.com/?variant=blue')
    for (const url of [
      'http://www.campusshoes.com/',
      'https://user@www.campusshoes.com/',
      'https://www.campusshoes.com:8443/',
      'https://127.0.0.1/',
      'https://store.local/',
    ]) {
      expect(() => normalizeHttpsUrl(url)).toThrow()
    }
  })

  it('prints 4-page + Appendix report with expanded top-3 fix proof and plain English labels', () => {
    const report = buildStructuredReport(payload, { a1: { count: 2, data: { before_supported_queries: 1, after_supported_queries: 2, total_queries: 2 } } })
    const { container } = render(<PrintReportView report={report} />)
    const printText = container.querySelector('.print-only').textContent
    expect(printText).toContain('Page 1 · Summary')
    expect(printText).toContain('Appeared in 1 of 2 (50%) answers')
    expect(printText).toContain('Test mode: AI recommendations')
    expect(printText).toContain('Page 2 · Why You’re Losing')
    expect(printText).toContain('Page 3 · What to Fix')
    expect(printText).toContain('Winner’s reason')
    expect(printText).toContain('Your page quote')
    expect(printText).toContain('Replayed 2 times')
    expect(printText).toContain('Page 4 · Site and Catalog Check')
    expect(printText).toContain('Appendix')
    expect(printText).not.toMatch(/structured_gaps|model_only|AIVisibilityRecord|\bSERP\b|\bJSON-LD\b/i)
    expect(formatCountPct(0, 20)).toBe('0 of 20 (0%)')
    expect(sanitizePlainEnglish('Add JSON-LD schema and model_only SERP notes')).toBe('Add structured product data and AI recommendations AI answer list notes')
  })

  it('scales cleanly across 80+ offline fixture queries in report and PDF shapers', () => {
    const bulkPayload = buildBulkDashboardFixture({ totalQueries: 80 })
    const report = buildStructuredReport(bulkPayload)
    expect(report.summary.verdictText).toBe('Appeared in 32 of 80 (40%) answers')
    expect(report.whyLosing.length).toBe(5)
    expect(report.whatToFix.length).toBeLessThanOrEqual(5)
    expect(report.siteAndCatalog.collectionPagesChecked).toBe(1)
    expect(report.siteAndCatalog.catalogGaps.length).toBeGreaterThanOrEqual(1)
    expect(report.appendix.allQuestions).toHaveLength(80)

    const { container } = render(<PrintReportView report={report} />)
    const printText = container.querySelector('.print-only').textContent
    expect(printText).toContain('Appeared in 32 of 80 (40%) answers')
    expect(printText).toContain('Catalog Gaps')
  })

  it('handles empty visibility fallback fixture honestly without live API calls', () => {
    const emptyVisPayload = buildBulkDashboardFixture({ totalQueries: 60, emptyVisibility: true })
    const report = buildStructuredReport(emptyVisPayload)
    expect(report.summary.testMode).toBe('not measured')
    expect(report.summary.verdictText).toBe('Not measured yet (0 of 0 answers)')
    expect(report.summary.unmeasuredNote).toMatch(/not measured/i)
    expect(report.siteAndCatalog.products).toHaveLength(2)
    expect(report.appendix.allQuestions).toHaveLength(60)
    expect(report.appendix.allQuestions.every((q) => q.statusLabel === 'Not measured')).toBe(true)
  })

  it('caps custom category input at the backend limit and submits that value', async () => {
    const category = 'a'.repeat(60)
    const { user, fetchMock } = setup(
      reply({ id: 'inv-1', brand_name: 'Campus', category, target_url: 'https://www.campusshoes.com/' }, 201),
      reply(payload),
    )
    await user.click(screen.getByRole('button', { name: 'Start Your First Audit' }))
    await user.type(screen.getByLabelText('Website URL'), 'https://www.campusshoes.com/')
    const categoryInput = screen.getByRole('combobox', { name: 'Website Category' })
    await user.type(categoryInput, 'a'.repeat(70))
    expect(categoryInput.value).toHaveLength(60)
    await user.click(screen.getByRole('button', { name: 'Start Website Audit' }))
    await screen.findByRole('button', { name: 'View Audit Report' })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).category).toBe(category)
  })

  it('builds grouped findings, plain-language recommendations, and clean Markdown export', () => {
    const findings = groupKeyFindings(payload.agent_3_evidence, payload.agent_4_actions)
    expect(findings.some((f) => f.key === 'material' && f.affectedCount === 2)).toBe(true)
    expect(findings.find((f) => f.key === 'material').explanation).toMatch(/visible product content on 2 pages/i)

    const recs = buildRecommendations([action], [product], rows)
    expect(recs[0].title).toContain('Trail')
    expect(recs[0].whatWeFound).not.toMatch(/JSON-LD|cushioning_spec/)

    const md = buildReportMarkdown(payload)
    expect(md).toContain('# Campus · Footwear — AI-Readiness Report')
    expect(md).toContain('Measured across unbranded shopper questions answered by Gemini AI.')
    expect(md).toContain('```json')
  })

  it('classifies visible-versus-schema gaps and writes context-aware, honestly labeled actions', () => {
    const auditedProduct = {
      structured_gaps: ['material', 'warranty'],
      schema_audit_labels: {
        material: 'Material: Present in text, missing from JSON-LD schema',
        warranty: 'Missing warranty',
      },
    }
    expect(classifyProductAttribute(auditedProduct, 'material').status).toBe('in_text_not_schema')
    expect(classifyProductAttribute(auditedProduct, 'warranty').status).toBe('missing_both')
    expect(classifyProductAttribute(auditedProduct, 'price').status).toBe('verified')

    const recs = buildRecommendations([], [product], buildQueryRows(payload.agent_1_intents, payload.agent_2_visibility.records), payload)
    const strategy = recs.find((item) => item.id === 'intent-visibility-strategy')
    const discovery = recs.find((item) => item.id === 'catalog-discoverability')
    expect(strategy.whatWeFound).toMatch(/Gemini AI recommendation responses/)
    expect(strategy.whatWeFound).toMatch(/Nike \(1\) and Puma \(1\)/)
    expect(strategy.whatWeFound).toMatch(/Comfort/)
    expect(strategy.whatWeFound).not.toMatch(/no live Search/i)
    expect(discovery).toBeTruthy()
    expect(recs[0].id).toBe('catalog-discoverability')
  })

  it('consolidates exact shared schema gaps while retaining distinct product and price-tier actions', () => {
    const products = [
      { id: 'p1', product_name: 'Runner One', structured_gaps: ['material', 'cushioning_spec'] },
      { id: 'p2', product_name: 'Runner Two', structured_gaps: ['cushioning_spec', 'material'] },
      { id: 'p3', product_name: 'Runner Three', structured_gaps: ['material'] },
    ]
    const actions = products.map((item, index) => ({
      id: `a${index + 1}`,
      action_type: 'schema_patch',
      priority: index + 1,
      linked_evidence_id: item.id,
      description: `Add missing data for ${item.product_name}`,
      competitor_gap_summary: index === 1
        ? 'Grounded omission signal: Runner Two was omitted. | Assortment / Price-Tier Mismatch (one budget query).'
        : null,
    }))
    const groundedRows = [{ result: { evaluator: 'grounded:gemini-3.5-flash-lite' } }]
    const recommendations = buildRecommendations(actions, products, groundedRows)
    const shared = recommendations.find((item) => item.isStoreWide)
    const tier = recommendations.find((item) => item.isPriceTierMismatch)

    expect(shared.affectedCount).toBe(2)
    expect(shared.affectedProducts.map((item) => item.product_name)).toEqual(['Runner One', 'Runner Two'])
    expect(shared.missingChips).toHaveLength(2)
    expect(recommendations.some((item) => item.product?.id === 'p3')).toBe(true)
    expect(tier.product.product_name).toBe('Runner Two')
    expect(tier.whatToDo).toMatch(/catalog carries products in the requested price range/)
    expect(tier.whatWeFound).toMatch(/Assortment \/ Price-Tier Mismatch/)
  })

  it('renders backend root-cause clusters as one store-wide action', () => {
    const products = [
      { id: 'p1', product_name: 'Runner One', structured_gaps: ['material', 'warranty'] },
      { id: 'p2', product_name: 'Runner Two', structured_gaps: ['warranty', 'material'] },
    ]
    const [recommendation] = buildRecommendations([{
      id: 'cluster-1', action_type: 'schema_patch', priority: 1,
      linked_evidence_id: 'p1',
      description: '[Store-wide template root cause] [Quick Schema Win] For these products: promote verified page facts into structured data. Affected product pages: Runner One, Runner Two.',
      competitor_gap_summary: 'Audit synthesis: 2 official product pages',
    }], products, [{ result: { evaluator: 'grounded:gemini-3.5-flash-lite' } }])

    expect(recommendation.isStoreWide).toBe(true)
    expect(recommendation.affectedCount).toBe(2)
    expect(recommendation.affectedProducts.map((item) => item.product_name)).toEqual(['Runner One', 'Runner Two'])
    expect(recommendation.category).toMatch(/Quick Schema Win/)
    expect(recommendation.product).toBeNull()
  })

  it('maps evaluated diagnostic provenance to clean AI recommendations copy', () => {
    const [recommendation] = buildRecommendations([{
      id: 'model-action', action_type: 'schema_patch', priority: 1, linked_evidence_id: 'p',
      description: '[Content & Intent Gap] model preview (no live Search)',
      competitor_gap_summary: 'Model-preview omission signal (model preview / no live Search): Nike was named.',
    }], [{ id: 'p', product_name: 'Runner', structured_gaps: ['material'] }], [
      { result: { evaluator: 'grounded:gemini-3.5-flash-lite', brand_mentioned: true } },
      { result: { evaluator: 'model_only:gemini-3.5-flash-lite', brand_mentioned: false } },
    ])
    expect(recommendation.competitorEvidenceMode).toBe('AI recommendations')
  })

  it('checks comparability, summaries, levels, warnings, and formatting utilities', () => {
    const run1 = { id: '1', brand_name: 'Campus', category: 'running shoes', status: 'completed', products_audited: 5 }
    const run2 = { id: '2', brand_name: 'campus', category: 'Running Shoes', status: 'partial', products_audited: 4 }
    const run3 = { id: '3', brand_name: 'boAt', category: 'earbuds', status: 'completed', products_audited: 5 }
    expect(checkComparability(run1, run2).comparable).toBe(true)
    expect(checkComparability(run1, run3).comparable).toBe(false)

    const item = (type, mentioned, total) => ({ type, mentioned, total })
    expect(performanceSummary('Bata', [item('price', 0, 2), item('comfort', 2, 2)])).toBe(
      'Bata appears in every comfort query, but is missing from some or all price queries.',
    )
    expect([0.7, 0.4, 0.39, null].map((r) => visibilityLevel(r).tone)).toEqual([
      'emerald',
      'amber',
      'rose',
      'slate',
    ])
    expect(describeWarnings(['Could not read robots.txt (x)', 'weird'])).toHaveLength(2)
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c')
    expect(formatINR(1339)).toBe('₹1,339')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
  })

  it('trims Page 4 not-found wall, deduplicates Wins to Protect & Fix Cards, and repairs mojibake/wrapping', () => {
    const manyCriteria = [
      { criterion: 'material', status: 'clear', visible_value: 'Breathable mesh' },
      { criterion: 'cushioning', status: 'schema_only', schema_value: 'EVA foam' },
      ...Array.from({ length: 35 }, (_, i) => ({ criterion: `missing_attr_${i}`, status: 'not_found' })),
    ]
    const polishPayload = {
      ...payload,
      agent_1_intents: [
        { id: 'qw', query_text: 'best sneakers for men', intent_type: 'comparison' },
        { id: 'ql1', query_text: 'best cushioned shoes under 2000', intent_type: 'price' },
        { id: 'ql2', query_text: 'walking shoes with arch support', intent_type: 'comfort' },
      ],
      agent_2_visibility: {
        summary: { grounded_queries: 0, model_only_queries: 3, mentioned: 3, simulated: false },
        records: [
          { id: 'rw1', query_id: 'qw', brand_mentioned: true, serp_rank: 1, evaluator: 'ai_recommendations:gemini-3.5-flash-lite', competitors_mentioned: [] },
          { id: 'rw2', query_id: 'qw', brand_mentioned: true, serp_rank: 1, evaluator: 'ai_recommendations:gemini-3.5-flash-lite', competitors_mentioned: [] },
          { id: 'rw3', query_id: 'qw', brand_mentioned: true, serp_rank: 1, evaluator: 'ai_recommendations:gemini-3.5-flash-lite', competitors_mentioned: [] },
          { id: 'rl1', query_id: 'ql1', brand_mentioned: false, evaluator: 'ai_recommendations:gemini-3.5-flash-lite', competitors_mentioned: ['Nike'], omission_reason: 'Nike offers soft womenÄƒ¢Ã¢â€š¬Ã¢â€ž¢s cushioning under Ã¢â€šÂ¹2,000.' },
          { id: 'rl2', query_id: 'ql2', brand_mentioned: false, evaluator: 'ai_recommendations:gemini-3.5-flash-lite', competitors_mentioned: ['Puma'], omission_reason: 'Puma states arch support clearly.' },
        ],
      },
      agent_3_evidence: [
        {
          id: SHOE_1,
          source_type: 'official',
          source_url: 'https://www.campusshoes.com/products/city-ride',
          product_name: 'City-Ride Sneakers',
          price: 1339,
          visible_text: 'Comfortable womenÄƒ¢Ã¢â€š¬Ã¢â€ž¢s shoes priced at Ã¢â€šÂ¹1,339.',
          freshness_date: '2026-12-08',
          structured_gaps: ['material'],
          criteria_results: manyCriteria,
        },
      ],
      agent_4_actions: [
        { id: 'fx1', action_type: 'schema_patch', priority: 1, root_cause: 'markup gap', linked_evidence_id: SHOE_1, affected_query_ids: ['ql1'], description: '[markup gap] Fix schema', jsonld_patch: '{}' },
        { id: 'fx2', action_type: 'schema_patch', priority: 2, root_cause: 'content gap', linked_evidence_id: SHOE_1, affected_query_ids: ['ql2'], description: '[content gap] Fix content', jsonld_patch: '{}' },
      ],
    }

    const report = buildStructuredReport(polishPayload)
    // 1. Page 4 attribute wall trimmed to highlighted facts + compact 35 details not found count
    expect(report.siteAndCatalog.products[0].highlightedFacts.map((f) => f.stateLabel)).toEqual([
      'Visible',
      'Only in structured data',
    ])
    expect(report.siteAndCatalog.products[0].notFoundSummary).toBe('35 details not found')

    // 2. Wins to Protect deduplicated (appears ONCE with (3 runs), not 3 identical lines)
    const queryWins = report.siteAndCatalog.winsToProtect.filter((w) => w.label.includes('best sneakers for men'))
    expect(queryWins).toHaveLength(1)
    expect(queryWins[0].detail).toContain('(3 runs)')

    // 3. Fix cards never repeat the same lostQuestion
    const questions = report.whatToFix.map((f) => f.lostQuestion)
    expect(new Set(questions).size).toBe(questions.length)

    // 4. Mojibake cleaned & PrintReportView avoids 35 chips and uses whitespace-nowrap PrintBadge
    expect(decodeMojibake('womenÄƒ¢Ã¢â€š¬Ã¢â€ž¢s shoes under Ã¢â€šÂ¹2,000')).toBe('women’s shoes under ₹2,000')
    const allPageQuotes = report.whatToFix.map((c) => c.yourPageQuote).join(' ')
    expect(allPageQuotes).toContain('women’s shoes')
    expect(allPageQuotes).toContain('₹1,339')

    const { container } = render(<PrintReportView report={report} />)
    const printEl = container.querySelector('.print-only')
    expect(printEl.textContent).toContain('35 details not found')
    expect(printEl.textContent).not.toContain('missing_attr_0')
    expect(printEl.innerHTML).toContain('whitespace-nowrap')
  })

  it('generates distinct, evidence-grounded Page 3 angles and honest unmeasured fallbacks', () => {
    const bulkPayload = buildBulkDashboardFixture({ totalQueries: 30 })
    const report = buildStructuredReport(bulkPayload)
    expect(report.whatToFix.length).toBeGreaterThanOrEqual(2)

    const quotes = report.whatToFix.map((c) => c.yourPageQuote)
    expect(new Set(quotes).size).toBe(quotes.length)

    const angles = report.whatToFix.map((c) => c.angle)
    expect(new Set(angles).size).toBe(angles.length)

    // Cards ground advice in concrete audit findings rather than generic boilerplate
    expect(report.whatToFix.some((c) => /Stride Budget Runner|cushioning|material|price|intent/i.test(`${c.suggestedChange} ${c.likelyCause}`))).toBe(true)

    const unmeasured = buildStructuredReport(buildBulkDashboardFixture({ totalQueries: 30, emptyVisibility: true }))
    expect(unmeasured.whatToFix.length).toBeGreaterThanOrEqual(1)
    expect(unmeasured.whatToFix[0].winnerReason).toMatch(/not measured/i)
    expect(unmeasured.whatToFix[0].lostQuestion).toBeNull()
  })

  it('supports severity-driven Page 3 counts (0 when clean, up to 4-5 distinct gaps) and never invents copy fixes for blocked sites', () => {
    // 1. Clean site with 100% visibility & 0 structured gaps -> 0 fix cards (never padded!)
    const cleanPayload = {
      ...payload,
      investigation: { ...payload.investigation, status: 'completed', warnings: [], discovery_diagnostics: { robots: { status: 'allowed' } } },
      agent_1_intents: [{ id: 'cq1', query_text: 'best running shoes', intent_type: 'discovery' }],
      agent_2_visibility: {
        summary: { grounded_queries: 0, model_only_queries: 1, mentioned: 1, simulated: false },
        records: [{ id: 'cv1', query_id: 'cq1', brand_mentioned: true, serp_rank: 1, evaluator: 'ai_recommendations:gemini-3.5-flash-lite', competitors_mentioned: [] }],
      },
      agent_3_evidence: [{
        id: 'cp1', source_type: 'official', source_url: 'https://www.campusshoes.com/products/clean', product_name: 'Clean Runner', price: 1999,
        freshness_date: '2026-12-08', structured_gaps: [], criteria_results: [{ criterion: 'material', status: 'clear', visible_value: 'Mesh' }], fetch_status: 'clear',
      }],
      agent_4_actions: [],
      coverage: { intent_queries: 1, visibility_results: 1, products_audited: 1, product_target: 1, collection_warnings: 0 },
    }
    expect(buildStructuredReport(cleanPayload).whatToFix).toEqual([])

    // 2. Blocked site (0 inspectable official pages) -> only access + visibility, zero markup/content copy boilerplate
    const blockedPayload = {
      ...payload,
      investigation: {
        ...payload.investigation,
        warnings: ['Could not read robots.txt (HTTP 403)'],
        discovery_diagnostics: { robots: { status: 'blocked_or_unavailable' } },
      },
      agent_3_evidence: [{
        id: 'bf1', source_type: 'official', source_url: 'https://www.campusshoes.com/products/x', product_name: 'Blocked Page',
        fetch_status: 'fetch_failed', structured_gaps: ['material'],
      }],
      agent_4_actions: [{ id: 'ba1', action_type: 'schema_patch', priority: 1, root_cause: 'markup gap', linked_evidence_id: 'bf1', description: 'Should not emit schema fix' }],
    }
    const blockedReport = buildStructuredReport(blockedPayload)
    expect(blockedReport.whatToFix.length).toBeGreaterThanOrEqual(1)
    expect(blockedReport.whatToFix.every((c) => c.angle === 'access')).toBe(true)
    expect(blockedReport.whatToFix[0].yourPageQuote).toContain('0 official product pages could be inspected')

    // 3. 4 distinct severe gaps -> emits 4 cards (not artificially capped at 3) and caps long gap lists
    const richGapsPayload = {
      ...payload,
      agent_3_evidence: [
        { ...payload.agent_3_evidence[0], structured_gaps: Array.from({ length: 30 }, (_, i) => `spec_${i}`) },
        payload.agent_3_evidence[1],
      ],
      agent_4_actions: [
        { id: 'r1', action_type: 'price_harmonization', priority: 1, root_cause: 'off-site gap', linked_evidence_id: SHOE_1, description: 'Harmonise price for City-Ride: official INR 1339.00 vs marketplace INR 1199.00' },
        { id: 'r2', action_type: 'schema_patch', priority: 2, root_cause: 'content gap', linked_evidence_id: SHOE_1, description: 'Publish missing specs' },
        { id: 'r3', action_type: 'schema_patch', priority: 3, root_cause: 'markup gap', linked_evidence_id: SHOE_2, description: 'Add structured fields' },
      ],
    }
    const richReport = buildStructuredReport(richGapsPayload)
    expect(richReport.whatToFix.length).toBe(5)
    expect(new Set(richReport.whatToFix.map((c) => c.angle)).size).toBe(5)
    expect(richReport.whatToFix.every((c) => !c.suggestedChange.includes('spec_29'))).toBe(true)
  })
})
