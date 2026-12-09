import json
import uuid
from datetime import date
from decimal import Decimal

import httpx
import pytest
from defusedxml import DefusedXmlException
from pydantic import ValidationError

from app.agents.diagnostics import diagnose
from app.agents.evidence import (
    collect_official_evidence,
    discover_product_urls,
    extract_product,
    read_sitemap,
)
from app.agents.intent import discover_intent_profile, generate_intents
from app.agents.pricing import clean_inr_price
from app.agents.visibility import LiveGeminiEvaluator, select_stratified_queries
from app.config import Settings
from app.models import AIVisibilityRecord, EvidenceRecord, IntentQuery, IntentType
from app.schemas import InvestigationCreate
from app.services.brands import normalize_target_url, resolve_brand
from app.services.deadline import Deadline, DeadlineExceeded
from app.services.fetcher import FetchError, SafeFetcher


@pytest.mark.parametrize(
    "raw,expected",
    [
        ("₹ 2,999.00", "2999"), ("Rs.1499/-", "1499"), ("INR 1,23,456", "123456"),
        ("MRP: ₹999 (incl. of all taxes)", "999"), ("2999", "2999"), (2999.5, "2999.5"),
        ("UK 8 - ₹ 1,799 -40%", "1799"), ("₹2,999.", "2999"),
        ("₹2,999 ₹1,799", None), ("$129.99", None), ("USD 100", None), ("2.999,00", None),
        ("40% off", None), ("free", None), ("", None), (None, None), (0, None),
        (-5, None), (0.001, None), (float("nan"), None), (True, None), ("99999999", None),
    ],
)
def test_price_cleaning(raw, expected):
    assert clean_inr_price(raw) == (None if expected is None else Decimal(expected))


def test_intents_are_unbranded():
    assert all("campus" not in i.query_text.lower() for i in generate_intents("running shoes"))


def test_brand_product_paths():
    bata, campus = resolve_brand(" Bata  India "), resolve_brand("campus")
    assert bata.product_path.match("/in/bata-boots-for-men-500_0BA8011010220F.html")
    assert bata.product_path.match("/in/kids/shoes/x-500_2023_2511017.html")
    assert not bata.product_path.match("/in/about-us.html")
    assert campus.product_path.match("/products/abc")
    assert not campus.product_path.match("/pages/about-us")


def test_unknown_brand_gets_untrusted_dynamic_profile():
    brand = resolve_brand("  ACME   Sports ")
    assert brand.name == "Acme Sports"
    assert brand.origin == "https://www.acme-sports.com"
    assert brand.dynamic is True
    assert brand.allowed_hosts == ()
    assert brand.sells_in_inr is True


def test_resolve_brand_with_target_url_extracts_host_and_origin():
    brand = resolve_brand("Puma", "https://in.puma.com/shop")
    assert brand.name == "Puma"
    assert brand.origin == "https://in.puma.com"
    assert brand.allowed_hosts == ("in.puma.com",)
    assert brand.dynamic is False
    assert brand.product_path.match("/in/en/pd/velocity-nitro/377748")
    assert brand.product_path.match("/products/velocity-nitro")

    campus = resolve_brand("Campus", "https://campusshoes.com/collections/all")
    assert campus.origin == "https://campusshoes.com"
    assert "campusshoes.com" in campus.allowed_hosts
    assert "www.campusshoes.com" in campus.allowed_hosts


@pytest.mark.parametrize(
    "bad_url",
    [
        "http://in.puma.com/shop",
        "https://127.0.0.1/shop",
        "https://169.254.169.254/latest/meta-data",
        "https://localhost/shop",
        "https://user@in.puma.com/shop",
        "https://in.puma.com:8443/shop",
        "not-a-url",
    ],
)
def test_investigation_create_rejects_unsafe_target_urls(bad_url):
    with pytest.raises(ValidationError):
        InvestigationCreate(brand_name="Puma", category="running shoes", target_url=bad_url)


def test_investigation_create_normalises_target_url():
    empty = InvestigationCreate(brand_name="Puma", category="running shoes", target_url="   ")
    assert empty.target_url is None
    valid = InvestigationCreate(
        brand_name="Puma", category="running shoes", target_url="HTTPS://IN.PUMA.COM/shop#top"
    )
    assert valid.target_url == "https://in.puma.com/shop"
    cleaned = InvestigationCreate(
        brand_name="Puma",
        category="running shoes",
        target_url="https://in.puma.com/shop?srsltid=abc&utm_source=google&utm_medium=cpc&gclid=g1&fbclid=f1&size=9#frag",
    )
    assert cleaned.target_url == "https://in.puma.com/shop?size=9"


def test_audit_workload_timeouts_have_safe_upper_bounds():
    with pytest.raises(ValidationError):
        Settings(_env_file=None, pipeline_timeout_s=241)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, max_products=13)
    with pytest.raises(ValidationError):
        Settings(_env_file=None, http_read_timeout_s=16)


