"""Agent 3: universal, category-agnostic product evidence discovery & extraction.

Discovers product pages via target URLs, sitemaps, embedded JS hydration state,
headless Playwright fallback, and autonomous search-engine scoped indexing
(`site:{domain} "{category}"`). Validates PDPs via a universal DOM classifier
(JSON-LD Product OR og:type='product' + visible price + Add-to-Cart button).
"""
import json
import logging
import os
import re
from dataclasses import dataclass, field, replace
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, Iterator, List, Optional, Sequence, Tuple
from urllib.parse import parse_qsl, urlencode, urljoin, urlsplit, urlunsplit
from urllib.robotparser import RobotFileParser
from xml.etree.ElementTree import ParseError

from bs4 import BeautifulSoup
from defusedxml import DefusedXmlException
from defusedxml.ElementTree import fromstring as parse_xml
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

from app.agents.pricing import clean_inr_price, has_inr_marker
from app.config import Settings, configured_gemini_api_keys
from app.models import SourceType
from app.services.brands import BrandSource
from app.services.deadline import DeadlineExceeded
from app.services.fetcher import FetchError, SafeFetcher
from app.services.gemini_keys import KeyCooldownPool

logger = logging.getLogger("geo.evidence")
IST = timezone(timedelta(hours=5, minutes=30))


def _try_gemini_keys(
    api_keys: Sequence[str],
    operation,
    cooldown_pool: Optional[KeyCooldownPool] = None,
):
    """Retry a Gemini operation across non-cooled-down keys without logging secrets."""
    pool = cooldown_pool or KeyCooldownPool(api_keys)
    last_error = None
    for index, api_key in pool.available_keys(scope="all"):
        try:
            return operation(api_key)
        except Exception as exc:
            last_error = exc
            pool.mark_failure(api_key, exc, scope="all")
            logger.warning("Gemini request failed with configured key %d; trying another key (%s).", index + 1, exc)
    if last_error:
        raise last_error
    raise RuntimeError("All configured Gemini API keys are in cooldown.")

_TRACKING_QUERY_EXACT = frozenset({
    "srsltid", "gad_source", "gad_campaignid", "gbraid", "gclid", "irclickid",
    "sharedid", "irpid", "irgwc", "afsrc", "fbclid", "msclkid",
})
_UTILITY_OR_ASSET_URL = re.compile(
    r"(?:\.(?:jpe?g|png|webp|gif|svg|css|js|pdf|xml|ico|woff2?|mp4|webm)$|"
    r"/(?:cart|checkout|login|signin|signup|register|account|wishlist|privacy(?:-policy)?|"
    r"terms(?:-of-use|-and-conditions)?|refund|return-policy|faq|contact(?:-us)?|"
    r"about(?:-us)?|careers|blog|news|press|store-locator|search)(?:/|$|\?))",
    re.IGNORECASE,
)
_ADD_TO_CART = re.compile(
    r"\b(?:add\s+to\s+(?:cart|bag|basket|trolley)|buy\s+now)\b",
    re.IGNORECASE,
)
_JS_SHELL_MARKER = re.compile(
    r"(__NEXT_DATA__|id=[\"'](?:root|app|__next)[\"']|react-root|data-reactroot|window\.__INITIAL_STATE__|"
    r"cf-browser-verification|just a moment|checking your browser|enable javascript)",
    re.IGNORECASE,
)
_URL_IN_TEXT = re.compile(r"https://[^\s\"'<>)\]]+", re.IGNORECASE)
_MATERIAL = re.compile(
    r"\b(genuine leather|full[- ]grain leather|synthetic leather|leather|suede|mesh|canvas|"
    r"textile|knit(?:ted)?|nylon|synthetic|cotton|linen|stainless steel|aluminium|aluminum|polycarbonate|wood)\b",
    re.IGNORECASE,
)
_CUSHION = re.compile(
    r"\b(memory foam|phylon|eva(?: foam| sole| midsole)?|pu foam|air capsule|"
    r"cushioned (?:insole|midsole|footbed|sole))\b",
    re.IGNORECASE,
)


@dataclass
class ProductEvidence:
    source_url: str
    product_name: str
    price: Optional[Decimal]
    material: Optional[str]
    cushioning_spec: Optional[str]
    freshness_date: date
    structured_gaps: List[str]
    source_type: SourceType = SourceType.OFFICIAL
    extracted_specs: Dict[str, Optional[str]] = field(default_factory=dict)
    schema_audit_labels: Dict[str, str] = field(default_factory=dict)
    evidence_method: str = "jsonld"
    confidence: float = 0.0
    visible_text: str = ""
    hidden_text: str = ""
    structured_data: Dict[str, Any] = field(default_factory=dict)
    criteria_results: List[Dict[str, Any]] = field(default_factory=list)
    fetch_status: str = "clear"


@dataclass
class EvidenceResult:
    records: List[ProductEvidence] = field(default_factory=list)
    auxiliary_records: List[ProductEvidence] = field(default_factory=list)
    warnings: List[str] = field(default_factory=list)
    diagnostics: Dict[str, Any] = field(default_factory=dict)


class _UrlSelectionSchema(BaseModel):
    selected_urls: List[str] = Field(
        default_factory=list,
        description="Subset of candidate URLs that genuinely represent product pages matching the category.",
    )


class _GroundedUrlsSchema(BaseModel):
    product_urls: List[str] = Field(
        default_factory=list,
        description="Direct HTTPS product detail page URLs found on the target domain matching the category.",
    )


class _SpecPairSchema(BaseModel):
    attribute: str = Field(description="Lowercase snake_case specification attribute name.")
    value: Optional[str] = Field(
        default=None,
        description="Concise extracted value visible on the page, or null if not stated.",
    )


class _AssessedProductSchema(BaseModel):
    index: int = Field(description="0-based index of the crawled product in the batch.")
    is_valid_category: bool = Field(
        description="Strict binary category gate: True ONLY if the product genuinely belongs to the audited category."
    )
    category_evidence: str = Field(
        default="",
        description="Exact short text copied from the supplied page title, JSON-LD or visible text that proves category membership; empty if not proven.",
    )
    specs: List[_SpecPairSchema] = Field(
        default_factory=list,
        description="Extracted specification values corresponding to the requested category attributes.",
    )


class _AssessedBatchSchema(BaseModel):
    products: List[_AssessedProductSchema] = Field(default_factory=list)


def _clean_candidate_url(raw_url: str) -> str:
    try:
        parts = urlsplit(raw_url.strip())
    except ValueError:
        return ""
    if parts.scheme.lower() != "https" or not parts.hostname:
        return ""
    kept = [
        (k, v)
        for k, v in parse_qsl(parts.query, keep_blank_values=True)
        if k.lower() not in _TRACKING_QUERY_EXACT and not k.lower().startswith("utm_")
    ]
    return urlunsplit(("https", parts.netloc.lower(), parts.path or "/", urlencode(kept, doseq=True), ""))


def _is_candidate_url(url: str, fetcher: SafeFetcher) -> bool:
    return bool(url) and len(url) <= 2048 and fetcher.is_allowed(url) and not _UTILITY_OR_ASSET_URL.search(url)


_CATEGORY_SYNONYMS = {
    "shoe": {
        "shoe", "shoes", "sneaker", "sneakers", "footwear", "trainer", "trainers",
        "sandal", "sandals", "slipper", "slippers", "clog", "clogs", "loafer", "loafers",
        "boot", "boots", "runner", "runners", "floater", "floaters", "chappal", "chappals",
        "moccasin", "moccasins", "heel", "heels", "flat", "flats", "flipflop", "flipflops",
    },
    "boot": {"boot", "boots"},
    "running": {"run", "running", "runner", "runners"},
    "men": {"men", "mens", "male"},
    "women": {"women", "womens", "female"},
    "electronics": {
        "electronic", "electronics", "earbud", "earbuds", "headphone", "headphones",
        "earphone", "earphones", "speaker", "speakers", "soundbar", "neckband",
        "smartwatch", "watch", "watches", "charger", "powerbank", "audio",
        "laptop", "laptops", "phone", "smartphone", "tablet", "camera", "tv", "gadget",
    },
    "fashion": {
        "fashion", "apparel", "clothing", "clothes", "wear", "shirt", "shirts",
        "tshirt", "tshirts", "tee", "jacket", "jackets", "hoodie", "hoodies",
        "jeans", "trouser", "trousers", "pant", "pants", "dress", "dresses",
        "kurta", "kurtas", "shorts", "tracksuit", "activewear", "sportswear",
    },
    "beauty": {
        "beauty", "personal", "care", "skincare", "haircare", "cosmetic", "cosmetics",
        "serum", "cream", "cleanser", "moisturizer", "grooming", "fragrance",
        "perfume", "shampoo", "conditioner", "lotion", "facewash", "sunscreen",
    },
    "health": {
        "health", "wellness", "supplement", "supplements", "vitamin", "vitamins",
        "protein", "nutrition", "ayurveda", "ayurvedic", "immunity", "probiotic",
    },
    "home": {
        "home", "furniture", "sofa", "chair", "table", "desk", "bed", "mattress",
        "decor", "kitchen", "lighting", "lamp", "wardrobe", "cabinet", "shelf",
    },
    "food": {
        "food", "foods", "beverage", "beverages", "coffee", "tea", "snack", "snacks",
        "drink", "drinks", "chocolate", "juice", "biscuit", "cookies", "cereal",
    },
    "sports": {
        "sport", "sports", "fitness", "gym", "workout", "yoga", "training",
        "athletic", "cricket", "football", "badminton", "cycling", "bicycle", "running",
        "shoe", "shoes", "sneakers", "trainer", "trainers",
    },
    "automotive": {
        "automotive", "auto", "car", "bike", "motorcycle", "helmet", "helmets",
        "tyre", "tyres", "tire", "tires", "dashcam", "lubricant", "engine",
    },
}
_BROAD_CATEGORY_CANONICAL = {
    "footwear": "shoe",
    "shoes": "shoe",
    "sneakers": "shoe",
    "trainers": "shoe",
    "electronic": "electronics",
    "apparel": "fashion",
    "clothing": "fashion",
    "cosmetics": "beauty",
    "skincare": "beauty",
    "wellness": "health",
    "furniture": "home",
    "beverages": "food",
    "fitness": "sports",
    "auto": "automotive",
}
_UMBRELLA_CATEGORY_TOKENS = frozenset({
    "footwear", "electronics", "electronic", "fashion", "apparel", "clothing",
    "beauty", "cosmetics", "skincare", "health", "wellness", "home", "furniture",
    "food", "beverages", "sports", "fitness", "automotive", "auto",
})
_CATEGORY_STOP = frozenset({"for", "and", "with", "in", "of", "the", "a", "an", "s", "personal", "care"})


