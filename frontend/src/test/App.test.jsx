import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { formatINR, joinList, safeHttpUrl } from '../format.js'
import { buildReportMarkdown } from '../lib/exportReport.js'
import {
  buildRecommendations,
  checkComparability,
  classifyVisibility,
  describeWarnings,
  performanceSummary,
  visibilityLevel,
} from '../lib/insights.js'

const SHOE = 'aaaaaaaa-0000-0000-0000-000000000001'
const payload = {
  investigation: {
    id: 'inv-1',
    brand_name: 'Campus',
    category: 'running shoes',
    status: 'partial',
    created_at: '2026-11-28T04:44:55Z',
    error_message: null,
    warnings: [
      'Product page skipped (HTTP 500): https://x/a',
      'Product page skipped (HTTP 500): https://x/b',
    ],
    discovery_diagnostics: {
      robots: { status: 'allowed' },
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
        llm_output_snippet: 'Campus offers affordable everyday running shoes.',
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
        cited_urls: ['https://www.amazon.in/dp/nike-pegasus'],
      },
    ],
  },
  agent_3_evidence: [
    {
      id: SHOE,
      source_type: 'official',
      source_url: 'https://www.campusshoes.com/products/city-ride',
      product_name: 'City-Ride Sneakers',
      price: 1339,
      material: 'mesh',
      cushioning_spec: null,
      freshness_date: '2026-11-28',
      structured_gaps: ['material', 'cushioning_spec'],
    },
  ],
  agent_4_actions: [
    {
      id: 'a2',
      action_type: 'schema_patch',
      description: "Add to the JSON-LD of 'City-Ride Sneakers': cushioning_spec.",
      priority: 2,
      linked_evidence_id: SHOE,
      jsonld_patch: '{"@context":"https://schema.org","@type":"Product","name":"City-Ride Sneakers"}',
    },
    {
      id: 'a1',
      action_type: 'price_harmonization',
      description:
        "Harmonise price for 'City-Ride Sneakers': official INR 1339.00 vs marketplace INR 1199.00 (https://m.example/p).",
      priority: 1,
      linked_evidence_id: SHOE,
    },
  ],
  coverage: {
    intent_queries: 2,
    visibility_results: 2,
    products_audited: 1,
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

async function submit(user, brand = 'Campus', category = 'running shoes', targetUrl = '') {
  await user.type(screen.getByLabelText('Brand'), brand)
  await user.type(screen.getByLabelText('Product category'), category)
  if (targetUrl) {
    await user.type(screen.getByLabelText('Store URL'), targetUrl)
  }
  await user.click(screen.getByRole('button', { name: 'Start audit' }))
}

async function loaded(customPayload = payload) {
  const { user, fetchMock } = setup(
    reply({ id: customPayload.investigation.id }, 201),
    reply(customPayload),
  )
  await submit(user)
  await screen.findByRole('heading', { name: 'Your store’s AI-readiness report' })
  return { user, fetchMock }
}

const section = (name) => within(screen.getByRole('region', { name }))

describe('GEO Insights flow', () => {
  it('shows short New Audit form with expectation text and editable quick-fill presets', async () => {
    const { user, fetchMock } = setup()
    expect(
      screen.getByText(
        'We’ll review product pages and structured product information, then check what Gemini can answer.',
      ),
    ).toBeTruthy()

    await user.click(screen.getByRole('button', { name: "Neeman's · Sneakers" }))
    expect(screen.getByLabelText('Brand').value).toBe("Neeman's")
    expect(screen.getByLabelText('Product category').value).toBe('Sneakers')
    expect(screen.getByLabelText('Store URL').value).toBe('https://neemans.com/')

    await user.clear(screen.getByLabelText('Brand'))
    await user.type(screen.getByLabelText('Brand'), 'Custom Brand')
    expect(screen.getByLabelText('Brand').value).toBe('Custom Brand')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('validates form inputs before sending any network request', async () => {
    const { user, fetchMock } = setup()
    await submit(user, ' ', 'shoes 2', 'http://in.puma.com')
    expect(screen.getByText('Enter a brand name.')).toBeTruthy()
    expect(screen.getByText(/Enter a valid secure URL/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('renders plain-language editorial report with collapsed technical details', async () => {
    const { user, fetchMock } = await loaded()
    expect(fetchMock.mock.calls.map(([, o]) => o.method ?? 'GET')).toEqual(['POST', 'GET'])

    // Section navigator links
    const nav = screen.getByRole('navigation', { name: 'Report sections' })
    expect(within(nav).getByRole('link', { name: 'Fixes' })).toBeTruthy()
    expect(within(nav).getByRole('link', { name: 'Product pages' })).toBeTruthy()
    expect(within(nav).getByRole('link', { name: 'AI answers' })).toBeTruthy()

    // Main report stays free of technical jargon while How it worked is collapsed
    const howItWorked = screen.getByRole('region', { name: 'How this audit worked' })
    const expandBtn = within(howItWorked).getByRole('button', { name: /Expand/ })
    expect(expandBtn.getAttribute('aria-expanded')).toBe('false')

    const fixes = section('Start with these fixes')
    expect(fixes.getByText('Align listed pricing for City-Ride Sneakers')).toBeTruthy()
    expect(fixes.getAllByText('What we found').length).toBeGreaterThanOrEqual(2)
    expect(fixes.getAllByText('Why it matters').length).toBeGreaterThanOrEqual(2)
    expect(fixes.getAllByText('What to do').length).toBeGreaterThanOrEqual(2)
    expect(screen.getByRole('region', { name: 'Start with these fixes' }).textContent).not.toMatch(
      /JSON-LD|cushioning_spec|schema_patch|robots\.txt/i,
    )

    // Inspect product jumps & highlights card in Product pages
    await user.click(fixes.getAllByRole('button', { name: /Inspect City-Ride Sneakers/ })[0])
    const products = section('Product pages')
    expect(products.getByText('₹1,339')).toBeTruthy()
    expect(products.getByText('Material missing from structured info')).toBeTruthy()
    const card = products.getByText('City-Ride Sneakers').closest('li')
    expect(card.getAttribute('aria-current')).toBe('true')

    // Expand How this audit worked to inspect technical details & copy JSON-LD patch
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await user.click(expandBtn)
    expect(expandBtn.getAttribute('aria-expanded')).toBe('true')
    expect(within(howItWorked).getByText(/robots\.txt policy/)).toBeTruthy()
    expect(within(howItWorked).getByText(/"@type":"Product"/)).toBeTruthy()
    await user.click(within(howItWorked).getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith(payload.agent_4_actions[0].jsonld_patch)
  })

  it('strictly labels model-only Gemini previews without showing a percentage Share-of-Voice', async () => {
    await loaded()
    const results = section('Your results')
    expect(results.getByText('Not measured — Gemini preview available')).toBeTruthy()
    expect(results.queryByText(/% Share-of-Voice/)).toBeNull()

    const aiSection = section('AI answer sample')
    expect(aiSection.getByText('Gemini preview · no live Search')).toBeTruthy()
    expect(
      aiSection.getByText('These are model recommendations, not observed search-grounded results.'),
    ).toBeTruthy()
    expect(aiSection.queryByText(/SERP rank/i)).toBeNull()
  })

  it('shows percentage Share-of-Voice only when Search-grounded evaluations exist', async () => {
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
          },
          {
            ...payload.agent_2_visibility.records[1],
            evaluator: 'grounded:gemini-2.5-flash',
          },
        ],
      },
    }
    await loaded(groundedPayload)
    const aiSection = section('AI answer sample')
    expect(aiSection.getByText('Search-grounded result')).toBeTruthy()
    expect(aiSection.getByText('50% Share-of-Voice')).toBeTruthy()
  })

  it('recovers investigation_id on pipeline error and saves it to audit history', async () => {
    const { user } = setup(
      failure(504, 'pipeline_failed', { investigation_id: 'inv-1' }),
      reply(payload),
    )
    await submit(user)
    // Progress error screen shows the 4 human steps and recovery button
    expect(await screen.findByText('1. Preparing shopper questions')).toBeTruthy()
    expect(screen.getByText('4. Preparing recommendations')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'View saved results' }))
    expect(await screen.findByRole('heading', { name: 'Your store’s AI-readiness report' })).toBeTruthy()
  })

  it('retries only the GET when loading the report fails', async () => {
    const { user, fetchMock } = setup(
      reply({ id: 'inv-1' }, 201),
      failure(503, 'database_unavailable'),
      reply(payload),
    )
    await submit(user)
    await user.click(await screen.findByRole('button', { name: 'Retry loading report' }))
    expect(await screen.findByRole('heading', { name: 'Your store’s AI-readiness report' })).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([, o]) => o.method === 'POST')).toHaveLength(1)
  })

  it('renders welcoming zero-state in Past audits and saves/compares completed runs', async () => {
    const { user } = setup(reply({ id: 'inv-1' }, 201), reply(payload))
    await user.click(screen.getByRole('button', { name: 'Audit history' }))
    expect(
      screen.getByText(
        'No past audits saved on this browser yet. Run your first audit on Campus or boAt above, or load our quick-fill presets!',
      ),
    ).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Start your first audit' }))
    await submit(user)
    await screen.findByRole('heading', { name: 'Your store’s AI-readiness report' })

    await user.click(screen.getByRole('button', { name: /Audit history/ }))
    expect(screen.getByText('Campus')).toBeTruthy()
    expect(screen.getByText(/1 product page checked/)).toBeTruthy()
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

  it('classifies grounded vs model-only visibility strictly', () => {
    const preview = classifyVisibility({
      summary: { grounded_queries: 0, model_only_queries: 15, simulated: false },
      records: [],
    })
    expect(preview.mode).toBe('model_preview')
    expect(preview.showPercentage).toBe(false)
    expect(preview.badgeLabel).toBe('Gemini preview · no live Search')
    expect(preview.disclaimer).toBe('These are model recommendations, not observed search-grounded results.')

    const grounded = classifyVisibility({
      summary: { grounded_queries: 3, model_only_queries: 0, mentioned: 2, mention_rate: 0.667, simulated: false },
      records: [],
    })
    expect(grounded.mode).toBe('grounded')
    expect(grounded.showPercentage).toBe(true)
    expect(grounded.percentageLabel).toBe('67% Share-of-Voice')
  })

  it('builds plain-language recommendations and clean Markdown export', () => {
    const recs = buildRecommendations([action], [product], rows)
    expect(recs[0].title).toContain('Trail')
    expect(recs[0].whatWeFound).not.toMatch(/JSON-LD|cushioning_spec/)
    const md = buildReportMarkdown(payload)
    expect(md).toContain('# Campus · Running shoes — AI-Readiness Report')
    expect(md).toContain('These are model recommendations, not observed search-grounded results.')
    expect(md).toContain('```json')
  })

  it('checks comparability strictly by brand, category, and completion', () => {
    const run1 = { id: '1', brand_name: 'Campus', category: 'running shoes', status: 'completed', products_audited: 5 }
    const run2 = { id: '2', brand_name: 'campus', category: 'Running Shoes', status: 'partial', products_audited: 4 }
    const run3 = { id: '3', brand_name: 'boAt', category: 'earbuds', status: 'completed', products_audited: 5 }
    expect(checkComparability(run1, run2).comparable).toBe(true)
    expect(checkComparability(run1, run3).comparable).toBe(false)
  })

  it('summarises performance, levels, warnings, and formatting utilities', () => {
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
})