def test_evidence_gemini_category_filter_and_dual_layer_extraction(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    from app.agents import evidence as ev_mod

    seen_candidates = []

    def fake_select(candidates, category, limit, api_key):
        seen_candidates.extend(candidates)
        return candidates[:2]

    def fake_assess(contexts, category, api_key, warnings, expected_attributes=(), diagnostics=None):
        from dataclasses import replace

        warnings.append("Off-category product excluded (Sports Cap): " + contexts[1]["url"])
        rec = contexts[0]["record"]
        return [replace(rec, material="Engineered mesh", cushioning_spec="NITRO foam")]

    monkeypatch.setattr(ev_mod, "_select_category_urls_with_gemini", fake_select)
    monkeypatch.setattr(ev_mod, "_enrich_and_filter_with_gemini", fake_assess)

    sitemap = """<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://ok.example/products/shoe-1</loc></url>
      <url><loc>https://ok.example/products/cap-1</loc></url>
      <url><loc>https://ok.example/products/shoe-2</loc></url>
    </urlset>"""
    shoe_html = (
        '<html><head><script type="application/ld+json">'
        '{"@type":"Product","name":"Runner Pro","offers":{"price":"4999","priceCurrency":"INR"}}'
        '</script></head><body><p>Breathable engineered mesh with NITRO foam midsole.</p></body></html>'
    )
    cap_html = (
        '<html><head><script type="application/ld+json">'
        '{"@type":"Product","name":"Sports Cap","offers":{"price":"999","priceCurrency":"INR"}}'
        '</script></head></html>'
    )

    def handler(request):
        pages = {
            "/robots.txt": "User-agent: *\nSitemap: https://ok.example/sitemap.xml",
            "/sitemap.xml": sitemap,
            "/products/shoe-1": shoe_html,
            "/products/cap-1": cap_html,
        }
        return httpx.Response(200, text=pages[request.url.path]) if request.url.path in pages else httpx.Response(404)

    f = SafeFetcher(httpx.Client(transport=httpx.MockTransport(handler)), Settings(), ["ok.example"], Deadline(10))
    brand = resolve_brand("Ok", "https://ok.example")
    res = collect_official_evidence(
        f, brand, "running shoes", Settings(), target_url="https://ok.example",
        criteria=["material", "cushioning_spec"],
    )

    assert len(seen_candidates) == 3
    assert len(res.records) == 1
    rec = res.records[0]
    assert rec.product_name == "Runner Pro"
    assert rec.material == "Engineered mesh"
    assert rec.cushioning_spec == "NITRO foam"
    assert "material" in rec.structured_gaps
    assert "cushioning_spec" in rec.structured_gaps
    assert any("Off-category product excluded" in w for w in res.warnings)


def test_dynamic_intent_and_attribute_discovery_for_any_category(monkeypatch):
    from app.agents import intent as intent_mod
    prompts = []

    class FakeModels:
        def generate_content(self, model, contents, config):
            prompts.append(contents)
            queries = [
                {"query_text": f"query {pillar} {i}", "intent_type": pillar}
                for pillar in ["performance", "battery_life", "display_quality", "price_value", "comparison"]
                for i in range(9)
            ]
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "intent_pillars": ["performance", "battery_life", "display_quality", "price_value", "comparison"],
                            "expected_attributes": ["processor", "ram", "battery_life", "display_size"],
                            "queries": queries,
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(intent_mod.genai, "Client", FakeClient)

    profile = discover_intent_profile(
        "gaming laptops",
        brand_name="Acme",
        catalog_context={"known_specs": ["battery life", "screen size"]},
    )
    assert len(profile.intent_pillars) == 5
    assert profile.expected_attributes == ["processor", "ram", "battery_life", "display_size"]
    assert len(profile.queries) == 15
    assert all(
        sum(q.intent_type == pillar for q in profile.queries) == 3
        for pillar in profile.intent_pillars
    )
    assert all(q.intent_type in profile.intent_pillars for q in profile.queries)
    assert "Acme" in prompts[0]
    assert "battery life" in prompts[0]
    assert all("acme" not in q.query_text.lower() for q in profile.queries)


def test_evidence_robots_blocked_stops_cleanly_without_search_grounding(monkeypatch):
    def blocked_handler(request):
        return httpx.Response(403)

    settings = Settings()
    fetcher = SafeFetcher(
        httpx.Client(transport=httpx.MockTransport(blocked_handler)),
        settings,
        ["sony.example"],
        Deadline(10),
    )
    brand = resolve_brand("Sony", "https://sony.example")
    warnings = []
    diagnostics = {}
    urls = discover_product_urls(
        fetcher, brand, "wireless headphones", settings, warnings, diagnostics=diagnostics
    )

    assert urls == []
    assert any("robots.txt unavailable" in w for w in warnings)
    assert diagnostics["search_grounding"]["status"] == "disabled"


def test_grounding_helper_resolves_vertex_redirect_and_strips_tracking(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    from app.agents import evidence as ev_mod

    class FakeModels:
        def generate_content(self, model, contents, config):
            chunks = [
                type(
                    "Chunk",
                    (),
                    {
                        "web": type(
                            "Web",
                            (),
                            {
                                "uri": "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AUZIYQ_BATA",
                                "title": "bata.com",
                            },
                        )()
                    },
                )(),
                type(
                    "Chunk",
                    (),
                    {
                        "web": type(
                            "Web",
                            (),
                            {
                                "uri": "https://vertexaisearch.cloud.google.com/grounding-api-redirect/EVIL_SSRF",
                                "title": "evil.example",
                            },
                        )()
                    },
                )(),
            ]
            cand = type(
                "Candidate",
                (),
                {"grounding_metadata": type("Meta", (), {"grounding_chunks": chunks})()},
            )()
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "product_urls": [
                                "https://www.bata.com/in/power-runner-500_01.html?gad_source=1&gclid=g1&irclickid=ir1"
                            ]
                        }
                    ),
                    "candidates": [cand],
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(ev_mod.genai, "Client", FakeClient)
    monkeypatch.setattr(
        ev_mod,
        "_select_category_urls_with_gemini",
        lambda candidates, category, limit, key: candidates[:limit],
    )

    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "vertexaisearch.cloud.google.com":
            if request.url.path.endswith("AUZIYQ_BATA"):
                return httpx.Response(
                    302,
                    headers={
                        "location": "https://www.bata.com/in/floatz-clog-500_02.html?utm_medium=cpc&srsltid=s1"
                    },
                )
            return httpx.Response(302, headers={"location": "https://127.0.0.1/admin"})
        return httpx.Response(403)

    settings = Settings()
    brand = resolve_brand("Bata")
    fetcher = SafeFetcher(
        httpx.Client(transport=httpx.MockTransport(handler)),
        settings,
        brand.allowed_hosts,
        Deadline(10),
    )

    urls = ev_mod._discover_via_search_grounding("bata.com", "running shoes", fetcher, "test-key", limit=10)
    assert urls == [
        "https://www.bata.com/in/power-runner-500_01.html",
        "https://www.bata.com/in/floatz-clog-500_02.html",
    ]


def test_normalize_target_url_strips_all_supported_tracking_params():
    url = "https://shop.example/shoes?color=blue&utm_source=x&srsltid=a&gad_source=1&gad_campaignid=2&gbraid=3&gclid=4&irclickid=5&sharedid=6&irpid=7&irgwc=8&afsrc=9&fbclid=10&msclkid=11#details"
    assert normalize_target_url(url) == "https://shop.example/shoes?color=blue"


def test_collection_expands_to_category_filtered_pdp(monkeypatch):
    from app.agents import evidence as ev_mod

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    collection = "https://in.puma.com/c/running-shoes"
    pdp = "https://in.puma.com/in/en/pd/velocity-nitro-running-shoes/377748"
    filtered = []
    def select(urls, category, limit, api_key):
        filtered.append((list(urls), category))
        return [url for url in urls if url == pdp]
    monkeypatch.setattr(ev_mod, "_select_category_urls_with_gemini", select)

    def handler(request):
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /")
        if request.url.path == "/c/running-shoes":
            return httpx.Response(200, text=f'<html><a href="{pdp}">Velocity Nitro</a></html>')
        return httpx.Response(404)

    settings = Settings()
    brand = resolve_brand("Puma", "https://in.puma.com")
    fetcher = SafeFetcher(httpx.Client(transport=httpx.MockTransport(handler)), settings, brand.allowed_hosts, Deadline(10))
    urls = discover_product_urls(fetcher, brand, "running shoes", settings, [], target_url=collection)
    assert urls == [pdp]
    assert filtered and pdp in filtered[-1][0]