def _has_category_terms(category: str, evidence: str) -> bool:
    source_tokens = set(re.findall(r"[a-z0-9]+", evidence.lower()))
    concepts = [t for t in re.findall(r"[a-z0-9]+", category.lower()) if t not in _CATEGORY_STOP]
    if not concepts:
        return False

    # Broad umbrella categories (e.g. "footwear", "fashion & apparel", "beauty & personal care")
    # match if any token from that umbrella family appears, whereas specific qualifiers like
    # "running shoes" require every concept ("running" AND "shoe") to match.
    if all(t in _UMBRELLA_CATEGORY_TOKENS for t in concepts):
        umbrella_tokens: set = set()
        for t in concepts:
            fam = _BROAD_CATEGORY_CANONICAL.get(t, t)
            umbrella_tokens |= _CATEGORY_SYNONYMS.get(fam, {t})
        return bool(source_tokens.intersection(umbrella_tokens))

    for token in concepts:
        canonical = _BROAD_CATEGORY_CANONICAL.get(token, {"boots": "boot"}.get(token, token))
        singular = canonical[:-1] if canonical.endswith("s") and len(canonical) > 3 else canonical
        equivalents = _CATEGORY_SYNONYMS.get(canonical, {token, singular, singular + "s"})
        if not source_tokens.intersection(equivalents):
            return False
    return True


def _locally_matches_category(category: str, product_name: str, url: str) -> bool:
    """Conservative offline PDP gate: every category concept must match name/slug."""
    source = "{} {}".format(product_name, urlsplit(url).path)
    return _has_category_terms(category, source)


def _locally_filter_contexts(
    contexts: Sequence[Dict[str, Any]], category: str, warnings: List[str], diagnostics: Dict[str, Any]
) -> List[ProductEvidence]:
    verified = []
    rejected = 0
    for context in contexts:
        record: ProductEvidence = context["record"]
        if _locally_matches_category(category, record.product_name, context["url"]):
            verified.append(record)
        else:
            rejected += 1
            warnings.append("Unverified product excluded by local category gate: " + context["url"])
    diagnostics["category_filter"] = {
        "status": "local_conservative_gate",
        "verified": len(verified),
        "excluded_unverified": rejected,
        "reason": "AI category assessment unavailable; candidates must match the category in their product name or URL.",
    }
    return verified


# ---------------------------------------------------------------- discovery

def _load_robots(
    fetcher: SafeFetcher, origin: str, sitemap_paths: Sequence[str] = ("/sitemap.xml",),
    diagnostics: Optional[Dict[str, Any]] = None,
) -> Tuple[RobotFileParser, List[str]]:
    """A missing robots.txt allows crawling; non-404/410 failures signal blocked robots."""
    try:
        _, body = fetcher.get(origin + "/robots.txt")
    except FetchError as exc:
        if exc.status_code not in (404, 410):
            raise
        if diagnostics is not None:
            diagnostics["robots"] = {"status": "missing", "http_status": exc.status_code}
        body = b""
    else:
        if diagnostics is not None:
            diagnostics["robots"] = {"status": "read"}
    lines = body.decode("utf-8", errors="replace").splitlines()
    robots = RobotFileParser()
    robots.parse(lines)
    sitemaps = [
        line.split(":", 1)[1].strip() for line in lines if line.lower().startswith("sitemap:")
    ]
    return robots, sitemaps or [urljoin(origin, path) for path in sitemap_paths]


def read_sitemap(body: bytes) -> Tuple[str, List[str]]:
    """Return (root tag, direct <loc> values). Nested image/video locs are ignored."""
    root = parse_xml(body)
    locs = []
    for entry in root:
        for child in entry:
            if child.tag.rsplit("}", 1)[-1] == "loc" and "image" not in child.tag and child.text:
                locs.append(child.text.strip())
    return root.tag.rsplit("}", 1)[-1], locs


def _json_script_payloads(soup: BeautifulSoup) -> List[Any]:
    payloads = []
    for script in soup.find_all("script"):
        script_id = str(script.get("id", "")).lower()
        script_type = str(script.get("type", "")).lower().split(";", 1)[0].strip()
        if script_id != "__next_data__" and script_type != "application/json":
            continue
        try:
            payloads.append(json.loads(script.get_text(), strict=False))
        except (ValueError, RecursionError):
            continue
    return payloads


def _walk_json_objects(
    node: Any, depth: int = 0, parent_key: str = ""
) -> Iterator[Tuple[Dict[str, Any], str]]:
    if depth > 24:
        return
    if isinstance(node, list):
        for item in node:
            yield from _walk_json_objects(item, depth + 1, parent_key)
    elif isinstance(node, dict):
        yield node, parent_key
        for key, value in node.items():
            if isinstance(value, (dict, list)):
                yield from _walk_json_objects(value, depth + 1, str(key))


def _hydration_product_nodes(soup: BeautifulSoup) -> Iterator[Dict[str, Any]]:
    signals = {
        "handle", "slug", "variants", "variant", "price", "pricerange", "offers",
        "productid", "product_id", "producturl", "pdpurl", "seourl", "urlkey", "sku", "url",
    }
    for payload in _json_script_payloads(soup):
        for node, _ in _walk_json_objects(payload):
            keys = {str(key).lower() for key in node}
            name = (
                node.get("name")
                or node.get("title")
                or node.get("productTitle")
                or node.get("productName")
            )
            if (
                isinstance(name, (str, int, float))
                and "products" not in keys
                and keys.intersection(signals)
            ):
                yield node


def _hydration_product_data(soup: BeautifulSoup) -> Optional[Dict[str, Any]]:
    node = next(_hydration_product_nodes(soup), None)
    if node is None:
        return None

    product: Dict[str, Any] = {
        "name": node.get("name") or node.get("title") or node.get("productTitle") or node.get("productName")
    }
    description_keys = {"description", "bodyhtml", "body_html", "shortdescription"}
    for item, _ in _walk_json_objects(node):
        for key, value in item.items():
            if str(key).lower() in description_keys and _text(value):
                product["description"] = _text(value)
                break
        if product.get("description"):
            break

    material = None
    offers = []
    for item, parent_key in _walk_json_objects(node):
        currency = item.get("priceCurrency") or item.get("currencyCode") or item.get("currency")
        for key, value in item.items():
            lowered = str(key).lower()
            if material is None and "material" in lowered:
                material = _text(value)
            if lowered in ("price", "finalprice", "sellingprice", "saleprice") or (
                lowered in ("amount", "value") and ("price" in parent_key.lower() or currency)
            ):
                raw = value
                offer_currency = currency
                if isinstance(raw, dict):
                    offer_currency = (
                        raw.get("priceCurrency") or raw.get("currencyCode") or raw.get("currency") or offer_currency
                    )
                    raw = raw.get("amount", raw.get("value", raw.get("price")))
                if raw is not None:
                    offer = {"price": raw}
                    if offer_currency:
                        offer["priceCurrency"] = offer_currency
                    offers.append(offer)
    if material:
        product["material"] = material
    if offers:
        product["offers"] = offers
    return product


