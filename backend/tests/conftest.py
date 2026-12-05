"""Tests need a disposable PostgreSQL database in GEO_TEST_DATABASE_URL.
All its GEO tables are dropped and recreated. No test touches the internet."""
import os

import httpx
import pytest

TEST_URL = os.environ.get("GEO_TEST_DATABASE_URL")
if not TEST_URL:
    pytest.exit("Set GEO_TEST_DATABASE_URL to a disposable PostgreSQL database.", 2)
os.environ["GEO_DATABASE_URL"] = TEST_URL
# Tests that exercise the report pipeline opt into synthetic visibility explicitly.
os.environ["GEO_ENABLE_SIMULATED_VISIBILITY"] = "true"

from fastapi.testclient import TestClient  # noqa: E402

from app import models  # noqa: E402,F401
from app.api.investigations import get_http_client  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.database import Base, dispose_engine, get_engine, get_sessionmaker  # noqa: E402
from app.main import create_app  # noqa: E402

ORIGIN = "https://www.campusshoes.com"
SITEMAP_INDEX = """<?xml version="1.0"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
 <sitemap><loc>{o}/sitemap_pages.xml</loc></sitemap>
 <sitemap><loc>{o}/sitemap_products_1.xml?from=1&amp;to=9</loc></sitemap>
</sitemapindex>""".format(o=ORIGIN)
URLSET = """<?xml version="1.0"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
 <url><loc>{o}/products/running-shoe-a</loc>
      <image:image><image:loc>{o}/products/not-a-page.jpg</image:loc></image:image></url>
 <url><loc>{o}/products/running-shoe-b</loc></url>
 <url><loc>{o}/pages/about-us</loc></url>
 <url><loc>https://evil.example/products/x</loc></url>
</urlset>""".format(o=ORIGIN)
PAGE_A = """<html><head><script type="application/ld+json">
{"@context":"https://schema.org","@type":"ProductGroup","name":"Runner A",
 "description":"Mesh upper with memory foam insole",
 "hasVariant":[{"@type":"Product","offers":{"@type":"Offer","price":"2,999.00","priceCurrency":"INR"}}]}
</script></head></html>"""
PAGE_B = """<html><head><meta property="og:title" content="Runner B">
<meta property="og:price:amount" content="Rs. 1,499/-">
<meta property="og:price:currency" content="INR"></head></html>"""


def site(request: httpx.Request) -> httpx.Response:
    path = request.url.path
    pages = {
        "/robots.txt": "User-agent: *\nDisallow: /cart\nSitemap: {}/sitemap.xml".format(ORIGIN),
        "/sitemap.xml": SITEMAP_INDEX,
        "/sitemap_products_1.xml": URLSET,
        "/sitemap_pages.xml": "<urlset/>",
        "/products/running-shoe-a": PAGE_A,
        "/products/running-shoe-b": PAGE_B,
    }
    if request.url.host != "www.campusshoes.com":
        raise AssertionError("unexpected host " + request.url.host)
    return httpx.Response(200, text=pages[path]) if path in pages else httpx.Response(404)


@pytest.fixture(autouse=True)
def database():
    dispose_engine()
    get_settings.cache_clear()
    Base.metadata.drop_all(get_engine())
    Base.metadata.create_all(get_engine())
    yield
    dispose_engine()
    get_settings.cache_clear()


@pytest.fixture
def db():
    with get_sessionmaker()() as session:
        yield session


@pytest.fixture
def make_client():
    def factory(handler=site):
        app = create_app()

        def http_client():
            with httpx.Client(transport=httpx.MockTransport(handler)) as client:
                yield client

        app.dependency_overrides[get_http_client] = http_client
        return TestClient(app)

    return factory