def test_collect_uses_playwright_fallback_after_403_waf_on_pdp(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    from app.agents import evidence as ev_mod

    pdp_url = "https://www.bata.com/in/power-runner-500_01.html"
    monkeypatch.setattr(
        ev_mod,
        "_select_category_urls_with_gemini",
        lambda candidates, category, limit, key: candidates[:limit],
    )
    monkeypatch.setattr(
        ev_mod,
        "_enrich_and_filter_with_gemini",
        lambda ctxs, cat, k, w, expected_attributes=(), diagnostics=None: [c["record"] for c in ctxs],
    )

    def waf_403(request: httpx.Request) -> httpx.Response:
        if request.url.path == "/robots.txt":
            return httpx.Response(200, text="User-agent: *\nAllow: /")
        return httpx.Response(403)

    settings = Settings()
    brand = resolve_brand("Bata")
    fetcher = SafeFetcher(
        httpx.Client(transport=httpx.MockTransport(waf_403)),
        settings,
        brand.allowed_hosts,
        Deadline(10),
    )
    rendered_html = (
        b'<html><head><script type="application/ld+json">'
        b'{"@type":"Product","name":"Bata Power Runner","offers":{"price":"1999","priceCurrency":"INR"}}'
        b"</script></head></html>"
    )
    monkeypatch.setattr(fetcher, "get_rendered", lambda u: (u, rendered_html))

    res = collect_official_evidence(fetcher, brand, "running shoes", settings, extra_urls=[pdp_url])
    assert [r.product_name for r in res.records] == ["Bata Power Runner"]
    assert res.records[0].price == Decimal("1999.00")


def test_universal_dom_classifier_accepts_og_product_plus_price_and_atc():
    pdp_html = b"""
    <html>
      <head>
        <meta property="og:type" content="product" />
        <meta property="og:title" content="Sony WH-1000XM5 Headphones" />
      </head>
      <body>
        <h1>Sony WH-1000XM5 Headphones</h1>
        <span class="sale-price">Rs. 29,990</span>
        <button type="button">Add to Cart</button>
      </body>
    </html>
    """
    non_pdp_html = b"""
    <html>
      <head><meta property="og:type" content="website" /><title>Our Story</title></head>
      <body><h1>About Us</h1><p>Welcome to our brand.</p></body>
    </html>
    """
    brand = resolve_brand("Sony", "https://sony.example")
    rec = extract_product(
        "https://sony.example/item/xm5",
        pdp_html,
        brand,
        expected_attributes=["battery_life", "noise_cancellation"],
    )
    assert rec is not None
    assert rec.product_name == "Sony WH-1000XM5 Headphones"
    assert rec.price == Decimal("29990.00")
    assert "battery_life" in rec.structured_gaps
    assert "noise_cancellation" in rec.structured_gaps
    assert extract_product("https://sony.example/about", non_pdp_html, brand) is None


def test_evidence_crawls_target_collection_and_extracts_hydration_json(monkeypatch):
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    target_url = "https://www.woodlandworldwide.com/collections/men/boots"
    product_url = "https://www.woodlandworldwide.com/products/mens-leather-boot"
    collection_html = """<html><script id="__NEXT_DATA__" type="application/json">
    {"props":{"pageProps":{"products":[{"id":"boot-1","title":"Men's Leather Boot",
    "handle":"mens-leather-boot","description":"Full-grain leather upper with EVA foam midsole.",
    "variants":[{"price":{"amount":"4999","currencyCode":"INR"}}]}]}}}
    </script></html>"""
    product_html = """<html><script type="application/json">
    {"props":{"pageProps":{"product":{"id":"boot-1","title":"Woodland Men's Leather Boot",
    "handle":"mens-leather-boot","description":"Full-grain leather upper with EVA foam midsole.",
    "variants":[{"price":{"amount":"4999","currencyCode":"INR"}}]}}}}
    </script></html>"""
    requests = []

    def handler(request):
        requests.append(request.url.path)
        pages = {
            "/robots.txt": "User-agent: *",
            "/collections/men/boots": collection_html,
            "/products/mens-leather-boot": product_html,
        }
        return (
            httpx.Response(200, text=pages[request.url.path])
            if request.url.path in pages
            else httpx.Response(404)
        )

    settings = Settings()
    brand = resolve_brand("Woodland", target_url)
    fetcher = SafeFetcher(
        httpx.Client(transport=httpx.MockTransport(handler)),
        settings,
        brand.allowed_hosts,
        Deadline(10),
    )

    result = collect_official_evidence(
        fetcher, brand, "boots", settings, target_url=target_url
    )

    assert requests.index("/collections/men/boots") < requests.index(
        "/products/mens-leather-boot"
    )
    assert "/sitemap.xml" in requests
    assert len(result.records) == 1
    record = result.records[0]
    assert record.source_url == product_url
    assert record.product_name == "Woodland Men's Leather Boot"
    assert record.price == Decimal("4999")
    assert record.material == "full-grain leather"
    assert record.cushioning_spec == "eva foam"


def test_evidence_gemini_assessment_prompt_gates_by_category(monkeypatch):
    from app.agents import evidence as ev_mod

    prompts = []

    class FakeModels:
        def generate_content(self, model, contents, config):
            prompts.append(contents)
            return type("Response", (), {"text": '{"products": []}'})()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(ev_mod.genai, "Client", FakeClient)
    ev_mod._enrich_and_filter_with_gemini(
        [],
        "wireless headphones",
        "test-key",
        [],
        expected_attributes=["battery_life", "noise_cancellation"],
    )

    prompt = prompts[0]
    assert "is_valid_category" in prompt
    assert "wireless headphones" in prompt
    assert "battery_life" in prompt


def test_category_evidence_matching_normalizes_punctuation_and_case(monkeypatch):
    from app.agents import evidence as ev_mod

    record = ev_mod.ProductEvidence(
        source_url="https://shop.example/products/trail-shoe",
        product_name="Trail Shoe", price=None, material=None, cushioning_spec=None,
        freshness_date=date.today(), structured_gaps=[],
    )

    class FakeModels:
        def generate_content(self, model, contents, config):
            return type("Response", (), {"text": json.dumps({"products": [{
                "index": 0, "is_valid_category": True,
                "category_evidence": "RUNNING-SHOES, breathable mesh!", "specs": [],
            }]})})()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(ev_mod.genai, "Client", FakeClient)
    diagnostics = {}
    kept = ev_mod._enrich_and_filter_with_gemini(
        [{"url": record.source_url, "title": "Trail Shoe", "jsonld": "",
          "visible_text": "Running shoes: breathable mesh.", "visible_specs": {}, "record": record}],
        "running shoes", "offline-test-key", [], diagnostics=diagnostics,
    )
    assert [item.product_name for item in kept] == ["Trail Shoe"]
    assert diagnostics["category_filter"]["verified"] == 1


def test_evidence_rejects_off_category_item_via_gemini_gate(monkeypatch):
    from app.agents import evidence as ev_mod

    sitemap = """<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://in.puma.com/in/en/pd/puma-running-cap/023148</loc></url>
      <url><loc>https://in.puma.com/in/en/pd/velocity-nitro-sports-shoes/377748</loc></url>
    </urlset>"""
    cap_html = '<html><head><script type="application/ld+json">{"@type":"Product","name":"PUMA Running Cap","offers":{"price":"999","priceCurrency":"INR"}}</script></head></html>'
    shoe_html = '<html><head><script type="application/ld+json">{"@type":"Product","name":"PUMA Velocity Sports Shoes","offers":{"price":"8999","priceCurrency":"INR"}}</script></head><body><h1>PUMA Velocity Sports Shoes</h1><p>Material: Mesh. NITRO foam midsole.</p></body></html>'

    def handler(request):
        pages = {
            "/robots.txt": "User-agent: *\nSitemap: https://in.puma.com/sitemap.xml",
            "/sitemap.xml": sitemap,
            "/in/en/pd/puma-running-cap/023148": cap_html,
            "/in/en/pd/velocity-nitro-sports-shoes/377748": shoe_html,
        }
        return httpx.Response(200, text=pages[request.url.path]) if request.url.path in pages else httpx.Response(404)

    settings = Settings()
    brand = resolve_brand("Puma", "https://in.puma.com/shop")
    client = httpx.Client(transport=httpx.MockTransport(handler))

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(ev_mod, "_select_category_urls_with_gemini", lambda c, cat, lim, k: c[:lim])

    class FakeModels:
        def generate_content(self, model, contents, config):
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "products": [
                                {"index": 0, "is_valid_category": False, "specs": []},
                                {
                                    "index": 1,
                                    "is_valid_category": True,
                                    "category_evidence": "PUMA Velocity Sports Shoes",
                                    "specs": [
                                        {"attribute": "material", "value": "Mesh"},
                                        {"attribute": "cushioning_spec", "value": "NITRO foam"},
                                    ],
                                },
                            ]
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(ev_mod.genai, "Client", FakeClient)
    f1 = SafeFetcher(client, settings, brand.allowed_hosts, Deadline(10))
    res1 = collect_official_evidence(
        f1, brand, "sports shoes", settings, target_url="https://in.puma.com/shop",
        criteria=["material", "cushioning_spec"],
    )
    assert [r.product_name for r in res1.records] == ["PUMA Velocity Sports Shoes"]
    assert res1.records[0].material == "Mesh"
    assert res1.records[0].cushioning_spec == "NITRO foam"
    assert res1.records[0].schema_audit_labels["material"] == (
        "Material: Present in text, missing from JSON-LD schema"
    )
    assert any("PUMA Running Cap" in w for w in res1.warnings)


def test_local_category_gate_excludes_unverified_products():
    from app.agents.evidence import _locally_matches_category

    assert _locally_matches_category(
        "running shoes", "PUMA Velocity Nitro Running Shoe",
        "https://in.puma.com/in/en/pd/velocity-nitro-running-shoe/123",
    )
    assert not _locally_matches_category(
        "running shoes", "CRISTY Black Women's Casual Shoes",
        "https://www.campusshoes.com/products/cristy-black-womens-casual-shoes",
    )
    # Broad umbrella categories match valid product subcategories
    assert _locally_matches_category(
        "footwear", "Campus City-Ride Running Shoes",
        "https://www.campusshoes.com/products/city-ride-running-shoes",
    )
    assert _locally_matches_category(
        "footwear", "Campus OG-01 Men's Sneakers",
        "https://www.campusshoes.com/products/og-01-mens-sneakers",
    )
    assert _locally_matches_category(
        "electronics", "boAt Airdopes 141 Wireless Earbuds",
        "https://www.boat-lifestyle.com/products/airdopes-141",
    )
    assert not _locally_matches_category(
        "electronics", "Campus City-Ride Running Shoes",
        "https://www.campusshoes.com/products/city-ride-running-shoes",
    )


def test_discover_expands_shop_links_and_sets_audit_labels(monkeypatch):
    from app.agents import evidence as ev_mod

    sitemap = """<?xml version="1.0"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://in.puma.com/in/en/pd/puma-running-cap/023148</loc></url>
    </urlset>"""
    shop_html = (
        '<html><body><a href="https://in.puma.com/in/en/pd/velocity-nitro-sports-shoes/377748">'
        "PUMA Velocity Sports Shoes</a></body></html>"
    )
    shoe_html = (
        '<html><head><script type="application/ld+json">'
        '{"@type":"Product","name":"PUMA Velocity Sports Shoes","offers":{"price":"8999","priceCurrency":"INR"}}'
        '</script></head><body><h1>PUMA Velocity Sports Shoes</h1><p>Material: Engineered mesh.</p></body></html>'
    )

    def handler(request):
        pages = {
            "/robots.txt": "User-agent: *\nSitemap: https://in.puma.com/sitemap.xml",
            "/shop": shop_html,
            "/sitemap.xml": sitemap,
            "/in/en/pd/velocity-nitro-sports-shoes/377748": shoe_html,
        }
        return httpx.Response(200, text=pages[request.url.path]) if request.url.path in pages else httpx.Response(404)

    monkeypatch.setenv("GEMINI_API_KEY", "test-key")
    monkeypatch.setattr(
        ev_mod,
        "_select_category_urls_with_gemini",
        lambda candidates, category, limit, api_key: [
            u for u in candidates if "velocity-nitro-sports-shoes" in u
        ][:limit],
    )

    class FakeModels:
        def generate_content(self, model, contents, config):
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "products": [
                                {
                                    "index": 0,
                                    "is_valid_category": True,
                                    "category_evidence": "PUMA Velocity Sports Shoes",
                                    "specs": [{"attribute": "material", "value": "Engineered mesh"}],
                                }
                            ]
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(ev_mod.genai, "Client", FakeClient)
    settings = Settings()
    brand = resolve_brand("Puma", "https://in.puma.com/shop")
    fetcher = SafeFetcher(httpx.Client(transport=httpx.MockTransport(handler)), settings, brand.allowed_hosts, Deadline(10))

    res = collect_official_evidence(
        fetcher, brand, "sports shoes", settings, target_url="https://in.puma.com/shop",
        criteria=["material", "cushioning_spec"],
    )
    assert [r.product_name for r in res.records] == ["PUMA Velocity Sports Shoes"]
    assert res.records[0].schema_audit_labels["material"] == (
        "Material: Present in text, missing from JSON-LD schema"
    )
    assert res.records[0].schema_audit_labels["cushioning_spec"] == "Missing cushioning"


def test_live_gemini_evaluator_retries_and_spaces_five_query_batches(monkeypatch):
    from app.agents import visibility as visibility_mod

    sleep_calls = []
    monkeypatch.setattr(visibility_mod.time, "sleep", lambda s: sleep_calls.append(s))

    attempts = {"count": 0}

    class FakeModels:
        def __init__(self, api_key):
            self.api_key = api_key

        def generate_content(self, model, contents, config):
            attempts["count"] += 1
            if self.api_key == "key-1":
                raise RuntimeError("429 RESOURCE_EXHAUSTED: free tier quota exceeded")
            if attempts["count"] == 2:
                raise RuntimeError("503 UNAVAILABLE: service overloaded")
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "results": [
                                {
                                    "index": i,
                                    "recommended_brands": ["Nike"],
                                    "recommendation_snippet": "Nike leads.",
                                    "attribute_drivers": "Mesh upper.",
                                }
                                for i in range(6)
                            ]
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels(api_key)

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(
        api_keys=["key-1", "key-2"], category="running shoes", runs_per_mode=1, max_workers=1
    )
    assert LiveGeminiEvaluator(api_key="test-key")._max_workers == 4

    queries_6 = [
        IntentQuery(id=uuid.uuid4(), query_text=f"q-{i}", intent_type="discovery")
        for i in range(6)
    ]
    results = evaluator.evaluate_batch("Campus", queries_6, Deadline(10))
    assert len(results) == 6
    assert attempts["count"] == 4
    assert sleep_calls == [1.0]


def test_gemini_response_text_ignores_non_text_parts(monkeypatch):
    from app.agents import visibility as visibility_mod

    expected = {"results": []}

    class FakeModels:
        def generate_content(self, model, contents, config):
            part = type("TextPart", (), {"text": json.dumps(expected)})()
            signature = type("SignaturePart", (), {"thought_signature": "opaque"})()
            content = type("Content", (), {"parts": [part, signature]})()
            candidate = type("Candidate", (), {"content": content})()

            class Response:
                candidates = [candidate]

                @property
                def text(self):
                    pytest.fail("response.text should not read non-text parts")

            return Response()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(api_key="test-key")

    payload, cited_urls = evaluator._generate_grounded_json(
        "prompt", visibility_mod._BatchVisibilityResponse, use_search=False
    )

    assert payload == expected
    assert cited_urls == []


def test_live_gemini_evaluator_stops_retries_after_service_unavailable(monkeypatch):
    from app.agents import visibility as visibility_mod

    attempts = {"count": 0}
    monkeypatch.setattr(visibility_mod.time, "sleep", lambda _: None)

    class FakeModels:
        def generate_content(self, model, contents, config):
            attempts["count"] += 1
            if attempts["count"] > 1:
                raise RuntimeError("503 UNAVAILABLE: service overloaded")
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "results": [
                                {
                                    "index": 0,
                                    "recommended_brands": ["Campus"],
                                    "recommendation_snippet": "Campus is recommended.",
                                    "attribute_drivers": "Comfort.",
                                }
                            ]
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(api_key="test-key", runs_per_mode=2, max_workers=1)
    query = IntentQuery(id=uuid.uuid4(), query_text="running shoes", intent_type="comfort")

    results = evaluator.evaluate_batch("Campus", [query], Deadline(10))

    assert len(results) == 1
    assert results[0][1].evaluator.startswith("ai_recommendations:")
    assert evaluator.has_incomplete_results is True
    assert attempts["count"] == 4


def test_diagnostics_tailors_recommendations_per_product_without_aggregation():
    q = IntentQuery(id=uuid.uuid4(), query_text="best leather hiking boots", intent_type="durability")
    v = AIVisibilityRecord(
        query_id=q.id,
        brand_mentioned=False,
        evaluator="gemini-2.5-flash",
        llm_output_snippet="Search-grounded result omitted the target brand.",
        competitors_mentioned=["Woodland"],
        omission_reason="Full-grain leather upper.",
        cited_urls=["https://example.com/woodland-boot"],
    )
    prod_a = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="Trail Boot A",
        source_url="https://ok.example/p/boot-a",
        price=Decimal("3999.00"),
        material="Full-grain leather",
        structured_gaps=["material"],
        extracted_specs={"material": "Full-grain leather"},
    )
    prod_b = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="Trail Boot B",
        source_url="https://ok.example/p/boot-b",
        price=Decimal("4499.00"),
        structured_gaps=["outsole_grip"],
        extracted_specs={},
    )
    actions = diagnose([q], [v], [prod_a, prod_b], category="hiking boots")
    by_prod = {a.linked_evidence_id: a for a in actions}
    assert 'material="Full-grain leather"' in by_prod[prod_a.id].description
    assert "outsole_grip" not in by_prod[prod_a.id].description
    assert "outsole_grip" in by_prod[prod_b.id].description
    assert "Full-grain leather" not in by_prod[prod_b.id].description