def _hydration_product_urls(node: Dict[str, Any], page_url: str) -> Iterator[str]:
    url_keys = {"url", "href", "link", "path", "producturl", "canonicalurl", "pdpurl", "seourl"}
    slug_keys = {"handle", "slug", "urlkey"}
    explicit_urls = []
    slugs = []
    for key, value in node.items():
        lowered = str(key).lower()
        if lowered not in url_keys | slug_keys:
            continue
        if isinstance(value, dict):
            value = value.get("url") or value.get("href") or value.get("path") or value.get("slug")
        if not isinstance(value, str) or not value.strip():
            continue
        value = value.strip()
        if value.startswith(("/", "https://", "http://")):
            explicit_urls.append(value)
        elif lowered in slug_keys or lowered in url_keys:
            slugs.append(value)

    values = explicit_urls or ["/products/" + slug.lstrip("/") for slug in slugs]
    for value in values:
        cleaned = _clean_candidate_url(urljoin(page_url, value))
        if cleaned:
            yield cleaned


def _needs_js_fallback(body: bytes) -> bool:
    if not body:
        return False
    snippet = body[:50000].decode("utf-8", errors="ignore")
    if _JS_SHELL_MARKER.search(snippet):
        return True
    soup = BeautifulSoup(body, "html.parser")
    text_len = len(" ".join((soup.body or soup).stripped_strings))
    return text_len < 120 and bool(soup.find("script"))


def _extract_links_from_soup(
    soup: BeautifulSoup,
    final_url: str,
    fetcher: SafeFetcher,
    robots: Optional[RobotFileParser],
    settings: Settings,
) -> List[str]:
    found: Dict[str, None] = {}
    origin_url = _clean_candidate_url(urljoin(final_url, "/"))

    def add_if_valid(raw: str) -> None:
        candidate = _clean_candidate_url(urljoin(final_url, raw))
        if (
            candidate
            and candidate != origin_url
            and candidate != _clean_candidate_url(final_url)
            and _is_candidate_url(candidate, fetcher)
            and (robots is None or robots.can_fetch(settings.http_user_agent, candidate))
        ):
            found[candidate] = None

    for product in _hydration_product_nodes(soup):
        for candidate in _hydration_product_urls(product, final_url):
            add_if_valid(candidate)
            if len(found) >= 40:
                return list(found)

    for anchor in soup.find_all("a", href=True):
        add_if_valid(str(anchor["href"]))
        if len(found) >= 40:
            return list(found)

    return list(found)


def _looks_like_pdp_bytes(body: bytes) -> bool:
    if not body:
        return False
    soup = BeautifulSoup(body, "html.parser")
    return bool(
        _find_product(soup)
        or _hydration_product_data(soup)
        or (_has_og_product_type(soup) and _has_add_to_cart_button(soup))
    )


def _links_from_storefront(
    fetcher: SafeFetcher,
    robots: Optional[RobotFileParser],
    settings: Settings,
    start_url: str,
    warnings: Optional[List[str]] = None,
    diagnostics: Optional[Dict[str, Any]] = None,
) -> Tuple[List[str], bool]:
    """Discover links from static anchors, embedded hydration JSON, or Playwright.

    Returns (links, start_url_is_pdp).
    """
    body = b""
    final_url = start_url
    if diagnostics is not None:
        diagnostics["static_crawl"] = {"status": "attempted", "url": start_url}
    try:
        final_url, body = fetcher.get(start_url)
        soup = BeautifulSoup(body, "html.parser")
        links = _extract_links_from_soup(soup, final_url, fetcher, robots, settings)
        if links or not _needs_js_fallback(body):
            if diagnostics is not None:
                diagnostics["static_crawl"] = {
                    "status": "success", "url": final_url, "links_found": len(links),
                    "page_looks_like_pdp": (not links and _looks_like_pdp_bytes(body)),
                }
            return links, (not links and _looks_like_pdp_bytes(body))
    except FetchError as exc:
        if exc.status_code not in (403, 503):
            if diagnostics is not None:
                diagnostics["static_crawl"] = {"status": "failed", "reason": str(exc), "url": start_url}
            raise
        if diagnostics is not None:
            diagnostics["static_crawl"] = {"status": "blocked", "http_status": exc.status_code, "url": start_url}

    if diagnostics is not None:
        existing_rc = diagnostics.setdefault("rendered_crawl", {})
        existing_rc.setdefault("product_pages_attempted", 0)
        existing_rc.setdefault("product_pages_fetched", 0)
        existing_rc.setdefault("product_pages_failed", 0)
        existing_rc.update({"status": "attempted", "url": start_url})
    try:
        final_url, body = fetcher.get_rendered(start_url)
    except FetchError as pw_exc:
        logger.warning("Playwright fallback skipped for %s (%s)", start_url, pw_exc)
        if diagnostics is not None:
            diagnostics["rendered_crawl"].update({"status": "failed", "reason": str(pw_exc), "url": start_url})
        if warnings is not None and not body:
            warnings.append("JS storefront fallback unavailable ({}): {}".format(pw_exc, start_url))
        return [], False
    soup = BeautifulSoup(body, "html.parser")
    links = _extract_links_from_soup(soup, final_url, fetcher, robots, settings)
    if diagnostics is not None:
        diagnostics["rendered_crawl"].update({
            "status": "success", "url": final_url, "links_found": len(links),
            "page_looks_like_pdp": (not links and _looks_like_pdp_bytes(body)),
        })
    return links, (not links and _looks_like_pdp_bytes(body))


def _parse_json_dict(raw_text: str) -> dict:
    cleaned = (raw_text or "").strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        data = json.loads(cleaned)
        return data if isinstance(data, dict) else {}
    except ValueError:
        start = cleaned.find("{")
        end = cleaned.rfind("}")
        if start != -1 and end > start:
            try:
                data = json.loads(cleaned[start : end + 1])
                return data if isinstance(data, dict) else {}
            except ValueError:
                return {}
        return {}


def _discover_via_search_grounding(
    domain: str,
    category: str,
    fetcher: SafeFetcher,
    api_key: str,
    limit: int = 10,
) -> List[str]:
    """Autonomous Search-Engine Scoped Indexing fallback: site:{domain} "{category}"."""
    if not domain or not api_key:
        return []
    client = genai.Client(api_key=api_key)
    model_name = os.getenv("GEMINI_MODEL", Settings().gemini_model)

    harvested: List[str] = []
    seen = set()

    def consider(raw: str) -> None:
        cleaned = _clean_candidate_url(raw)
        if cleaned and cleaned not in seen and _is_candidate_url(cleaned, fetcher):
            seen.add(cleaned)
            harvested.append(cleaned)

    def run_grounded_query(search_query: str) -> None:
        prompt = (
            f"Search Google using query: {search_query}\n"
            f"Find up to {limit} direct product detail page URLs on {domain} that belong to '{category}'.\n"
            f"Return JSON `{{\"product_urls\": [\"https://{domain}/...\"]}}` listing exact product URLs from search results."
        )
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    tools=[types.Tool(google_search=types.GoogleSearch())],
                    response_mime_type="application/json",
                    response_schema=_GroundedUrlsSchema,
                    temperature=0.1,
                ),
            )
        except Exception as exc:
            msg = str(exc).lower()
            if not any(tok in msg for tok in ("response_schema", "response_mime_type", "json", "controlled")):
                raise
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    tools=[types.Tool(google_search=types.GoogleSearch())],
                    temperature=0.1,
                ),
            )

        text = getattr(response, "text", None) or ""
        parsed = _parse_json_dict(text)
        # Models sometimes return canonical result URLs under alternate keys or
        # nested JSON fields. Harvest URL strings only; consider() enforces HTTPS
        # and the storefront allowlist before anything can be fetched.
        def harvest_json_urls(node: Any) -> None:
            if isinstance(node, str):
                for match in _URL_IN_TEXT.findall(node):
                    consider(match.rstrip(".,;:"))
            elif isinstance(node, dict):
                for value in node.values():
                    harvest_json_urls(value)
            elif isinstance(node, list):
                for value in node:
                    harvest_json_urls(value)
        harvest_json_urls(parsed)

        for match in _URL_IN_TEXT.findall(text):
            consider(match.rstrip(".,;:"))

        for cand in getattr(response, "candidates", None) or []:
            meta = getattr(cand, "grounding_metadata", None)
            for chunk in getattr(meta, "grounding_chunks", None) or []:
                web = getattr(chunk, "web", None)
                if not web:
                    continue
                uri = getattr(web, "uri", None) or ""
                title = getattr(web, "title", None) or ""
                if uri.startswith("https://vertexaisearch.cloud.google.com/grounding-api-redirect/"):
                    resolved = fetcher.resolve_grounding_redirect(uri)
                    if resolved:
                        consider(resolved)
                    for title_url in _URL_IN_TEXT.findall(title):
                        consider(title_url.rstrip(".,;:"))
                elif uri:
                    consider(uri)

    run_grounded_query(f'site:{domain} "{category}"')
    if len(harvested) < 3:
        run_grounded_query(f"site:{domain} {category} price")

    return harvested[:limit]


