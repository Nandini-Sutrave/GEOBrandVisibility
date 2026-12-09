// Reusable offline bulk query replay fixture generator for 50-100+ queries.

const SEED_ITEMS = [
  {
    intent_type: 'price_value',
    query_template: 'best running shoes under ₹1,500 in India',
    brand_mentioned: true,
    serp_rank: 2,
    competitors: ['Puma', 'Sparx'],
    reason: 'Affordable breathable mesh runner under ₹1,500.',
    quoted: 'Lightweight mesh upper priced cleanly under ₹1,500.',
    criteria: ['price', 'material'],
    constraints: { max_price: 1500 },
  },
  {
    intent_type: 'specs_performance',
    query_template: 'lightweight marathon running shoes with high rebound foam under ₹4,000',
    brand_mentioned: false,
    serp_rank: null,
    competitors: ['Nike', 'Asics', 'Puma'],
    reason: 'Nike and Asics state foam cushioning density and drop height explicitly.',
    quoted: 'Verified NITRO and ZoomX cushioning specs drove the ranking.',
    criteria: ['cushioning_spec', 'weight'],
    constraints: { max_price: 4000 },
  },
  {
    intent_type: 'use_case',
    query_template: 'breathable everyday walking sneakers for humid commute',
    brand_mentioned: true,
    serp_rank: 1,
    competitors: ['Skechers', 'Adidas'],
    reason: 'Breathable knit upper suits long humid commutes.',
    quoted: 'Knit airflow and cushioned insole stand out for daily walks.',
    criteria: ['material', 'use_case_fit'],
    constraints: { use_case: 'commute' },
  },
  {
    intent_type: 'comparison',
    query_template: 'cushioned daily trainer vs budget gym shoes under ₹2,500',
    brand_mentioned: false,
    serp_rank: null,
    competitors: ['Puma', 'Reebok', 'Decathlon'],
    reason: 'Published outsole grip and warranty comparison clarified durability.',
    quoted: 'Explicit 2-year warranty and high-traction rubber sole.',
    criteria: ['warranty', 'outsole_grip'],
    constraints: { max_price: 2500 },
  },
  {
    intent_type: 'discovery',
    query_template: 'waterproof trail boots for monsoon running',
    brand_mentioned: false,
    serp_rank: null,
    competitors: ['Columbia', 'Woodland'],
    reason: 'Seam-sealed waterproof rating listed directly in product specs.',
    quoted: 'Published waterproof membrane rating for monsoon trails.',
    criteria: ['waterproof'],
    constraints: { max_price: 900 },
  },
]

const VARIANT_MODIFIERS = [
  'for beginners',
  'for flat feet',
  'for daily commute',
  'for long walks',
  'for wide feet',
  'for summer heat',
  'with washable upper',
  'with arch support',
  'for tarmac roads',
  'for gym workouts',
]