def test_live_gemini_evaluator_stratified_without_fabricating_visibility(monkeypatch):
    monkeypatch.setattr("app.agents.visibility.configured_gemini_api_keys", lambda *a, **kw: [])
    fallback_eval = LiveGeminiEvaluator(api_keys=[])
    assert fallback_eval.name == "unavailable"
    assert fallback_eval.evaluate("Campus", "running shoes") is None

    queries = [
        IntentQuery(id=uuid.uuid4(), query_text=f"q-{kind.value}-{i}", intent_type=kind)
        for kind in IntentType
        for i in range(4)
    ]
    assert len(select_stratified_queries(queries, per_intent=2, total_limit=12)) == 12

    live = LiveGeminiEvaluator(api_key="test-key")
    monkeypatch.setattr(
        live,
        "_call_gemini",
        lambda q: {
            "recommended_brands": ["Nike", "Puma", "Asics"],
            "recommendation_snippet": "Nike Pegasus and Puma Velocity lead for cushioning.",
            "attribute_drivers": "Nitrogen-infused foam cushioning and breathable mesh under INR 10,000.",
        },
    )
    results = live.evaluate_batch("Campus", queries, Deadline(10))
    assert len(results) == len(queries)
    _, first_ev = results[0]
    assert first_ev.brand_mentioned is False
    assert first_ev.competitors_mentioned == ["Nike", "Puma", "Asics"]
    assert "cushioning" in first_ev.omission_reason