def _select_category_urls_with_gemini(
    candidates: List[str],
    category: str,
    limit: int,
    api_key: str,
) -> List[str]:
    client = genai.Client(api_key=api_key)
    numbered = "\n".join("{}. {}".format(i + 1, url) for i, url in enumerate(candidates))
    prompt = (
        f"You are auditing an e-commerce storefront for the product category '{category}'.\n"
        f"Select up to {limit} URLs from the candidate list below that appear to be individual product detail pages "
        f"belonging to '{category}', including valid subcategories (for example, running shoes, sneakers, sandals, "
        f"walking shoes, slippers, clogs, and loafers all belong to 'footwear') — exclude category hubs, unrelated accessories, or unrelated product lines.\n"
        f"Return ONLY exact URLs copied verbatim from the candidate list.\n\n"
        f"Candidate URLs:\n{numbered}"
    )
    response = client.models.generate_content(
        model=Settings().gemini_model,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_UrlSelectionSchema,
            temperature=0.1,
        ),
    )
    payload = json.loads(response.text)
    allowed = set(candidates)
    selected: List[str] = []
    seen = set()
    for url in payload.get("selected_urls", []):
        if url in allowed and url not in seen:
            seen.add(url)
            selected.append(url)
            if len(selected) >= limit:
                break
    return selected


def discover_product_urls(
    fetcher: SafeFetcher,
    brand: BrandSource,
    category: str,
    settings: Settings,
    warnings: List[str],
    target_url: Optional[str] = None,
    diagnostics: Optional[Dict[str, Any]] = None,
    cooldown_pool: Optional[KeyCooldownPool] = None,
) -> List[str]:
    diagnostics = diagnostics if diagnostics is not None else {}
    diagnostics.setdefault("robots", {"status": "not_attempted"})
    diagnostics.setdefault("sitemap", {"status": "not_attempted", "attempted": [], "candidate_urls": 0, "skipped": []})
    diagnostics.setdefault("search_grounding", {"status": "not_attempted"})
    diagnostics.setdefault("category_filter", {"status": "not_attempted"})
    products: Dict[str, None] = {}
    sitemap_candidate_count = 0
    robots: Optional[RobotFileParser] = None
    queue: List[str] = []
    robots_blocked = False

    try:
        robots, queue = _load_robots(fetcher, brand.origin, brand.sitemap_paths, diagnostics)
    except FetchError as exc:
        robots_blocked = True
        diagnostics["robots"] = {"status": "blocked_or_unavailable", "http_status": exc.status_code, "reason": str(exc)}
        warnings.append("robots.txt unavailable ({}); direct storefront crawling limited.".format(exc))

    target_was_fetched = False
    target_has_path = bool(target_url and urlsplit(target_url).path not in ("", "/"))
    if not robots_blocked and target_has_path and fetcher.is_allowed(target_url):
        target_was_fetched = True
        if robots is not None and not robots.can_fetch(settings.http_user_agent, target_url):
            warnings.append("Target page is blocked by robots.txt: " + target_url)
        else:
            try:
                child_links, target_is_pdp = _links_from_storefront(
                    fetcher, robots, settings, target_url, warnings=warnings, diagnostics=diagnostics
                )
                for link in child_links:
                    products[link] = None
                if target_is_pdp and _is_candidate_url(target_url, fetcher):
                    products[_clean_candidate_url(target_url)] = None
            except FetchError as exc:
                warnings.append("Target page skipped ({}): {}".format(exc, target_url))

    seen, fetched = set(), 0
    if not robots_blocked:
        try:
            while queue and fetched < settings.max_sitemaps and len(products) < 40:
                sitemap_url = queue.pop(0)
                if sitemap_url in seen:
                    continue
                seen.add(sitemap_url)
                fetched += 1
                diagnostics["sitemap"]["attempted"].append(sitemap_url)
                try:
                    _, body = fetcher.get(sitemap_url)
                    kind, locs = read_sitemap(body)
                except (FetchError, ParseError, DefusedXmlException, ValueError, LookupError) as exc:
                    warnings.append("Sitemap skipped ({}): {}".format(type(exc).__name__, sitemap_url))
                    diagnostics["sitemap"].setdefault("skipped", []).append({"url": sitemap_url, "reason": str(exc)})
                    continue
                if kind == "sitemapindex":
                    locs.sort(key=lambda u: "product" not in u.lower())
                    queue = locs + queue
                    continue
                for loc in locs:
                    cleaned = _clean_candidate_url(loc)
                    if _is_candidate_url(cleaned, fetcher) and (
                        robots is None or robots.can_fetch(settings.http_user_agent, cleaned)
                    ):
                        products[cleaned] = None
                        sitemap_candidate_count += 1
                        if len(products) >= 40:
                            break
            diagnostics["sitemap"]["status"] = "read" if sitemap_candidate_count else ("empty_or_unavailable" if seen else "not_attempted")
            diagnostics["sitemap"]["candidate_urls"] = sitemap_candidate_count
            if not products:
                storefront_url = brand.origin if target_was_fetched else target_url or brand.origin
                if fetcher.is_allowed(storefront_url) and (
                    robots is None or robots.can_fetch(settings.http_user_agent, storefront_url)
                ):
                    try:
                        storefront_links, _ = _links_from_storefront(
                            fetcher, robots, settings, storefront_url, warnings=warnings, diagnostics=diagnostics
                        )
                        for link in storefront_links:
                            products[link] = None
                    except FetchError as exc:
                        warnings.append("Storefront page skipped ({}): {}".format(exc, storefront_url))
        except DeadlineExceeded:
            warnings.append("Time budget reached while reading sitemaps.")

    candidates = [url for url in list(products)[:40] if _is_candidate_url(url, fetcher)]
    api_keys = configured_gemini_api_keys()
    domain = (urlsplit(target_url or brand.origin).hostname or "").lower()

    selected: List[str] = []
    gemini_filter_failed = False
    diagnostics["search_grounding"] = {"status": "disabled", "reason": "Direct storefront discovery mode enabled."}
    if candidates and api_keys and not robots_blocked:
        try:
            selected = _try_gemini_keys(
                api_keys,
                lambda key: _select_category_urls_with_gemini(
                    candidates[:40], category, settings.max_products, key
                ),
                cooldown_pool=cooldown_pool,
            )
            if len(selected) >= 3:
                return selected
        except Exception as exc:
            gemini_filter_failed = True
            diagnostics["category_filter"] = {"status": "failed", "reason": str(exc)}
            logger.warning("Gemini URL category filtering failed (%s); using candidate slice.", exc)
            selected = []

    if robots_blocked and target_has_path and fetcher.is_allowed(target_url):
        try:
            links, target_is_pdp = _links_from_storefront(
                fetcher, None, settings, target_url, warnings=warnings, diagnostics=diagnostics
            )
            for link in links:
                if _is_candidate_url(link, fetcher) and link not in selected:
                    selected.append(link)
            if target_is_pdp and _is_candidate_url(target_url, fetcher) and target_url not in selected:
                selected.insert(0, _clean_candidate_url(target_url))
        except (FetchError, DeadlineExceeded) as exc:
            warnings.append("Target storefront fallback skipped ({}): {}".format(exc, target_url))

    if selected:
        return selected[: settings.max_products]

    if candidates and api_keys and not gemini_filter_failed:
        local_matches = [url for url in candidates if _locally_matches_category(category, "", url)]
        if local_matches:
            return local_matches[: settings.max_products]
        diagnostics["category_filter"] = {"status": "no_category_match", "candidates_checked": len(candidates)}
        warnings.append("No candidate product URLs matched the category.")
        return []

    # When the AI selector is unavailable, return a larger bounded pool so the
    # local fail-closed gate can skip mixed-category sitemap entries and still
    # find the requested number of verified PDPs.
    return candidates[:40]


# --------------------------------------------------------------- extraction

def _walk(node: Any, depth: int = 0) -> Iterator[Dict[str, Any]]:
    if depth > 8:
        return
    if isinstance(node, list):
        for item in node:
            yield from _walk(item, depth + 1)
    elif isinstance(node, dict):
        yield node
        for key, value in node.items():
            if key not in ("isRelatedTo", "isSimilarTo", "itemListElement", "hasVariant"):
                yield from _walk(value, depth + 1)


def _types(node: Dict[str, Any]) -> List[str]:
    raw = node.get("@type")
    return [str(t).rsplit("/", 1)[-1] for t in (raw if isinstance(raw, list) else [raw])]


def _as_list(value: Any) -> List[Any]:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def _text(value: Any) -> Optional[str]:
    if isinstance(value, list):
        value = ", ".join(v for v in (_text(item) for item in value) if v)
    elif isinstance(value, dict):
        value = value.get("name") or value.get("value")
    if not isinstance(value, (str, int, float)) or isinstance(value, bool):
        return None
    safe = str(value).replace("\x00", "").encode("utf-8", "ignore").decode("utf-8")
    cleaned = " ".join(safe.split())
    return cleaned[:300] or None


def _find_product(soup: BeautifulSoup) -> Optional[Dict[str, Any]]:
    found: List[Dict[str, Any]] = []
    for script in soup.find_all("script", type="application/ld+json"):
        try:
            data = json.loads(script.get_text(), strict=False)
        except (ValueError, RecursionError):
            continue
        found.extend(n for n in _walk(data) if {"Product", "ProductGroup"} & set(_types(n)))
    for wanted in (
        lambda n: "ProductGroup" in _types(n),
        lambda n: "offers" in n,
        lambda n: True,
    ):
        for node in found:
            if wanted(node):
                return node
    return None


