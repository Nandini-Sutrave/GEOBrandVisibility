import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { StrictMode } from 'react'
import { describe, expect, it, vi } from 'vitest'
import App from '../App.jsx'
import { formatINR, joinList, safeHttpUrl } from '../format.js'
import { buildRecommendations, describeWarnings, performanceSummary, visibilityLevel } from '../lib/insights.js'

const SHOE = 'aaaaaaaa-0000-0000-0000-000000000001'
const payload = {
  investigation: {
    id: 'inv-1', brand_name: 'Campus', category: 'running shoes', status: 'partial',
    created_at: '2026-11-28T04:44:55Z', error_message: null,
    warnings: ['Product page skipped (HTTP 500): https://x/a', 'Product page skipped (HTTP 500): https://x/b'],
  },
  is_stale: false,
  agent_1_intents: [
    { id: 'q2', query_text: 'most comfortable running shoes', intent_type: 'comfort' },
    { id: 'q1', query_text: 'best running shoes under ₹2,000', intent_type: 'price' },
  ],
  agent_2_visibility: {
    summary: { total_queries: 2, live_queries: 0, mentioned: 1, mention_rate: 0.5, simulated: true },
    records: [
      { id: 'v1', query_id: 'q1', llm_output_snippet: '[SIMULATED] Includes Campus.', brand_mentioned: true, serp_rank: 3, evaluator: 'simulated' },
      { id: 'v2', query_id: 'q2', llm_output_snippet: '[SIMULATED] Omits Campus.', brand_mentioned: false, serp_rank: null, evaluator: 'simulated' },
    ],
  },
  agent_3_evidence: [
    {
      id: SHOE, source_type: 'official', source_url: 'https://www.campusshoes.com/products/city-ride',
      product_name: 'City-Ride Sneakers', price: 1339, material: 'mesh', cushioning_spec: null,
      freshness_date: '2026-11-28', structured_gaps: ['material', 'cushioning_spec'],
    },
  ],
  agent_4_actions: [
    { id: 'a2', action_type: 'schema_patch', description: "Add to the JSON-LD of 'City-Ride Sneakers': cushioning_spec.", priority: 2, linked_evidence_id: SHOE },
    { id: 'a1', action_type: 'price_harmonization', description: "Harmonise price for 'City-Ride Sneakers': official INR 1339.00 vs marketplace INR 1199.00 (https://m.example/p).", priority: 1, linked_evidence_id: SHOE },
  ],
  coverage: { intent_queries: 2, visibility_results: 2, products_audited: 1, product_target: 8, collection_warnings: 2 },
}

const reply = (body, status = 200) => new Response(JSON.stringify(body), { status })
const failure = (status, code, details = null) =>
  reply({ error: { code, message: 'RAW SERVER TEXT', details, request_id: 'req-1' } }, status)

function setup(...responses) {
  const fetchMock = vi.fn()
  for (const item of responses) {
    if (item instanceof Error) fetchMock.mockRejectedValueOnce(item)
    else fetchMock.mockResolvedValueOnce(item)
  }
  vi.stubGlobal('fetch', fetchMock)
  const user = userEvent.setup()
  render(<StrictMode><App /></StrictMode>)
  return { user, fetchMock }
}

async function submit(user, brand = 'Campus', category = 'running shoes', targetUrl = '') {
  await user.type(screen.getByLabelText('Brand'), brand)
  await user.type(screen.getByLabelText('Product category'), category)
  if (targetUrl) {
    await user.type(screen.getByLabelText('Target Storefront URL'), targetUrl)
  }
  await user.click(screen.getByRole('button', { name: 'Run Visibility Audit' }))
}

async function loaded() {
  const { user, fetchMock } = setup(reply({ id: 'inv-1' }, 201), reply(payload))
  await submit(user)
  await screen.findByRole('region', { name: /Schema Audit/ })
  return { user, fetchMock }
}

const section = (name) => within(screen.getByRole('region', { name }))