def test_live_gemini_evaluator_uses_google_search_and_batches_all_15_queries(monkeypatch):
    from app.agents import visibility as visibility_mod

    captured_configs = []
    captured_contents = []

    class FakeModels:
        def generate_content(self, model, contents, config):
            captured_configs.append(config)
            captured_contents.append(contents)
            chunk = type(
                "Chunk",
                (),
                {"web": type("Web", (), {"uri": "https://www.amazon.in/dp/B09XS7JWHH"})()},
            )()
            cand = type(
                "Candidate",
                (),
                {"grounding_metadata": type("Meta", (), {"grounding_chunks": [chunk]})()},
            )()
            if config.response_schema is visibility_mod._LiveVisibilityResponse:
                text = json.dumps(
                    {
                        "recommended_brands": ["Campus"],
                        "recommendation_snippet": "Campus offers running shoes.",
                        "attribute_drivers": "EVA midsole.",
                    }
                )
            else:
                batch = [
                    {
                        "index": i,
                        "recommended_brands": ["Sony", "Bose"],
                        "recommendation_snippet": "Sony WH-1000XM5 leads in ANC.",
                        "attribute_drivers": "30-hour battery life and ANC published in schema.",
                    }
                    for i in range(9)
                ]
                text = json.dumps({"results": batch})
            return type("Response", (), {"text": text, "candidates": [cand]})()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(
        api_key="test-key",
        category="wireless headphones",
        expected_attributes=["battery_life", "noise_cancellation"],
    )

    payload = evaluator._call_gemini("best wireless headphones in India")
    assert payload["recommended_brands"] == ["Campus"]
    assert payload["_cited_urls"] == ["https://www.amazon.in/dp/B09XS7JWHH"]
    assert all(not cfg.tools for cfg in captured_configs)

    queries_15 = [
        IntentQuery(id=uuid.uuid4(), query_text=f"q-{pillar}-{i}", intent_type=pillar)
        for pillar in ["discovery", "price_value", "battery_life", "use_case", "comparison"]
        for i in range(3)
    ]
    results = evaluator.evaluate_batch("SoundCore", queries_15, Deadline(10))
    # 15 queries x 3 ai_recommendations runs = 45 observations (3 chunks of 5 x 3 runs = 9 batch prompts).
    assert len(results) == 45
    batch_prompts = captured_contents[1:]
    assert len(batch_prompts) == 9
    assert all(
        len(prompt.split("Queries:\n", 1)[1].splitlines()) == 5
        for prompt in batch_prompts
    )
    assert all(ev.evaluation_mode == "ai_recommendations" for _, ev in results)
    assert all(ev.cited_urls == ["https://www.amazon.in/dp/B09XS7JWHH"] for _, ev in results)