def _offer_price(product: Dict[str, Any], assume_inr: bool) -> Optional[Decimal]:
    """Lowest valid INR price across the product's and its variants' offers."""
    holders = [product] + [v for v in _as_list(product.get("hasVariant")) if isinstance(v, dict)]
    offers: List[Dict[str, Any]] = []
    for holder in holders:
        for offer in _as_list(holder.get("offers")):
            if isinstance(offer, dict):
                offers.append(offer)
                offers.extend(o for o in _as_list(offer.get("offers")) if isinstance(o, dict))
    prices = []
    for offer in offers:
        specs = [s for s in _as_list(offer.get("priceSpecification")) if isinstance(s, dict)]
        for source in [offer] + [s for s in specs if "priceType" not in s]:
            raw = source.get("price", source.get("lowPrice"))
            currency = str(source.get("priceCurrency") or offer.get("priceCurrency") or "")
            if raw is None or not _currency_ok(currency, raw, assume_inr):
                continue
            price = clean_inr_price(raw)
            if price is not None:
                prices.append(price)
    return min(prices) if prices else None


def _currency_ok(currency: str, raw: Any, assume_inr: bool) -> bool:
    if currency:
        return currency.strip().upper() == "INR"
    return assume_inr or (isinstance(raw, str) and has_inr_marker(raw))


def _property(product: Dict[str, Any], keywords: Tuple[str, ...]) -> Optional[str]:
    for item in _as_list(product.get("additionalProperty")):
        if isinstance(item, dict):
            name = str(item.get("name", "")).lower()
            if any(word in name for word in keywords):
                return _text(item.get("value"))
    return None


def _meta(soup: BeautifulSoup, *names: str) -> Optional[str]:
    for name in names:
        tag = soup.find("meta", attrs={"property": name}) or soup.find(
            "meta", attrs={"name": name}
        )
        if tag and tag.get("content"):
            return str(tag["content"])
    return None


def _has_og_product_type(soup: BeautifulSoup) -> bool:
    og_type = (_meta(soup, "og:type") or "").strip().lower()
    return og_type == "product" or og_type.startswith("product.") or og_type == "og:product"


def _has_add_to_cart_button(soup: BeautifulSoup) -> bool:
    for el in soup.find_all(["button", "input", "a"]):
        if el.name == "input" and str(el.get("type", "")).lower() not in ("submit", "button"):
            continue
        blob = " ".join(
            [
                el.get_text(" ", strip=True),
                str(el.get("value") or ""),
                str(el.get("aria-label") or ""),
                str(el.get("id") or ""),
                " ".join(el.get("class") or []),
            ]
        )
        if _ADD_TO_CART.search(blob):
            return True
    return False


def _extract_visible_inr_price(soup: BeautifulSoup, assume_inr: bool) -> Optional[Decimal]:
    selectors = ['[itemprop="price"]', "[data-price]", '[class*="price" i]', '[id*="price" i]']
    for selector in selectors:
        for node in soup.select(selector)[:10]:
            candidate = str(node.get("content") or node.get("data-price") or node.get_text(" ", strip=True))
            if not candidate:
                continue
            if assume_inr or has_inr_marker(candidate):
                cleaned = clean_inr_price(candidate)
                if cleaned is not None:
                    return cleaned
    for node in soup.find_all(["span", "div", "p", "strong", "b"]):
        text = node.get_text(" ", strip=True)
        if text and len(text) <= 40 and has_inr_marker(text):
            cleaned = clean_inr_price(text)
            if cleaned is not None:
                return cleaned
    return None


def _jsonld_attr_value(product_json: Dict[str, Any], attr: str) -> Optional[str]:
    tokens = tuple(t for t in attr.lower().split("_") if len(t) > 2) or (attr.lower(),)
    direct = product_json.get(attr) or product_json.get(attr.replace("_", ""))
    val = _text(direct)
    if val:
        return val
    return _property(product_json, tokens)


def extract_product(
    url: str,
    html: bytes,
    brand: BrandSource,
    expected_attributes: Optional[Sequence[str]] = None,
) -> Optional[ProductEvidence]:
    soup = BeautifulSoup(html, "html.parser")
    product_json = _find_product(soup)
    hydration = None if product_json else _hydration_product_data(soup)
    data = product_json or hydration or {}

    jsonld_price = _offer_price(product_json or {}, brand.sells_in_inr) if product_json else None
    offer_or_hydration_price = _offer_price(data, brand.sells_in_inr)
    meta_price = None
    raw_meta = _meta(soup, "product:price:amount", "og:price:amount")
    meta_currency = _meta(soup, "product:price:currency", "og:price:currency") or ""
    if raw_meta and _currency_ok(meta_currency, raw_meta, brand.sells_in_inr):
        meta_price = clean_inr_price(raw_meta)

    price = offer_or_hydration_price or meta_price or _extract_visible_inr_price(soup, brand.sells_in_inr)

    # Universal DOM classifier: accept JSON-LD Product, hydration PDP, OR (og:type=='product' + visible price + Add-to-Cart).
    is_universal_pdp = _has_og_product_type(soup) and price is not None and _has_add_to_cart_button(soup)
    if product_json is None and hydration is None and not is_universal_pdp:
        return None

    h1 = soup.find("h1")
    name = (
        _text(data.get("name"))
        or _text(_meta(soup, "og:title"))
        or _text(h1.get_text(" ", strip=True) if h1 else None)
    )
    if not name:
        return None

    material = _text(data.get("material")) or _property(data, ("material",))
    cushioning = _property(data, ("cushion", "midsole", "insole", "footbed"))

    gaps: List[str] = []
    extracted_specs: Dict[str, Optional[str]] = {}
    criteria_to_check = [str(attr).strip().lower() for attr in (expected_attributes or ()) if str(attr).strip()]
    if criteria_to_check:
        if not product_json:
            gaps.append("product_jsonld")
        for attr in criteria_to_check:
            val = _jsonld_attr_value(product_json, attr) if product_json else None
            if not val and data:
                val = _jsonld_attr_value(data, attr)
            if val:
                extracted_specs[attr] = val
            if not product_json or not _jsonld_attr_value(product_json, attr):
                gaps.append(attr)

    visible_text = _visible_description(soup)
    visible_specs = _visible_specs_from_text(visible_text, expected_attributes or ())
    # Product descriptions embedded in hydration data are part of the page's
    # shopper-facing copy in common storefront templates; do not treat bare
    # hydration attributes as visible copy unless they occur in page text.
    hydration_description = _text(data.get("description")) if data is not product_json else None
    if hydration_description:
        visible_text = " ".join((visible_text, hydration_description))
        visible_specs.update(_visible_specs_from_text(hydration_description, expected_attributes or ()))
    visible_material_match = _MATERIAL.search(visible_text)
    visible_cushion_match = _CUSHION.search(visible_text)
    if visible_material_match:
        visible_specs.setdefault("material", visible_material_match.group(1).lower())
    if visible_cushion_match:
        visible_specs.setdefault("cushioning_spec", visible_cushion_match.group(1).lower())
    if material is None:
        material = visible_specs.get("material")
    if cushioning is None:
        cushioning = visible_specs.get("cushioning_spec")
    if material and "material" not in extracted_specs:
        extracted_specs["material"] = material
    if cushioning and "cushioning_spec" not in extracted_specs:
        extracted_specs["cushioning_spec"] = cushioning

    audit_labels = build_schema_audit_labels(
        gaps,
        visible_specs,
        price=_extract_visible_inr_price(soup, brand.sells_in_inr),
        material=visible_specs.get("material"),
        cushioning_spec=visible_specs.get("cushioning_spec"),
    )
    for gap in gaps:
        if gap in ("product_jsonld", "name", "url", "price"):
            continue
        if audit_labels.get(gap, "").lower().startswith("missing"):
            extracted_specs.pop(gap, None)
            if gap == "material":
                material = None
            elif gap in ("cushioning", "cushioning_spec"):
                cushioning = None

    return ProductEvidence(
        source_url=url,
        product_name=name,
        price=price,
        material=material,
        cushioning_spec=cushioning,
        freshness_date=datetime.now(IST).date(),
        structured_gaps=gaps,
        extracted_specs=extracted_specs,
        schema_audit_labels=audit_labels,
        evidence_method=("jsonld" if product_json else "hydration" if hydration else "dom"),
        confidence=(0.98 if product_json else 0.88 if hydration else 0.72),
    )


def _normalize_evidence_text(value: str) -> str:
    return " ".join(re.findall(r"[a-z0-9]+", str(value or "").casefold()))


def verify_quotes_on_page(quotes: Sequence[str], page_text: str) -> Tuple[List[str], List[str]]:
    """Verify verbatim/normalized quotes actually appear in fetched page content."""
    norm_page = _normalize_evidence_text(page_text)
    verified: List[str] = []
    rejected: List[str] = []
    for raw in quotes:
        quote = " ".join(str(raw or "").split()).strip()
        if not quote:
            continue
        norm_quote = _normalize_evidence_text(quote)
        if norm_quote and norm_quote in norm_page:
            verified.append(quote)
        else:
            rejected.append(quote)
    return verified, rejected