describe('console', () => {
  it('quick-fills each verified demo preset while keeping fields editable', async () => {
    const { user, fetchMock } = setup(reply({ id: 'inv-1' }, 201), reply(payload))
    await user.click(screen.getByRole('button', { name: 'Neeman\'s · Sneakers' }))
    expect(screen.getByLabelText('Brand').value).toBe("Neeman's")
    expect(screen.getByLabelText('Product category').value).toBe('Sneakers')
    expect(screen.getByLabelText('Target Storefront URL').value).toBe('https://neemans.com/')

    await user.clear(screen.getByLabelText('Brand'))
    await user.type(screen.getByLabelText('Brand'), 'Custom Demo Brand')
    expect(screen.getByLabelText('Brand').value).toBe('Custom Demo Brand')

    await user.click(screen.getByRole('button', { name: 'boAt · Wireless Earbuds' }))
    expect(screen.getByLabelText('Brand').value).toBe('boAt')
    expect(screen.getByLabelText('Product category').value).toBe('Wireless Earbuds')
    expect(screen.getByLabelText('Target Storefront URL').value).toBe('https://www.boat-lifestyle.com/')
    await user.click(screen.getByRole('button', { name: 'Campus · Running Shoes' }))
    expect(screen.getByLabelText('Brand').value).toBe('Campus')
    expect(screen.getByLabelText('Product category').value).toBe('Running Shoes')
    expect(screen.getByLabelText('Target Storefront URL').value).toBe('https://www.campusshoes.com/')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('makes no request on load and validates first', async () => {
    const { user, fetchMock } = setup()
    await submit(user, ' ', 'shoes 2', 'http://in.puma.com')
    expect(screen.getByText('Enter a brand name.')).toBeTruthy()
    expect(screen.getByText(/Enter a valid secure URL/)).toBeTruthy()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('sends target_url and renders the audited storefront in the summary header', async () => {
    const withUrl = {
      ...payload,
      investigation: { ...payload.investigation, brand_name: 'Puma', target_url: 'https://in.puma.com/shop' },
    }
    const { user, fetchMock } = setup(reply({ id: 'inv-1' }, 201), reply(withUrl))
    await submit(user, 'Puma', 'running shoes', 'https://in.puma.com/shop')
    await screen.findByRole('region', { name: /Schema Audit/ })
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      brand_name: 'Puma',
      category: 'running shoes',
      target_url: 'https://in.puma.com/shop',
    })
    const storefrontLink = screen.getByRole('link', { name: /https:\/\/in\.puma\.com\/shop/ })
    expect(storefrontLink.getAttribute('href')).toBe('https://in.puma.com/shop')
  })

  it('labels model-only Gemini evaluations separately from search-grounded results', async () => {
    const modelOnlyPayload = {
      ...payload,
      agent_2_visibility: {
        summary: {
          total_queries: 2,
          live_queries: 2,
          grounded_queries: 1,
          model_only_queries: 1,
          mentioned: 1,
          mention_rate: 0.5,
          simulated: false,
        },
        records: [
          {
            ...payload.agent_2_visibility.records[0],
            evaluator: 'model_only:gemini-2.5-flash-lite',
          },
          {
            ...payload.agent_2_visibility.records[1],
            evaluator: 'grounded:gemini-2.5-flash-lite',
          },
        ],
      },
    }
    const { user } = setup(reply({ id: 'inv-1' }, 201), reply(modelOnlyPayload))
    await submit(user)
    await screen.findByRole('region', { name: /Schema Audit/ })

    expect(screen.getByText(/1 search-grounded · 1 model-only/)).toBeTruthy()
    expect(screen.getByText(/model recommendations, not observed search-grounded results/)).toBeTruthy()
    const matrix = section(/Intent Analysis/)
    expect(matrix.getByText('Model rank #3')).toBeTruthy()
    await user.click(matrix.getByRole('button', { name: /View AI response for best running shoes under/ }))
    expect(matrix.getByText('Model-only response')).toBeTruthy()
    expect(matrix.getByText('Evaluated by Gemini without Google Search grounding.')).toBeTruthy()
  })

  it('displays competitor displacement, matrix competitors, and copyable JSON-LD patch', async () => {
    const richPayload = {
      ...payload,
      agent_3_evidence: [
        {
          ...payload.agent_3_evidence[0],
          schema_audit_labels: {
            material: 'Material: Present in text, missing from JSON-LD schema',
            cushioning_spec: 'Missing cushioning',
          },
        },
      ],
      agent_2_visibility: {
        summary: { total_queries: 2, mentioned: 1, mention_rate: 0.5, simulated: false },
        records: [
          {
            id: 'v1', query_id: 'q1', llm_output_snippet: 'Campus offers budget shoes under 2000.',
            brand_mentioned: true, serp_rank: 2, evaluator: 'gemini-2.5-flash',
            competitors_mentioned: ['Bata'], omission_reason: null,
          },
          {
            id: 'v2', query_id: 'q2', llm_output_snippet: 'Nike and Puma lead in cushioning comfort.',
            brand_mentioned: false, serp_rank: null, evaluator: 'gemini-2.5-flash',
            competitors_mentioned: ['Nike', 'Puma'],
            omission_reason: 'Nitrogen foam midsole cushioning and breathable mesh drove citations.',
            cited_urls: ['https://www.amazon.in/dp/nike-pegasus'],
          },
        ],
      },
      agent_4_actions: [
        {
          id: 'a2', action_type: 'schema_patch', description: 'Add cushioning_spec', priority: 1,
          linked_evidence_id: SHOE,
          competitor_gap_summary: 'Root Cause: True GEO / Schema Breaking Point — Nike, Puma displaced Campus in comfort queries.',
          jsonld_patch: '{"@context":"https://schema.org","@type":"Product","name":"City-Ride Sneakers"}',
        },
      ],
    }
    const { user } = setup(reply({ id: 'inv-1' }, 201), reply(richPayload))
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    await submit(user)
    await screen.findByRole('region', { name: /Schema Audit/ })

    const catalog = section(/Schema Audit/)
    expect(catalog.getByText('Material: Present in text, missing from JSON-LD schema')).toBeTruthy()

    const sov = section(/Share-of-Voice/)
    expect(sov.getByText(/Nike · 1 query/)).toBeTruthy()
    expect(sov.getByText(/Puma · 1 query/)).toBeTruthy()
    expect(sov.getByText(/Nitrogen foam midsole cushioning/)).toBeTruthy()

    const matrix = section(/Intent Analysis/)
    const toggle = matrix.getByRole('button', { name: /View AI response for most comfortable/ })
    const panel = document.getElementById(toggle.getAttribute('aria-controls'))
    await user.click(toggle)
    expect(panel.hasAttribute('inert')).toBe(false)
    expect(within(panel).getByText('Competing brands named')).toBeTruthy()
    expect(within(panel).getByText('Nike')).toBeTruthy()
    expect(within(panel).getByText('Puma')).toBeTruthy()
    expect(within(panel).getByText('Grounded web citations')).toBeTruthy()
    expect(within(panel).getByRole('link', { name: /amazon\.in/ }).getAttribute('href')).toBe(
      'https://www.amazon.in/dp/nike-pegasus',
    )

    const playbook = section(/Playbook/)
    expect(playbook.getByText('True GEO / Schema Breaking Point')).toBeTruthy()
    expect(playbook.getByText(/Nike, Puma displaced Campus in comfort queries/)).toBeTruthy()
    await user.click(playbook.getByRole('button', { name: /View JSON-LD Fix/ }))
    expect(playbook.getByText(/"@type":"Product"/)).toBeTruthy()
    await user.click(playbook.getByRole('button', { name: 'Copy' }))
    expect(writeText).toHaveBeenCalledWith(richPayload.agent_4_actions[0].jsonld_patch)
  })

  it('renders report sections without technical text', async () => {
    const { fetchMock } = await loaded()
    expect(fetchMock.mock.calls.map(([, o]) => o.method ?? 'GET')).toEqual(['POST', 'GET'])
    expect(screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'))).toEqual([
      'Audit coverage',
      'AI Share-of-Voice & Visibility Performance',
      'AI Search Intent Analysis & Matrix',
      'Official Product Catalog & Schema Audit',
      'Prioritized GEO Optimization Playbook',
    ])
    const text = document.body.textContent
    expect(text).not.toMatch(/cushioning_spec|schema_patch|price_harmonization|HTTP|\[SIMULATED\]|inv-1|aaaaaaaa/i)
    expect(text).toContain('Some product pages could not be audited. (2 instances)')
    expect(section(/Share-of-Voice/).getByText('Visibility for Campus has not been measured yet.')).toBeTruthy()
    expect(screen.getByText('Simulated data')).toBeTruthy()
    const catalog = section(/Schema Audit/)
    expect(catalog.getByText('₹1,339')).toBeTruthy()
    expect(catalog.getByText('Missing cushioning specs')).toBeTruthy()
    const link = catalog.getByRole('link', { name: /Visit store page/ })
    expect(link.getAttribute('href')).toBe(payload.agent_3_evidence[0].source_url)
    expect(link.getAttribute('rel')).toContain('noopener')
  })

  it('filters the matrix and expands a response', async () => {
    const { user } = await loaded()
    const matrix = section(/Intent Analysis/)
    expect(matrix.queryByText('SERP rank #3')).toBeNull() // simulated rows must not be presented as measured ranks
    expect(matrix.getAllByText('Not evaluated')).toHaveLength(2)
    const toggle = matrix.getByRole('button', { name: /View AI response for most comfortable/ })
    const panel = document.getElementById(toggle.getAttribute('aria-controls'))
    expect(panel.hasAttribute('inert')).toBe(true)
    expect(toggle.disabled).toBe(true)
    await user.click(matrix.getByRole('button', { name: 'Omitted' }))
    expect(matrix.queryByText(/under ₹2,000/)).toBeNull()
    await user.click(matrix.getByRole('button', { name: 'Price' }))
    await user.click(matrix.getByRole('button', { name: 'Clear filters' }))
    expect(matrix.getByText(/under ₹2,000/)).toBeTruthy()
  })

  it('writes plain recommendations and links them to the catalog', async () => {
    const { user } = await loaded()
    const cards = section(/Playbook/).getAllByRole('listitem')
    expect(cards[0].textContent).toContain('Priority 1')
    expect(cards[0].textContent).toContain('Official store: ₹1,339. Marketplace: ₹1,199.')
    expect(cards[1].textContent).toContain(
      'Update the Product JSON-LD for City-Ride Sneakers with material details and cushioning specifications.',
    )
    await user.click(within(cards[1]).getByRole('button', { name: /in catalog/ }))
    const row = section(/Schema Audit/).getByText('Missing material').closest('tr')
    expect(row.getAttribute('aria-current')).toBe('true')
    expect(document.activeElement).toBe(row)
  })

  it('explains errors in plain language', async () => {
    const { user } = setup(failure(422, 'unsupported_brand', { supported_brands: ['Campus', 'Bata', 'Keen'] }))
    await submit(user, 'Acme')
    const alert = (await screen.findByRole('alert')).textContent
    expect(alert).toContain('Brand not yet supported')
    expect(alert).toContain('Supported brands: Campus, Bata and Keen.')
    expect(alert).toContain('Support reference: req-1')
    expect(alert).not.toMatch(/RAW|422|unsupported_brand/)
  })

  it('retries only the GET when the report fails to load', async () => {
    const { user, fetchMock } = setup(reply({ id: 'inv-1' }, 201), failure(503, 'database_unavailable'), reply(payload))
    await submit(user)
    await user.click(await screen.findByRole('button', { name: 'Retry loading report' }))
    expect(await screen.findByRole('region', { name: /Playbook/ })).toBeTruthy()
    expect(fetchMock.mock.calls.filter(([, o]) => o.method === 'POST')).toHaveLength(1)
  })

  it('opens saved results of a failed audit', async () => {
    const { user } = setup(failure(504, 'pipeline_failed', { investigation_id: 'inv-1' }), reply(payload))
    await submit(user)
    await user.click(await screen.findByRole('button', { name: 'View saved results' }))
    expect(await screen.findByRole('region', { name: /Playbook/ })).toBeTruthy()
  })

  it.each([new TypeError('Failed to fetch'), new Response('<html>', { status: 502 })])(
    'handles a broken connection', async (response) => {
      const { user } = setup(response)
      await submit(user)
      expect((await screen.findByRole('alert')).textContent).toMatch(/Unable to connect|Something went wrong/)
    },
  )
})

describe('insights', () => {
  const rows = [{ intent_type: 'durability', result: { brand_mentioned: false } }]
  const product = { id: 'p', product_name: 'Trail', structured_gaps: ['product_jsonld', 'material'] }
  const action = { id: 'a', action_type: 'schema_patch', priority: 1, linked_evidence_id: 'p', description: '' }

  it('handles missing schema, missing products and unknown formats', () => {
    expect(buildRecommendations([action], [product], rows)[0].headline).toBe(
      'Add product schema to Trail, including material details, so AI search engines can better match it to durability queries.',
    )
    expect(buildRecommendations([action], [], rows)[0].headline).toContain('the affected product')
    const price = { ...action, action_type: 'price_harmonization', description: 'changed' }
    expect(buildRecommendations([price], [product], rows)[0].rationale).toContain('different prices')
  })

  it('summarises performance, levels and warnings', () => {
    const item = (type, mentioned, total) => ({ type, mentioned, total })
    expect(performanceSummary('Bata', [item('price', 0, 2), item('comfort', 2, 2)])).toBe(
      'Bata appears in every comfort query, but is missing from some or all price queries.',
    )
    expect([0.7, 0.4, 0.39, null].map((r) => visibilityLevel(r).tone)).toEqual(['emerald', 'amber', 'rose', 'slate'])
    expect(describeWarnings(['Could not read robots.txt (x)', 'weird'])).toHaveLength(2)
    expect(joinList(['a', 'b', 'c'])).toBe('a, b and c')
    expect(formatINR(1339)).toBe('₹1,339')
    expect(safeHttpUrl('javascript:alert(1)')).toBeNull()
  })
})