def test_gemini_model_default_and_environment_override(monkeypatch):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEO_GEMINI_MODEL", raising=False)
    assert Settings(_env_file=None).gemini_model == "gemini-3.5-flash-lite"

    monkeypatch.setenv("GEMINI_MODEL", "gemini-test-override")
    assert Settings(_env_file=None).gemini_model == "gemini-test-override"
    evaluator = LiveGeminiEvaluator(api_key="test-key")
    assert evaluator.model_name == "gemini-test-override"


def test_key_429_cooldown_fails_over_without_grounding_tools(monkeypatch):
    from app.agents import visibility as visibility_mod

    requests = []

    class FakeModels:
        def __init__(self, api_key):
            self.api_key = api_key

        def generate_content(self, model, contents, config):
            requests.append((self.api_key, model, contents, config))
            if self.api_key == "quota-key":
                raise RuntimeError("429 RESOURCE_EXHAUSTED: free tier quota exhausted")
            return type(
                "Response",
                (),
                {
                    "text": json.dumps(
                        {
                            "results": [
                                {
                                    "index": index,
                                    "recommended_brands": ["Campus", "Puma"],
                                    "recommendation_snippet": "Campus and Puma are recommended.",
                                    "attribute_drivers": "Comfort and value.",
                                }
                                for index in range(5)
                            ]
                        }
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels(api_key)

    monkeypatch.setenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(
        api_keys=["quota-key", "healthy-key"], category="running shoes", runs_per_mode=2
    )
    queries = [
        IntentQuery(id=uuid.uuid4(), query_text=f"running shoes query {i}", intent_type="comfort")
        for i in range(5)
    ]

    results = evaluator.evaluate_batch("Campus", queries, Deadline(10))

    assert len(requests) == 3
    assert [r[0] for r in requests] == ["quota-key", "healthy-key", "healthy-key"]
    assert all(not r[3].tools for r in requests)
    assert len(results) == 10
    assert all(result.evaluator.startswith("ai_recommendations:") for _, result in results)
    assert all(result.evaluation_mode == "ai_recommendations" for _, result in results)


def test_rotates_gemini_keys_before_using_model_only_fallback(monkeypatch):
    from app.agents import visibility as visibility_mod

    calls = []

    class FakeModels:
        def __init__(self, api_key):
            self.api_key = api_key

        def generate_content(self, model, contents, config):
            calls.append((self.api_key, bool(config.tools)))
            if self.api_key == "quota-key":
                raise RuntimeError("429 RESOURCE_EXHAUSTED")
            return type(
                "Response",
                (),
                {
                    "text": json.dumps({
                        "results": [
                            {
                                "index": index,
                                "recommended_brands": ["Campus"],
                                "recommendation_snippet": "Campus is recommended.",
                                "attribute_drivers": "Comfort and value.",
                            }
                            for index in range(5)
                        ]
                    })
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels(api_key)

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(api_keys=["quota-key", "backup-key"], category="running shoes")
    queries = [
        IntentQuery(id=uuid.uuid4(), query_text=f"running query {i}", intent_type="comfort")
        for i in range(5)
    ]

    by_index, _ = evaluator._call_gemini_batch(queries, Deadline(10))

    assert calls == [("quota-key", False), ("backup-key", False)]
    assert evaluator._last_batch_grounded is False
    assert len(by_index) == 5


def test_configured_gemini_keys_are_parsed_and_deduplicated(monkeypatch):
    from app.config import configured_gemini_api_keys

    monkeypatch.setenv("GEMINI_API_KEYS", "first-key, second-key;first-key")
    monkeypatch.setenv("GEMINI_API_KEY", "legacy-key")

    assert configured_gemini_api_keys(Settings(_env_file=None)) == [
        "first-key", "second-key", "legacy-key"
    ]


def test_live_gemini_evaluator_uses_declared_response_schema(monkeypatch):
    from app.agents import visibility as visibility_mod

    captured = {}

    class FakeModels:
        def generate_content(self, model, contents, config):
            captured["model"] = model
            captured["schema"] = config.response_schema
            captured["tools"] = config.tools
            return type(
                "Response",
                (),
                {
                    "text": (
                        '{"recommended_brands":["Campus"],'
                        '"recommendation_snippet":"Campus has running shoes.",'
                        '"attribute_drivers":"Cushioning and value."}'
                    )
                },
            )()

    class FakeClient:
        def __init__(self, api_key):
            self.models = FakeModels()

    monkeypatch.setattr(visibility_mod.genai, "Client", FakeClient)
    evaluator = LiveGeminiEvaluator(api_key="test-key")

    payload = evaluator._call_gemini("cushioned running shoes")

    assert captured["model"] == "gemini-3.5-flash-lite"
    assert captured["schema"] is visibility_mod._LiveVisibilityResponse
    assert not captured["tools"]
    assert payload["recommended_brands"] == ["Campus"]


def test_diagnostics_competitor_summary_and_valid_jsonld_patch():
    q = IntentQuery(id=uuid.uuid4(), query_text="cushioned running shoes", intent_type=IntentType.COMFORT)
    v = AIVisibilityRecord(
        query_id=q.id,
        brand_mentioned=False,
        evaluator="grounded:gemini-2.5-flash-lite",
        llm_output_snippet="Search-grounded answer recommends Nike and Asics.",
        competitors_mentioned=["Nike", "Asics"],
        omission_reason="GEL and ZoomX foam cushioning drove recommendations.",
        cited_urls=["https://example.com/nike", "https://example.com/asics"],
    )
    ev = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="City-Ride",
        source_url="https://www.campusshoes.com/products/city-ride",
        price=Decimal("1999.00"),
        material="Breathable mesh",
        cushioning_spec="Memory foam insole",
        structured_gaps=["material", "cushioning_spec"],
    )
    actions = diagnose([q], [v], [ev])
    assert len(actions) == 1
    assert "Nike, Asics" in actions[0].competitor_gap_summary
    assert "material, cushioning_spec" in actions[0].competitor_gap_summary
    patch = json.loads(actions[0].jsonld_patch)
    assert patch["@type"] == "Product"
    assert patch["material"] == "Breathable mesh"
    assert patch["additionalProperty"][0]["@type"] == "PropertyValue"
    assert patch["additionalProperty"][0]["value"] == "Memory foam insole"


def test_diagnostics_keeps_grounded_competitors_when_answer_has_no_citations():
    q = IntentQuery(id=uuid.uuid4(), query_text="cushioned running shoes", intent_type=IntentType.COMFORT)
    v = AIVisibilityRecord(
        query_id=q.id,
        brand_mentioned=False,
        evaluator="grounded:gemini-3.5-flash-lite",
        llm_output_snippet="Search-grounded answer recommends Nike and Asics.",
        competitors_mentioned=["Nike", "Asics"],
        omission_reason="Published cushioning details influenced the answer.",
        cited_urls=[],
    )
    ev = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="City-Ride",
        source_url="https://www.campusshoes.com/products/city-ride",
        structured_gaps=["cushioning_spec"],
    )

    [action] = diagnose([q], [v], [ev])

    assert "evaluated answers also named competitors (Nike, Asics)" in action.competitor_gap_summary
    assert "Published cushioning details influenced the answer" in action.competitor_gap_summary
    assert "[Cited:" not in action.competitor_gap_summary


def test_model_only_visibility_is_used_with_explicit_preview_provenance():
    q = IntentQuery(id=uuid.uuid4(), query_text="cushioning technology for running shoes", intent_type="comfort")
    result = AIVisibilityRecord(
        query_id=q.id,
        brand_mentioned=False,
        evaluator="model_only:gemini-2.5-flash-lite",
        llm_output_snippet="Model-only answer names Nike and Asics.",
        competitors_mentioned=["Nike", "Asics"],
        omission_reason="Unverified cushioning details.",
    )
    product = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="Trail Runner",
        source_url="https://shop.example/products/trail-runner",
        price=Decimal("3999.00"),
        structured_gaps=["cushioning_technology"],
    )

    [action] = diagnose([q], [result], [product])

    assert "AI recommendation omission" in action.description
    assert "cushioning technology for running shoes" in action.competitor_gap_summary
    assert "Nike" in action.competitor_gap_summary
    assert "Asics" in action.competitor_gap_summary
    assert "AI recommendation omission" in action.competitor_gap_summary


def test_diagnostics_consolidates_shared_gaps_and_reports_catalog_limit(monkeypatch):
    monkeypatch.setenv("GEMINI_API_KEY", "")
    monkeypatch.setenv("GEMINI_API_KEYS", "")
    from app.agents.diagnostics import diagnose

    products = [
        EvidenceRecord(id=uuid.uuid4(), source_type="official", product_name=name,
            source_url=f"https://shop.example/products/{idx}", price=Decimal("2999"),
            structured_gaps=["material", "warranty"],
            schema_audit_labels={"material": "Material: Present in text, missing from JSON-LD schema", "warranty": "Missing warranty"},
            extracted_specs={"material": "mesh"})
        for idx, name in enumerate(("Runner A", "Runner B"))
    ]
    actions = diagnose([], [], products, discovery_diagnostics={
        "sitemap": {"status": "success", "candidate_urls": 3},
        "static_crawl": {"status": "partial", "candidate_urls_deferred": 4},
    }, product_target=8)
    root_actions = [item for item in actions if "Store-wide template root cause" in item.description]
    coverage = [item for item in actions if "[Catalog coverage]" in item.description]
    causes = [item.root_cause for item in actions]
    assert len(causes) == len(set(causes))  # one fix per cause
    assert {"markup gap", "content gap", "catalog gap"} <= set(causes)
    assert all("Runner A, Runner B" in item.description for item in root_actions)
    assert len(coverage) == 1


def test_expected_spec_status_uses_visible_page_text_not_hydration_only():
    hydration = b'''<html><script id="__NEXT_DATA__" type="application/json">
    {"props":{"pageProps":{"product":{"name":"Trail Running Shoe","material":"leather",
    "offers":{"price":"2999","priceCurrency":"INR"}}}}}</script>
    <body><h1>Trail Running Shoe</h1></body></html>'''
    visible = b'''<html><script id="__NEXT_DATA__" type="application/json">
    {"props":{"pageProps":{"product":{"name":"Trail Running Shoe","material":"leather",
    "offers":{"price":"2999","priceCurrency":"INR"}}}}}</script>
    <body><h1>Trail Running Shoe</h1><p>Material: leather upper</p></body></html>'''
    brand = resolve_brand("Campus", "https://www.campusshoes.com")
    absent = extract_product("https://www.campusshoes.com/products/trail-running-shoe", hydration, brand, ["material"])
    present = extract_product("https://www.campusshoes.com/products/trail-running-shoe", visible, brand, ["material"])
    assert absent is not None and present is not None
    assert absent.schema_audit_labels["material"] == "Missing material"
    assert present.schema_audit_labels["material"] == "Material: Present in text, missing from JSON-LD schema"


def test_status_telemetry_prefers_sitemap_candidate_url_count():
    from types import SimpleNamespace
    from app.api.investigations import _build_audit_stages
    from app.models import InvestigationStatus

    investigation = SimpleNamespace(
        discovery_diagnostics={
            "sitemap": {"status": "success", "candidate_urls": 23, "urls_found": 4},
            "static_crawl": {"product_pages_attempted": 2},
        },
        intent_queries=[],
        evidence_records=[],
        diagnostic_actions=[],
        visibility_records=[],
        status=InvestigationStatus.PARTIAL,
        error_message=None,
        brand_name="Example",
    )
    stages = _build_audit_stages(investigation)
    assert stages[0].counts["pages_discovered"] == 23


def test_diagnostics_maps_specific_omitted_queries_by_attribute():
    battery_q = IntentQuery(
        id=uuid.uuid4(),
        query_text="best wireless headphones with long battery life under ₹10,000 in India",
        intent_type="battery_life",
    )
    anc_q = IntentQuery(
        id=uuid.uuid4(),
        query_text="best active noise cancellation headphones for travel",
        intent_type="noise_cancellation",
    )
    price_q = IntentQuery(
        id=uuid.uuid4(),
        query_text="best wireless headphones under ₹1,500 in India",
        intent_type="price_value",
    )
    vis = [
        AIVisibilityRecord(
            query_id=battery_q.id,
            brand_mentioned=False,
            evaluator="grounded:gemini-2.5-flash-lite",
            llm_output_snippet="Search-grounded answer recommends Sony.",
            competitors_mentioned=["Sony"],
            omission_reason="40-hour battery life stood out.",
            cited_urls=["https://www.amazon.in/dp/sony-xm5"],
        ),
        AIVisibilityRecord(
            query_id=anc_q.id,
            brand_mentioned=False,
            evaluator="grounded:gemini-2.5-flash-lite",
            llm_output_snippet="Search-grounded answer recommends Bose.",
            competitors_mentioned=["Bose"],
            omission_reason="Hybrid active noise cancellation.",
            cited_urls=["https://example.com/bose"],
        ),
        AIVisibilityRecord(
            query_id=price_q.id,
            brand_mentioned=False,
            evaluator="grounded:gemini-2.5-flash-lite",
            llm_output_snippet="Search-grounded answer recommends Boat.",
            competitors_mentioned=["Boat"],
            omission_reason="Under 1500 INR pricing.",
            cited_urls=["https://example.com/boat"],
        ),
    ]
    battery_gap_hp = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="SoundCore Life Q30",
        source_url="https://audio.example/p/q30",
        price=Decimal("7999.00"),
        structured_gaps=["battery_life"],
        extracted_specs={"noise_cancellation": "Hybrid ANC"},
    )
    anc_gap_hp = EvidenceRecord(
        id=uuid.uuid4(),
        source_type="official",
        product_name="SoundCore Tune 500",
        source_url="https://audio.example/p/tune-500",
        price=Decimal("4499.00"),
        structured_gaps=["noise_cancellation"],
        extracted_specs={"battery_life": "50 hours"},
    )

    actions = diagnose(
        [battery_q, anc_q, price_q],
        vis,
        [battery_gap_hp, anc_gap_hp],
        category="wireless headphones",
        expected_attributes=["battery_life", "noise_cancellation"],
    )
    by_cause = {a.root_cause: a for a in actions}
    content_action = by_cause["content gap"]
    catalog_action = by_cause["catalog gap"]
    assert "AI recommendation omission" in content_action.description
    assert str(battery_gap_hp.id) in content_action.affected_product_ids
    assert str(anc_gap_hp.id) in content_action.affected_product_ids
    assert "Catalog / Price-Tier / Assortment Mismatch" in catalog_action.description
    assert "best wireless headphones under ₹1,500 in India" in catalog_action.description
    assert "Sony" in (content_action.competitor_gap_summary or "")
    assert "https://www.amazon.in/dp/sony-xm5" in (content_action.competitor_gap_summary or "")
    assert str(battery_q.id) in content_action.affected_query_ids
    assert str(anc_q.id) in content_action.affected_query_ids
    patch_battery = json.loads(content_action.jsonld_patch)
    assert patch_battery["@type"] == "Product"
    assert any(p["value"] == "Hybrid ANC" for p in patch_battery["additionalProperty"])


def test_fetcher_ssrf_browser_request_guard():
    f = SafeFetcher(httpx.Client(), Settings(), ["in.puma.com", "127.0.0.1", "169.254.169.254"], Deadline(10))
    assert not f.is_safe_browser_request("https://127.0.0.1/admin")
    assert not f.is_safe_browser_request("https://169.254.169.254/latest/meta-data")
    assert not f.is_safe_browser_request("file:///etc/passwd")
    assert not f.is_safe_browser_request("https://evil.example/shop")


def test_non_inr_price_discarded():
    html = b"""<script type="application/ld+json">{"@type":"Product","name":"Newport",
    "offers":[{"price":"135.00","priceCurrency":"USD"}]}</script>"""
    record = extract_product("https://www.keenfootwear.com/products/n", html, resolve_brand("keen"))
    assert record.price is None and "price" not in record.structured_gaps


def test_malformed_jsonld_does_not_crash():
    html = b"""<script type="application/ld+json">{oops</script>
    <script type="application/ld+json">{"@graph":[{"@type":["Product"],"name":{"x":1},
    "offers":"junk","additionalProperty":["junk"]}]}</script>
    <meta property="og:title" content="Fallback">"""
    record = extract_product("https://x", html, resolve_brand("campus"))
    assert record.product_name == "Fallback" and record.price is None


def test_unstorable_characters_are_removed():
    html = b"""<script type="application/ld+json">{"@type":"Product",
    "name":"Run\\u0000ner \\ud800X"}</script>"""
    record = extract_product("https://x", html, resolve_brand("campus"))
    assert record.product_name == "Runner X"


def test_xml_entity_attack_rejected():
    bomb = b'<!DOCTYPE x [<!ENTITY a "aaaa">]><urlset><url><loc>&a;</loc></url></urlset>'
    with pytest.raises(DefusedXmlException):
        read_sitemap(bomb)


def fetcher(handler, seconds=5.0, **overrides):
    client = httpx.Client(transport=httpx.MockTransport(handler))
    return SafeFetcher(client, Settings(**overrides), ["ok.example"], Deadline(seconds))


@pytest.mark.parametrize(
    "url",
    ["http://ok.example/", "https://evil.example/", "https://ok.example:8443/",
     "https://user@ok.example/", "https://127.0.0.1/", "https://ok.example:bad/"],
)
def test_fetcher_blocks_urls(url):
    with pytest.raises(FetchError):
        fetcher(lambda r: pytest.fail("must not be requested")).get(url)


def test_fetcher_validates_redirects_and_size():
    redirect = lambda r: httpx.Response(302, headers={"location": "https://169.254.169.254/"})
    with pytest.raises(FetchError, match="allowlist"):
        fetcher(redirect).get("https://ok.example/")
    loop = lambda r: httpx.Response(302, headers={"location": "/again"})
    with pytest.raises(FetchError, match="redirects"):
        fetcher(loop).get("https://ok.example/")
    with pytest.raises(FetchError, match="size"):
        fetcher(lambda r: httpx.Response(200, content=b"x" * 100), http_max_bytes=10).get(
            "https://ok.example/"
        )
    with pytest.raises(DeadlineExceeded):
        fetcher(lambda r: httpx.Response(200), seconds=0).get("https://ok.example/")


def test_price_harmonization_ranks_first():
    query = IntentQuery(id=uuid.uuid4(), query_text="q", intent_type="price")
    seen = AIVisibilityRecord(query_id=query.id, brand_mentioned=False, evaluator="simulated")

    def record(source, price, gaps):
        return EvidenceRecord(
            id=uuid.uuid4(), source_type=source, product_name="Runner A", source_url="u",
            price=Decimal(price), structured_gaps=gaps,
        )

    official = record("official", "2999", ["price", "material"])
    actions = diagnose([query], [seen], [official, record("marketplace", "2499", [])])
    assert actions[0].action_type.value == "price_harmonization"
    assert actions[0].root_cause == "off-site gap"
    assert {"off-site gap", "markup gap", "content gap"} <= {a.root_cause for a in actions}
    assert all(a.trade_off and a.follow_up_measure for a in actions)
    seen.brand_mentioned = True
    remaining = diagnose([query], [seen], [official])
    assert {a.root_cause for a in remaining} == {"markup gap", "content gap"}