def _unclear_visible_hint(visible_text: str, criterion: str) -> Optional[str]:
    """Detect when a criterion term appears in visible copy without concrete spec evidence."""
    tokens = [t for t in criterion.lower().split("_") if len(t) > 2]
    if not tokens:
        return None
    lower = visible_text.lower()
    if all(tok in lower for tok in tokens):
        for chunk in re.split(r"[|;\n.]", visible_text):
            if all(tok in chunk.lower() for tok in tokens):
                cleaned = _text(chunk)
                if cleaned:
                    return cleaned
    return None


def evaluate_criteria_on_page(
    visible_text: str,
    hidden_text: str,
    structured_data: Optional[Dict[str, Any]],
    criteria: Sequence[str],
    labels: Optional[Dict[str, str]] = None,
    visible_specs: Optional[Dict[str, Optional[str]]] = None,
) -> List[Dict[str, Any]]:
    """Classify each criterion strictly across separate visible, hidden, and structured layers."""
    structured = structured_data if isinstance(structured_data, dict) else {}
    label_map = labels or {}
    vis_specs = visible_specs if visible_specs is not None else _visible_specs_from_text(visible_text, criteria)
    results: List[Dict[str, Any]] = []
    for attr in criteria:
        key = str(attr or "").strip().lower()
        if not key:
            continue
        visible_value = vis_specs.get(key)
        schema_value = _jsonld_attr_value(structured, key) if structured else None
        hidden_value = _visible_specs_from_text(hidden_text, [key]).get(key) or _unclear_visible_hint(hidden_text, key)
        hint_value = None if visible_value else _unclear_visible_hint(visible_text, key)

        if visible_value:
            status = "clear"
        elif hint_value:
            status = "unclear"
        elif hidden_value:
            status = "hidden"
        elif schema_value:
            status = "schema_only"
        else:
            status = "not_found"

        results.append(
            {
                "criterion": key,
                "status": status,
                "visible_value": visible_value or hint_value,
                "hidden_value": hidden_value,
                "schema_value": schema_value,
                "label": label_map.get(key, ""),
            }
        )
    return results


def _visible_specs_from_text(text: str, attributes: Sequence[str]) -> Dict[str, str]:
    """Extract only simple label/value facts from rendered text, never hydration scripts."""
    visible: Dict[str, str] = {}
    aliases = {
        "battery_life": r"battery\s*life",
        "noise_cancellation": r"noise\s*cancellation",
        "key_specifications": r"key\s*specifications?",
        "dimensions_or_capacity": r"dimensions?|capacity",
        "material_or_build": r"material|build",
        "warranty": r"warranty",
    }
    for attribute in attributes:
        key = str(attribute or "").strip().lower()
        if not key:
            continue
        label = aliases.get(key, re.escape(key.replace("_", " ")))
        match = re.search(r"(?:^|[|;\n])\s*(?:{})(?:\s*[:\-–]\s*)([^|;\n]{{1,120}})".format(label), text, re.IGNORECASE)
        if match:
            value = _text(match.group(1))
            if value:
                visible[key] = value
    return visible


def build_schema_audit_labels(
    gaps: Sequence[str],
    extracted_specs: Dict[str, Optional[str]],
    price: Optional[Decimal] = None,
    material: Optional[str] = None,
    cushioning_spec: Optional[str] = None,
    visible_specs: Optional[Dict[str, Optional[str]]] = None,
) -> Dict[str, str]:
    """Generate explicit GEO audit labels distinguishing visible-text extraction from total absence."""
    labels: Dict[str, str] = {}
    visible_specs = extracted_specs if visible_specs is None else visible_specs
    for gap in gaps:
        if gap == "product_jsonld":
            labels[gap] = "No product JSON-LD schema"
            continue
        pretty = "Cushioning" if gap == "cushioning_spec" else gap.replace("_spec", "").replace("_", " ").title()
        if gap == "name":
            labels[gap] = "Product name missing from Product JSON-LD"
            continue
        if gap == "url":
            labels[gap] = "Product URL missing from Product JSON-LD"
            continue
        if gap == "price":
            has_visible = price is not None
        elif gap == "material":
            has_visible = bool(visible_specs.get("material") or material)
        elif gap == "cushioning_spec":
            has_visible = bool(
                visible_specs.get("cushioning_spec") or visible_specs.get("cushioning") or cushioning_spec
            )
        else:
            has_visible = bool(visible_specs.get(gap))
        if has_visible:
            labels[gap] = f"{pretty}: Present in text, missing from JSON-LD schema"
        else:
            labels[gap] = f"Missing {pretty.lower()}"
    return labels


def _visible_description(soup: BeautifulSoup) -> str:
    clone = BeautifulSoup(str(soup), "html.parser")
    for tag in clone(["script", "style", "noscript", "svg", "nav", "footer", "header", "aside"]):
        tag.decompose()
    for hidden in clone.select('[hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]'):
        hidden.decompose()
    root = clone.find("main") or clone.find("article") or clone.body or clone
    chunks: List[str] = []
    seen = set()
    for node in root.find_all(["h1", "h2", "h3", "p", "li", "td", "dd"]):
        chunk = " ".join(node.stripped_strings)
        if len(chunk) > 10 and chunk not in seen:
            seen.add(chunk)
            chunks.append(chunk)
        if sum(len(c) for c in chunks) >= 1500:
            break
    text = " | ".join(chunks) if chunks else " ".join(root.stripped_strings)
    return text[:1500]


def _page_context(
    url: str,
    html: bytes,
    record: ProductEvidence,
    expected_attributes: Sequence[str] = (),
    sells_in_inr: bool = True,
    page_role: str = "official_product",
) -> Dict[str, Any]:
    soup = BeautifulSoup(html, "html.parser")
    structured_product = _find_product(soup)
    product_json = structured_product or _hydration_product_data(soup)
    page_title = _text(soup.title.get_text(" ", strip=True) if soup.title else None) or record.product_name
    visible_text = _visible_description(soup)
    hidden_text = " ".join(
        " ".join(node.stripped_strings)
        for node in soup.select('[hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]')
    )[:1500]
    hydration_description = _text(product_json.get("description")) if structured_product is None and product_json else None
    if hydration_description:
        visible_text = " ".join((visible_text, hydration_description))
    visible_specs = _visible_specs_from_text(visible_text, expected_attributes)
    material_match = _MATERIAL.search(visible_text)
    cushioning_match = _CUSHION.search(visible_text)
    if material_match:
        visible_specs.setdefault("material", material_match.group(1).lower())
    if cushioning_match:
        visible_specs.setdefault("cushioning_spec", cushioning_match.group(1).lower())
    structured_payload = dict(product_json) if isinstance(product_json, dict) else {}
    structured_payload.setdefault("page_role", page_role)
    criteria_results = evaluate_criteria_on_page(
        visible_text=visible_text,
        hidden_text=hidden_text,
        structured_data=structured_product or structured_payload,
        criteria=expected_attributes,
        labels=record.schema_audit_labels,
        visible_specs=visible_specs,
    )
    record.visible_text = visible_text[:1500]
    record.hidden_text = hidden_text[:1500]
    record.structured_data = structured_payload
    record.criteria_results = criteria_results
    record.fetch_status = "clear" if not criteria_results else (
        "clear" if any(row["status"] == "clear" for row in criteria_results) else criteria_results[0]["status"]
    )
    return {
        "url": url,
        "title": page_title,
        "jsonld": json.dumps(product_json, ensure_ascii=False)[:1500] if product_json else "",
        "visible_text": visible_text,
        "hidden_text": hidden_text,
        "visible_specs": visible_specs,
        "visible_price": _extract_visible_inr_price(soup, sells_in_inr),
        "record": record,
    }


