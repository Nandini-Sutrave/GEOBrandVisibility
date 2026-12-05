"""Outbound HTTP with an allowlist, size cap, redirect cap and deadline."""
import ipaddress
import socket
from typing import FrozenSet, Sequence, Tuple
from urllib.parse import urljoin, urlsplit

import httpx

from app.config import Settings
from app.services.deadline import Deadline


_BLOCKED_NETWORKS = (
    ipaddress.ip_network("127.0.0.0/8"),
    ipaddress.ip_network("10.0.0.0/8"),
    ipaddress.ip_network("172.16.0.0/12"),
    ipaddress.ip_network("192.168.0.0/16"),
    ipaddress.ip_network("169.254.0.0/16"),
    ipaddress.ip_network("::1/128"),
    ipaddress.ip_network("fc00::/7"),
    ipaddress.ip_network("fe80::/10"),
)


def is_blocked_ip(raw_ip: str) -> bool:
    try:
        ip = ipaddress.ip_address(raw_ip.split("%", 1)[0])
    except ValueError:
        return True
    return (not ip.is_global) or any(ip in net for net in _BLOCKED_NETWORKS)


class FetchError(Exception):
    def __init__(self, message: str, status_code: int = 0) -> None:
        super().__init__(message)
        self.status_code = status_code


class SafeFetcher:
    def __init__(
        self,
        client: httpx.Client,
        settings: Settings,
        allowed_hosts: Sequence[str],
        deadline: Deadline,
    ) -> None:
        self._client = client
        self._settings = settings
        self._allowed = {host.lower().rstrip(".") for host in allowed_hosts if host}
        self.deadline = deadline

    @property
    def allowed_hosts(self) -> FrozenSet[str]:
        return frozenset(self._allowed)

    def is_allowed(self, url: str) -> bool:
        try:
            parts = urlsplit(url)
            host = (parts.hostname or "").lower().rstrip(".")
            if (
                parts.scheme != "https"
                or host not in self._allowed
                or parts.port not in (None, 443)
                or parts.username is not None
                or parts.password is not None
            ):
                return False
            try:
                ip = ipaddress.ip_address(host)
            except ValueError:
                return True
            return not is_blocked_ip(str(ip))
        except ValueError:
            return False

    def resolve_grounding_redirect(self, redirect_url: str) -> str:
        """Safely resolve a Vertex AI Search grounding redirect URL into an allowlisted URL.

        Never follows redirects automatically or contacts arbitrary third-party hosts:
        only `https://vertexaisearch.cloud.google.com/grounding-api-redirect/...` is
        inspected via a non-redirecting request, and the resulting `Location` target is
        returned ONLY if `self.is_allowed(target)` passes.
        """
        try:
            parts = urlsplit(redirect_url.strip())
        except ValueError:
            return ""
        if (
            parts.scheme.lower() != "https"
            or (parts.hostname or "").lower() != "vertexaisearch.cloud.google.com"
            or not parts.path.startswith("/grounding-api-redirect/")
        ):
            return redirect_url if self.is_allowed(redirect_url) else ""

        self.deadline.check()
        remaining = self.deadline.remaining()
        timeout = httpx.Timeout(
            min(self._settings.http_read_timeout_s, remaining),
            connect=min(self._settings.http_connect_timeout_s, remaining),
        )
        headers = {"User-Agent": self._settings.http_user_agent}
        try:
            response = self._client.head(
                redirect_url, headers=headers, timeout=timeout, follow_redirects=False
            )
            if response.status_code == 405:
                with self._client.stream(
                    "GET", redirect_url, headers=headers, timeout=timeout, follow_redirects=False
                ) as get_resp:
                    location = get_resp.headers.get("location", "")
            else:
                location = response.headers.get("location", "")
            if not location:
                return ""
            candidate = urljoin(redirect_url, location.strip())
            return candidate if self.is_allowed(candidate) else ""
        except (httpx.HTTPError, httpx.InvalidURL, ValueError):
            return ""

    def is_safe_browser_request(self, url: str) -> bool:
        """Validate Playwright route URLs against allowed_hosts and private IP blocks."""
        if not self.is_allowed(url):
            return False
        host = (urlsplit(url).hostname or "").lower().rstrip(".")
        try:
            addresses = {
                info[4][0]
                for info in socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
            }
        except OSError:
            return False
        return bool(addresses) and all(not is_blocked_ip(addr) for addr in addresses)

    def get_rendered(self, url: str) -> Tuple[str, bytes]:
        """SSRF-safe headless Playwright fallback bounded by the pipeline Deadline."""
        if not self.is_allowed(url):
            raise FetchError("blocked URL outside the official allowlist")
        self.deadline.check()
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise FetchError("playwright fallback unavailable: package not installed") from exc

        timeout_ms = max(
            1000,
            min(int(self._settings.http_read_timeout_s * 2000), int(self.deadline.remaining() * 1000)),
        )
        try:
            with sync_playwright() as p:
                browser = p.chromium.launch(headless=True, timeout=timeout_ms)
                try:
                    context = browser.new_context(user_agent=self._settings.http_user_agent)
                    page = context.new_page()

                    def handle_route(route) -> None:
                        req_url = route.request.url
                        if self.is_safe_browser_request(req_url):
                            route.continue_()
                        else:
                            route.abort("blockedbyclient")

                    page.route("**/*", handle_route)
                    response = page.goto(url, wait_until="domcontentloaded", timeout=timeout_ms)
                    self.deadline.check()
                    final_url = page.url or url
                    if not self.is_allowed(final_url):
                        raise FetchError("blocked redirect outside the official allowlist")
                    if response is not None and response.status >= 400:
                        raise FetchError("HTTP {}".format(response.status), response.status)
                    html = page.content().encode("utf-8", errors="ignore")
                    if len(html) > self._settings.http_max_bytes:
                        raise FetchError("response exceeds the size limit")
                    return final_url, html
                finally:
                    browser.close()
        except FetchError:
            raise
        except Exception as exc:
            self.deadline.check()
            raise FetchError("playwright fallback failed ({})".format(type(exc).__name__)) from exc

    def get(self, url: str) -> Tuple[str, bytes]:
        """Return (final_url, body). Raises FetchError or DeadlineExceeded."""
        for _ in range(self._settings.http_max_redirects + 1):
            if not self.is_allowed(url):
                raise FetchError("blocked URL outside the official allowlist")
            self.deadline.check()
            remaining = self.deadline.remaining()
            timeout = httpx.Timeout(
                min(self._settings.http_read_timeout_s, remaining),
                connect=min(self._settings.http_connect_timeout_s, remaining),
            )
            headers = {
                "User-Agent": self._settings.http_user_agent,
                "Accept-Encoding": "identity",
            }
            try:
                with self._client.stream(
                    "GET", url, headers=headers, timeout=timeout, follow_redirects=False
                ) as response:
                    if response.is_redirect:
                        url = urljoin(url, response.headers.get("location", ""))
                        continue
                    if response.status_code != 200:
                        raise FetchError(
                            "HTTP {}".format(response.status_code), response.status_code
                        )
                    body = bytearray()
                    for chunk in response.iter_bytes():
                        body.extend(chunk)
                        if len(body) > self._settings.http_max_bytes:
                            raise FetchError("response exceeds the size limit")
                        self.deadline.check()  # stops slow-trickle responses
                    return url, bytes(body)
            except httpx.TimeoutException:
                self.deadline.check()
                raise FetchError("request timed out")
            except (httpx.HTTPError, httpx.InvalidURL, ValueError) as exc:
                raise FetchError("request failed ({})".format(type(exc).__name__))
        raise FetchError("too many redirects")