export function buildBulkDashboardFixture({ totalQueries = 80, emptyVisibility = false } = {}) {
  const intents = []
  const records = []

  for (let i = 0; i < totalQueries; i += 1) {
    const seed = SEED_ITEMS[i % SEED_ITEMS.length]
    const round = Math.floor(i / SEED_ITEMS.length)
    const mod = VARIANT_MODIFIERS[round % VARIANT_MODIFIERS.length]
    const qId = `bulk-q-${i + 1}`
    const queryText = round === 0 ? seed.query_template : `${seed.query_template} ${mod} #${round}`

    intents.push({
      id: qId,
      query_text: queryText,
      intent_type: seed.intent_type,
      criteria: seed.criteria,
      constraints: seed.constraints,
      eligible_products: seed.constraints.max_price === 900 ? [] : ['Stride Budget Runner', 'City-Ride Mesh'],
      price_band: { label: 'catalog_range', currency: 'INR', min: 1399, max: 2499 },
    })

    if (!emptyVisibility) {
      records.push({
        id: `bulk-v-${i + 1}`,
        query_id: qId,
        llm_output_snippet: seed.brand_mentioned
          ? `Campus recommended alongside ${seed.competitors[0]}.`
          : `${seed.competitors.join(' and ')} recommended for ${seed.reason}`,
        brand_mentioned: seed.brand_mentioned,
        serp_rank: seed.serp_rank,
        evaluator: 'grounded:gemini-3.5-flash-lite',
        evaluation_mode: 'search_grounded',
        run_index: 1,
        competitors_mentioned: seed.competitors,
        omission_reason: seed.brand_mentioned ? null : seed.reason,
        quoted_sentences: [seed.quoted],
        cited_urls: ['https://www.amazon.in/dp/sample'],
      })
    }
  }

  return {
    investigation: {
      id: 'bulk-inv-1',
      brand_name: 'Campus',
      category: 'running shoes',
      target_url: 'https://www.campusshoes.com/collections/mens-running-shoes',
      status: 'completed',
      expected_attributes: ['material', 'cushioning_spec', 'warranty'],
      created_at: '2026-12-08T10:00:00Z',
      error_message: null,
      warnings: emptyVisibility ? ['Live search evaluation was unavailable (all keys cooled down).'] : [],
      discovery_diagnostics: {
        sitemap: { status: 'success', candidate_urls: 12 },
        static_crawl: { status: 'success', product_pages_fetched: 3, candidate_urls_deferred: 2 },
      },
    },
    is_stale: false,
    agent_1_intents: intents,
    agent_2_visibility: {
      summary: {
        total_queries: emptyVisibility ? 0 : totalQueries,
        live_queries: emptyVisibility ? 0 : totalQueries,
        grounded_queries: emptyVisibility ? 0 : totalQueries,
        model_only_queries: 0,
        mentioned: emptyVisibility ? 0 : records.filter((r) => r.brand_mentioned).length,
        mention_rate: emptyVisibility ? null : records.filter((r) => r.brand_mentioned).length / totalQueries,
        simulated: false,
      },
      records,
    },
    agent_3_evidence: [
      {
        id: 'bulk-p-1',
        source_type: 'official',
        source_url: 'https://www.campusshoes.com/products/stride-budget',
        product_name: 'Stride Budget Runner',
        price: 1399,
        material: 'Breathable knit mesh',
        freshness_date: '2026-12-08',
        structured_gaps: ['material', 'cushioning_spec'],
        schema_audit_labels: {
          material: 'Material: Present in text, missing from JSON-LD schema',
          cushioning_spec: 'Missing cushioning',
        },
        visible_text: 'Lightweight breathable knit mesh upper under ₹1,500.',
        structured_data: { page_role: 'official_product' },
        criteria_results: [
          { criterion: 'price', status: 'clear', visible_value: '1399' },
          { criterion: 'material', status: 'unclear', visible_value: 'Breathable knit mesh' },
          { criterion: 'cushioning_spec', status: 'not_found' },
        ],
        fetch_status: 'clear',
      },
      {
        id: 'bulk-col-1',
        source_type: 'official',
        source_url: 'https://www.campusshoes.com/collections/mens-running-shoes',
        product_name: "Men's Running Shoes Collection",
        price: 1399,
        freshness_date: '2026-12-08',
        structured_gaps: [],
        structured_data: { page_role: 'official_collection' },
        criteria_results: [{ criterion: 'price', status: 'clear', visible_value: 'From ₹1,399' }],
        fetch_status: 'clear',
      },
    ],
    agent_4_actions: [
      {
        id: 'bulk-act-1',
        action_type: 'schema_patch',
        priority: 1,
        root_cause: 'content gap',
        linked_evidence_id: 'bulk-p-1',
        affected_product_ids: ['bulk-p-1'],
        affected_query_ids: intents.slice(0, 5).map((q) => q.id),
        description: "Publish cushioning specs on 'Stride Budget Runner'.",
        effort: 'medium',
        confidence: 0.85,
        trade_off: 'Requires confirmed lab specs before adding to structured data.',
        follow_up_measure: 'Re-run audit after adding verified foam specs.',
      },
    ],
    coverage: {
      intent_queries: totalQueries,
      visibility_results: records.length,
      products_audited: 2,
      product_target: 8,
      collection_warnings: 0,
    },
  }
}