def _enrich_and_filter_with_gemini(
    contexts: List[Dict[str, Any]],
    category: str,
    api_key: str,
    warnings: List[str],
    expected_attributes: Sequence[str] = (),
    diagnostics: Optional[Dict[str, Any]] = None,
) -> List[ProductEvidence]:
    client = genai.Client(api_key=api_key)
    attrs = list(expected_attributes) or ["material", "specifications", "warranty"]
    items_payload = [
        {
            "index": idx,
            "url": ctx["url"],
            "title": ctx["title"],
            "jsonld": ctx["jsonld"],
            "visible_text": ctx["visible_text"],
        }
        for idx, ctx in enumerate(contexts)
    ]
    prompt = f"""
You are an e-commerce product auditor verifying crawled pages for the target category: '{category}'.

TASKS:
1. Set `is_valid_category` to true ONLY if the item genuinely belongs to '{category}' or one of its direct product subcategories (for example, running shoes, sneakers, sandals, walking shoes, slippers, clogs, or boots are valid for 'footwear'). Reject unrelated items, accessories (like socks/laces/bags for footwear), or different product categories (set `is_valid_category = false`).
2. For every true decision, copy a short exact `category_evidence` phrase from that page's supplied title, JSON-LD or visible text that demonstrates the requested category. Do not infer category membership from the brand or from unrelated recommendations on the page.
3. For valid items, extract concise visible values for these expected attributes: {json.dumps(attrs)}.
   Return them in `specs` as `[{{"attribute": "<name>", "value": "<concise string or null>"}}]`.

Crawled pages:
{json.dumps(items_payload, ensure_ascii=False)}
"""
    response = client.models.generate_content(
        model=Settings().gemini_model,
        contents=prompt,
        config=types.GenerateContentConfig(
            response_mime_type="application/json",
            response_schema=_AssessedBatchSchema,
            temperature=0.1,
        ),
    )
    payload = json.loads(response.text)
    by_index = {
        int(item["index"]): item
        for item in payload.get("products", [])
        if isinstance(item, dict) and "index" in item
    }
    kept: List[ProductEvidence] = []
    for idx, ctx in enumerate(contexts):
        record: ProductEvidence = ctx["record"]
        assessed = by_index.get(idx)
        if assessed is None:
            warnings.append("Unverified product excluded: category assessment omitted this page: " + record.source_url)
            continue
        if not assessed.get("is_valid_category", False):
            warnings.append(
                "Off-category product excluded ({}): {}".format(record.product_name, record.source_url)
            )
            continue
        category_evidence = str(assessed.get("category_evidence") or "").strip()
        source_text = " ".join((ctx.get("title", ""), ctx.get("jsonld", ""), ctx.get("visible_text", "")))
        normalized_quote = _normalize_evidence_text(category_evidence)
        normalized_source = _normalize_evidence_text(source_text)
        if (
            not category_evidence
            or not normalized_quote
            or normalized_quote not in normalized_source
            or not _has_category_terms(category, category_evidence)
        ):
            warnings.append("Unverified product excluded: category evidence was not present in the source page: " + record.source_url)
            continue

        merged_specs = dict(record.extracted_specs or {})
        visible_specs = dict(ctx.get("visible_specs") or {})
        for pair in assessed.get("specs", []) or []:
            if not isinstance(pair, dict):
                continue
            attr_name = str(pair.get("attribute") or "").strip().lower()
            val = _text(pair.get("value"))
            normalized_value = _normalize_evidence_text(val or "")
            visible_source = _normalize_evidence_text(ctx.get("visible_text", ""))
            if attr_name and val and normalized_value and normalized_value in visible_source:
                merged_specs[attr_name] = val
                visible_specs[attr_name] = val

        material = (
            merged_specs.get("material")
            or merged_specs.get("material_or_build")
            or merged_specs.get("upper_material")
            or record.material
        )
        cushioning = (
            merged_specs.get("cushioning_spec")
            or merged_specs.get("cushioning")
            or record.cushioning_spec
        )
        audit_labels = build_schema_audit_labels(
            record.structured_gaps,
            visible_specs,
            price=ctx.get("visible_price"),
            material=visible_specs.get("material"),
            cushioning_spec=visible_specs.get("cushioning_spec") or visible_specs.get("cushioning"),
        )
        for gap in record.structured_gaps or []:
            if gap not in ("product_jsonld", "name", "url", "price") and audit_labels.get(gap, "").lower().startswith("missing"):
                merged_specs.pop(gap, None)
                if gap == "material":
                    material = None
                elif gap in ("cushioning", "cushioning_spec"):
                    cushioning = None
        criteria_list = list(expected_attributes) or [
            row.get("criterion")
            for row in (record.criteria_results or [])
            if isinstance(row, dict) and row.get("criterion")
        ]
        updated_criteria = evaluate_criteria_on_page(
            visible_text=record.visible_text or ctx.get("visible_text", ""),
            hidden_text=record.hidden_text or ctx.get("hidden_text", ""),
            structured_data=record.structured_data,
            criteria=criteria_list,
            labels=audit_labels,
            visible_specs=visible_specs,
        )
        fetch_status = "clear" if not updated_criteria else (
            "clear" if any(row["status"] == "clear" for row in updated_criteria) else updated_criteria[0]["status"]
        )
        kept.append(
            replace(
                record,
                material=material,
                cushioning_spec=cushioning,
                extracted_specs=merged_specs,
                schema_audit_labels=audit_labels,
                criteria_results=updated_criteria,
                fetch_status=fetch_status,
            )
        )
    if diagnostics is not None:
        diagnostics["category_filter"] = {
            "status": "gemini_assessed",
            "verified": len(kept),
            "excluded_unverified_or_off_category": len(contexts) - len(kept),
        }
    return kept


def _inspect_non_pdp_page(
    url: str,
    html: bytes,
    criteria: Sequence[str],
    page_role: str,
    source_type: SourceType,
) -> ProductEvidence:
    """Inspect a winner page or collection page using strictly separated visible, hidden, and structured layers."""
    soup = BeautifulSoup(html, "html.parser")
    structured_product = _find_product(soup)
    product_json = structured_product or _hydration_product_data(soup) or {}
    h1 = soup.find("h1")
    title = (
        _text(product_json.get("name"))
        or _text(_meta(soup, "og:title"))
        or _text(h1.get_text(" ", strip=True) if h1 else None)
        or _text(soup.title.get_text(" ", strip=True) if soup.title else None)
        or url
    )
    visible_text = _visible_description(soup)
    hidden_text = " ".join(
        " ".join(node.stripped_strings)
        for node in soup.select('[hidden], [aria-hidden="true"], [style*="display:none"], [style*="display: none"]')
    )[:1500]
    structured_payload = dict(product_json) if isinstance(product_json, dict) else {}
    structured_payload["page_role"] = page_role
    criteria_results = evaluate_criteria_on_page(
        visible_text=visible_text,
        hidden_text=hidden_text,
        structured_data=structured_payload,
        criteria=criteria,
    )
    specs = {
        row["criterion"]: row["visible_value"] or row["schema_value"]
        for row in criteria_results
        if row["visible_value"] or row["schema_value"]
    }
    gaps = [
        row["criterion"]
        for row in criteria_results
        if row["status"] in ("not_found", "unclear", "hidden", "fetch_failed")
    ]
    fetch_status = "clear" if not criteria_results else (
        "clear" if any(row["status"] == "clear" for row in criteria_results) else criteria_results[0]["status"]
    )
    return ProductEvidence(
        source_url=url,
        product_name=title[:200],
        price=_offer_price(structured_payload, True) or _extract_visible_inr_price(soup, True),
        material=specs.get("material"),
        cushioning_spec=specs.get("cushioning_spec") or specs.get("cushioning"),
        freshness_date=datetime.now(IST).date(),
        structured_gaps=gaps,
        source_type=source_type,
        extracted_specs=specs,
        schema_audit_labels=build_schema_audit_labels(gaps, specs),
        evidence_method=page_role[:32],
        confidence=0.85 if structured_product else 0.7,
        visible_text=visible_text[:1500],
        hidden_text=hidden_text[:1500],
        structured_data=structured_payload,
        criteria_results=criteria_results,
        fetch_status=fetch_status,
    )


def _make_fetch_failed_record(
    url: str,
    criteria: Sequence[str],
    page_role: str,
    source_type: SourceType,
    error_msg: str,
) -> ProductEvidence:
    return ProductEvidence(
        source_url=url,
        product_name=(url.rstrip("/").rsplit("/", 1)[-1] or url)[:200],
        price=None,
        material=None,
        cushioning_spec=None,
        freshness_date=datetime.now(IST).date(),
        structured_gaps=list(criteria),
        source_type=source_type,
        extracted_specs={},
        schema_audit_labels={},
        evidence_method="fetch_failed",
        confidence=0.0,
        visible_text="",
        hidden_text="",
        structured_data={"page_role": page_role, "fetch_error": error_msg[:300]},
        criteria_results=[{"criterion": c, "status": "fetch_failed", "visible_value": None, "hidden_value": None, "schema_value": None, "label": ""} for c in criteria],
        fetch_status="fetch_failed",
    )


