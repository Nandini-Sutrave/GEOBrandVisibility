"""Server-side registry of verified official sources.

This is also the SSRF allowlist: Agent 3 only ever contacts these hosts, and no
raw URL or hostname is accepted from API clients. Add a domain only after confirming
that the brand owns it; lookalike "outlet" stores are common. Dynamic profiles
carry a candidate origin but do not allow crawling until its ownership is verified.
"""
import re
from dataclasses import dataclass, replace
from typing import Optional, Pattern, Tuple
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


_TRACKING_QUERY_EXACT = frozenset({
    "srsltid", "gad_source", "gad_campaignid", "gbraid", "gclid", "irclickid",
    "sharedid", "irpid", "irgwc", "afsrc", "fbclid", "msclkid",
})


def normalize_target_url(target_url: str) -> str:
    """Canonicalize an HTTPS storefront URL and remove common tracking parameters."""
    parts = urlsplit(target_url)
    query = urlencode([
        (key, value) for key, value in parse_qsl(parts.query, keep_blank_values=True)
        if key.lower() not in _TRACKING_QUERY_EXACT and not key.lower().startswith("utm_")
    ], doseq=True)
    return urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path, query, ""))


@dataclass(frozen=True)
class BrandSource:
    name: str
    aliases: Tuple[str, ...]
    origin: str  # candidate origin for robots.txt and sitemap discovery
    allowed_hosts: Tuple[str, ...]
    product_path: Pattern[str]
    sells_in_inr: bool
    dynamic: bool = False
    sitemap_paths: Tuple[str, ...] = ("/sitemap.xml",)


BRANDS = (
    BrandSource(
        name="Campus",
        aliases=("campus", "campus shoes", "campus activewear"),
        origin="https://www.campusshoes.com",
        allowed_hosts=("www.campusshoes.com", "campusshoes.com"),
        product_path=re.compile(r"^/(?:collections/[^/]+/)?products/[^/]+/?$"),
        sells_in_inr=True,
    ),
    BrandSource(
        name="Bata",
        aliases=("bata", "bata india"),
        origin="https://www.bata.com",
        allowed_hosts=("www.bata.com", "bata.com"),
        # Bata India does not use /products/. Its product pages look like
        # /in/<slug>-500_<code>.html, sometimes under category folders.
        product_path=re.compile(r"^/in/(?:[^/]+/)*[^/]*-500_[^/]+\.html$"),
        sells_in_inr=True,
        sitemap_paths=("/sitemap.xml", "/sitemap_index.xml"),
    ),
    BrandSource(
        name="Puma",
        aliases=("puma", "puma india"),
        origin="https://in.puma.com",
        allowed_hosts=("in.puma.com",),
        product_path=re.compile(r"^(?:/(?:in/en/)?pd/[^/]+/[^/]+/?|/products/[^/]+/?)$", re.I),
        sells_in_inr=True,
        sitemap_paths=("/sitemap.xml", "/sitemap_index.xml"),
    ),
    BrandSource(
        name="Decathlon",
        aliases=("decathlon", "decathlon india"),
        origin="https://www.decathlon.in",
        allowed_hosts=("www.decathlon.in", "decathlon.in"),
        product_path=re.compile(r"^/(?:p/[^/]+(?:/[^/]+)?|products/[^/]+|product/[^/]+)/?$", re.I),
        sells_in_inr=True,
        sitemap_paths=("/sitemap.xml", "/sitemap_index.xml"),
    ),
    BrandSource(
        name="Woodland",
        aliases=("woodland", "woodland worldwide"),
        origin="https://www.woodlandworldwide.com",
        allowed_hosts=("www.woodlandworldwide.com", "woodlandworldwide.com"),
        product_path=re.compile(r"^/(?:product|products)/[^/]+/?$|^/[^/]*-p\d+/?$", re.I),
        sells_in_inr=True,
        sitemap_paths=("/sitemap.xml", "/sitemap_index.xml"),
    ),
    BrandSource(
        name="Keen",
        aliases=("keen", "keen footwear"),
        # Global (non-INR) store: no official Indian storefront has been confirmed.
        origin="https://www.keenfootwear.com",
        allowed_hosts=("www.keenfootwear.com", "keenfootwear.com"),
        product_path=re.compile(r"^/(?:collections/[^/]+/)?products/[^/]+/?$"),
        sells_in_inr=False,
    ),
)

def target_origin_and_hosts(target_url: str) -> Tuple[str, Tuple[str, ...]]:
    """Extract canonical HTTPS origin and allowed hostnames from a target URL."""
    parts = urlsplit(target_url)
    host = (parts.hostname or "").lower().rstrip(".")
    if not host:
        return "", ()
    hosts = [host]
    if host.startswith("www."):
        bare = host[4:]
        if bare:
            hosts.append(bare)
    elif host.count(".") == 1:
        hosts.append("www." + host)
    return "https://" + host, tuple(dict.fromkeys(hosts))


def resolve_brand(raw_name: str, target_url: Optional[str] = None) -> BrandSource:
    key = " ".join(raw_name.lower().split())
    configured = next((brand for brand in BRANDS if key in brand.aliases), None)

    if target_url:
        target_origin, target_hosts = target_origin_and_hosts(target_url)
        if configured is not None:
            # A brand label never authorizes crawling an arbitrary user-supplied
            # host. Keep configured official hosts unless the target matches them.
            if not set(configured.allowed_hosts).intersection(target_hosts):
                return configured
            merged_hosts = tuple(dict.fromkeys((*configured.allowed_hosts, *target_hosts)))
            return replace(
                configured,
                origin=target_origin or configured.origin,
                allowed_hosts=merged_hosts,
            )
        name = " ".join(raw_name.split()).title()
        return BrandSource(
            name=name,
            aliases=(key,),
            origin=target_origin,
            allowed_hosts=target_hosts,
            product_path=re.compile(
                r"^/(?:(?:in|en)/(?:en/)?)?(?:(?:collections/[^/]+/)?products/[^/]+/?|(?:product|pd|t)/(?:[^/]+/){1,2}[^/]+/?)$"
            ),
            sells_in_inr=True,
            dynamic=False,
        )

    if configured is not None:
        return configured

    name = " ".join(raw_name.split()).title()
    slug = re.sub(r"[^a-z0-9]+", "-", key).strip("-")[:63].rstrip("-") or "brand"
    return BrandSource(
        name=name,
        aliases=(key,),
        origin="https://www.{}.com".format(slug),
        allowed_hosts=(),
        product_path=re.compile(r"^/(?:collections/[^/]+/)?products/[^/]+/?$"),
        sells_in_inr=True,
        dynamic=True,
    )