def collect_official_evidence(
    fetcher: SafeFetcher,
    brand: BrandSource,
    category: str,
    settings: Settings,
    target_url: Optional[str] = None,
    expected_attributes: Optional[Sequence[str]] = None,
    criteria: Optional[Sequence[str]] = None,
    winner_urls: Optional[Sequence[str]] = None,
    collection_urls: Optional[Sequence[str]] = None,
    extra_urls: Optional[Sequence[str]] = None,
    cooldown_pool: Optional[KeyCooldownPool] = None,
) -> EvidenceResult:
    """Never raises for site problems: failures become warnings and typed fetch_failed records."""
    result = EvidenceResult()
    api_keys = configured_gemini_api_keys()
    active_criteria = list(
        dict.fromkeys(
            str(attr).strip().lower()
            for attr in (criteria if criteria is not None else (expected_attributes or ()))
            if str(attr).strip()
        )
    )
    result.diagnostics = {
        "robots": {"status": "not_attempted"},
        "sitemap": {"status": "not_attempted", "attempted": [], "candidate_urls": 0},
        "search_grounding": {"status": "not_attempted"},
        "static_crawl": {"status": "not_attempted", "product_pages_attempted": 0, "product_pages_fetched": 0},
        "rendered_crawl": {"status": "not_attempted", "product_pages_attempted": 0, "product_pages_fetched": 0, "product_pages_failed": 0},
        "category_filter": {"status": "not_attempted"},
        "criteria_checked": active_criteria,
        "failed_fetches": [],
    }
    if not brand.sells_in_inr:
        result.warnings.append(
            "{}: configured official store does not price in INR; "
            "non-INR prices are discarded.".format(brand.name)
        )
    crawled_contexts: List[Dict[str, Any]] = []
    local_gate_applied = False
    try:
        urls = discover_product_urls(
            fetcher, brand, category, settings, result.warnings, target_url=target_url,
            diagnostics=result.diagnostics,
            cooldown_pool=cooldown_pool,
        )
        for extra in extra_urls or ():
            if extra and extra not in urls:
                urls.insert(0, extra)
        if not urls:
            result.warnings.append("No product URLs were found in sitemaps, storefront, or search index.")
            if result.diagnostics.get("category_filter", {}).get("status") == "not_attempted":
                result.diagnostics["category_filter"] = {"status": "not_attempted", "reason": "No candidate product URLs were discovered."}
        # Discovery can return up to 40 candidates when category selection is
        # unavailable. Bound fallback fetches to three attempts per desired PDP
        # so mixed-category sitemaps cannot consume the whole pipeline budget.
        crawl_attempt_limit = max(settings.max_products, settings.max_products * 2)
        urls_to_crawl = urls[:crawl_attempt_limit]
        result.diagnostics["static_crawl"]["candidate_urls"] = len(urls)
        result.diagnostics["static_crawl"]["candidate_urls_deferred"] = max(
            0, len(urls) - len(urls_to_crawl)
        )
        for url in urls_to_crawl:
            if fetcher.deadline.remaining() <= 1.0:
                result.warnings.append("Time budget reached during page inspection; saved partial product evidence.")
                break
            try:
                result.diagnostics["static_crawl"]["product_pages_attempted"] = result.diagnostics["static_crawl"].get("product_pages_attempted", 0) + 1
                try:
                    final_url, body = fetcher.get(url)
                    result.diagnostics["static_crawl"]["product_pages_fetched"] = result.diagnostics["static_crawl"].get("product_pages_fetched", 0) + 1
                except FetchError as exc:
                    if exc.status_code not in (403, 503):
                        raise
                    result.diagnostics["rendered_crawl"]["product_pages_attempted"] = (
                        result.diagnostics["rendered_crawl"].get("product_pages_attempted", 0) + 1
                    )
                    try:
                        final_url, body = fetcher.get_rendered(url)
                        result.diagnostics["rendered_crawl"]["product_pages_fetched"] = (
                            result.diagnostics["rendered_crawl"].get("product_pages_fetched", 0) + 1
                        )
                    except FetchError as rendered_exc:
                        result.diagnostics["rendered_crawl"]["product_pages_failed"] = (
                            result.diagnostics["rendered_crawl"].get("product_pages_failed", 0) + 1
                        )
                        result.diagnostics["rendered_crawl"]["last_failure"] = str(rendered_exc)
                        raise
                if len(final_url) > 2048:
                    result.warnings.append("Redirected URL exceeded length limit: " + url)
                    continue
                record = extract_product(
                    final_url, body, brand, expected_attributes=active_criteria
                )
                if record is None and _needs_js_fallback(body):
                    result.diagnostics["rendered_crawl"]["product_pages_attempted"] = (
                        result.diagnostics["rendered_crawl"].get("product_pages_attempted", 0) + 1
                    )
                    try:
                        final_url, body = fetcher.get_rendered(url)
                        result.diagnostics["rendered_crawl"]["product_pages_fetched"] = (
                            result.diagnostics["rendered_crawl"].get("product_pages_fetched", 0) + 1
                        )
                        if len(final_url) <= 2048:
                            record = extract_product(
                                final_url, body, brand, expected_attributes=active_criteria
                            )
                    except FetchError as pw_exc:
                        result.diagnostics["rendered_crawl"]["product_pages_failed"] = (
                            result.diagnostics["rendered_crawl"].get("product_pages_failed", 0) + 1
                        )
                        result.diagnostics["rendered_crawl"]["last_failure"] = str(pw_exc)
                        logger.warning("Playwright product fallback skipped for %s (%s)", url, pw_exc)
            except FetchError as exc:
                result.warnings.append("Product page skipped ({}): {}".format(exc, url))
                result.diagnostics["failed_fetches"].append({"url": url, "error": str(exc), "page_role": "official_product"})
                result.auxiliary_records.append(
                    _make_fetch_failed_record(url, active_criteria, "official_product", SourceType.OFFICIAL, str(exc))
                )
                continue
            except DeadlineExceeded:
                raise
            except Exception:
                logger.exception("could not parse %s", url)
                result.warnings.append("Product page could not be parsed: " + url)
                continue
            if record is None:
                result.warnings.append("Page rejected by product DOM classifier: " + url)
            else:
                if not api_keys and not _locally_matches_category(category, record.product_name, final_url):
                    result.warnings.append("Unverified product excluded by local category gate: " + final_url)
                    result.diagnostics["category_filter"].setdefault("excluded_unverified", 0)
                    result.diagnostics["category_filter"]["excluded_unverified"] += 1
                    result.diagnostics["category_filter"].update({
                        "status": "local_conservative_gate",
                        "reason": "AI category assessment unavailable; product name and URL did not confirm the requested category.",
                    })
                    local_gate_applied = True
                else:
                    crawled_contexts.append(
                        _page_context(
                            final_url,
                            body,
                            record,
                            expected_attributes=active_criteria,
                            sells_in_inr=brand.sells_in_inr,
                            page_role="official_product",
                        )
                    )
                    if not api_keys:
                        result.diagnostics["category_filter"]["status"] = "local_conservative_gate"
                        result.diagnostics["category_filter"]["verified"] = len(crawled_contexts)
                        local_gate_applied = True
                        if len(crawled_contexts) >= settings.max_products:
                            break

        # Inspect official collection pages separately so collection messaging is evaluated too.
        col_candidates: List[str] = []
        if target_url and not brand.product_path.search(urlsplit(target_url).path):
            col_candidates.append(target_url)
        for cu in collection_urls or ():
            if cu and cu not in col_candidates:
                col_candidates.append(cu)
        for col_url in col_candidates[:2]:
            try:
                fetcher.deadline.check()
                c_final, c_body = fetcher.get(col_url)
                result.auxiliary_records.append(
                    _inspect_non_pdp_page(c_final, c_body, active_criteria, "official_collection", SourceType.OFFICIAL)
                )
            except FetchError as exc:
                result.auxiliary_records.append(
                    _make_fetch_failed_record(col_url, active_criteria, "official_collection", SourceType.OFFICIAL, str(exc))
                )
            except DeadlineExceeded:
                raise
            except Exception:
                continue

        # Inspect winner / cited competitor pages so diagnosis can compare evidence fairly.
        clean_winner_urls = [
            w for w in dict.fromkeys(winner_urls or ())
            if isinstance(w, str) and w.startswith(("https://", "http://"))
        ][:4]
        if clean_winner_urls:
            winner_hosts = {urlsplit(w).netloc.lower() for w in clean_winner_urls if urlsplit(w).netloc}
            winner_fetcher = SafeFetcher(fetcher._client, settings, winner_hosts, fetcher.deadline)
            for w_url in clean_winner_urls:
                try:
                    fetcher.deadline.check()
                    w_final, w_body = winner_fetcher.get(w_url)
                    result.auxiliary_records.append(
                        _inspect_non_pdp_page(w_final, w_body, active_criteria, "winner_page", SourceType.MARKETPLACE)
                    )
                except FetchError as exc:
                    result.auxiliary_records.append(
                        _make_fetch_failed_record(w_url, active_criteria, "winner_page", SourceType.MARKETPLACE, str(exc))
                    )
                except DeadlineExceeded:
                    raise
                except Exception:
                    continue
    except DeadlineExceeded:
        result.warnings.append("Time budget reached; evidence is incomplete.")
    except FetchError as exc:
        result.warnings.append("Could not read robots.txt ({}); site not crawled.".format(exc))

    if crawled_contexts:
        if api_keys:
            try:
                fetcher.deadline.check()
                result.records = _try_gemini_keys(
                    api_keys,
                    lambda key: _enrich_and_filter_with_gemini(
                        crawled_contexts,
                        category,
                        key,
                        result.warnings,
                        expected_attributes=active_criteria,
                        diagnostics=result.diagnostics,
                    ),
                    cooldown_pool=cooldown_pool,
                )
                return result
            except DeadlineExceeded:
                result.warnings.append("Time budget reached before AI specification enrichment.")
            except Exception as exc:
                logger.warning("Gemini batched product assessment failed (%s); applying conservative local category gate.", exc)
                result.warnings.append("AI category assessment unavailable; using conservative local category checks.")
        result.records = (
            [ctx["record"] for ctx in crawled_contexts]
            if local_gate_applied and not api_keys
            else _locally_filter_contexts(crawled_contexts, category, result.warnings, result.diagnostics)
        )
        result.records = result.records[: settings.max_products]
    return result
