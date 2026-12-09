"""Per-run Gemini API key cooldown manager for fast failover on 429 / 401 / 403."""
import threading
import time
from typing import Dict, List, Optional, Sequence, Tuple


def classify_gemini_key_error(exc: Exception) -> Tuple[bool, str, str]:
    """Classify Gemini API errors into cooldown scope and reason.

    Returns (should_cooldown, scope, reason) where scope is 'all' or 'search'.
    - 401 / 403 / invalid key -> permanent-for-run ('all')
    - 429 / RESOURCE_EXHAUSTED -> quota exhaustion ('search' if search scope requested, else 'all')
    """
    code = getattr(exc, "code", None) or getattr(exc, "status_code", None)
    message = str(exc or "").lower()

    is_auth = code in (401, 403) or any(
        marker in message
        for marker in (
            "api_key_invalid",
            "api key not valid",
            "invalid api key",
            "permission_denied",
            "unauthorized",
            "401",
            "403",
        )
    )
    if is_auth:
        return True, "all", "auth_rejected"

    is_quota = str(code) == "429" or any(
        marker in message
        for marker in ("429", "resource_exhausted", "rate limit", "quota")
    )
    if is_quota:
        return True, "quota", "quota_exhausted"

    return False, "", ""


class KeyCooldownPool:
    """Thread-safe per-run cooldown tracker across configured Gemini API keys."""

    def __init__(
        self,
        api_keys: Sequence[str],
        quota_cooldown_s: float = 120.0,
        auth_cooldown_s: float = 3600.0,
    ) -> None:
        self._keys: List[str] = list(
            dict.fromkeys(k.strip() for k in api_keys if isinstance(k, str) and k.strip())
        )
        self._quota_cooldown_s = max(1.0, float(quota_cooldown_s))
        self._auth_cooldown_s = max(1.0, float(auth_cooldown_s))
        self._cooldowns: Dict[Tuple[str, str], Tuple[float, str]] = {}
        self._lock = threading.Lock()

    @property
    def keys(self) -> List[str]:
        return list(self._keys)

    def is_cooled_down(self, api_key: str, scope: str = "all") -> bool:
        now = time.monotonic()
        with self._lock:
            for check_scope in ("all", scope) if scope != "all" else ("all",):
                entry = self._cooldowns.get((api_key, check_scope))
                if entry and entry[0] > now:
                    return True
        return False

    def mark_failure(
        self, api_key: str, exc: Exception, scope: str = "all"
    ) -> Optional[str]:
        """Put a key in cooldown if exc indicates 429/401/403. Returns reason or None."""
        should_cool, err_scope, reason = classify_gemini_key_error(exc)
        if not should_cool:
            return None
        target_scope = "all" if err_scope == "all" else scope
        duration = self._auth_cooldown_s if reason == "auth_rejected" else self._quota_cooldown_s
        expires_at = time.monotonic() + duration
        with self._lock:
            self._cooldowns[(api_key, target_scope)] = (expires_at, reason)
        return reason

    def available_keys(
        self, scope: str = "all", start_index: int = 0
    ) -> List[Tuple[int, str]]:
        """Return active non-cooled-down (index, key) pairs starting from `start_index`."""
        if not self._keys:
            return []
        ordered = [
            ((start_index + offset) % len(self._keys), self._keys[(start_index + offset) % len(self._keys)])
            for offset in range(len(self._keys))
        ]
        return [(idx, key) for idx, key in ordered if not self.is_cooled_down(key, scope=scope)]

    def status_snapshot(self) -> Dict[str, str]:
        """Safe diagnostic snapshot masking raw secrets."""
        now = time.monotonic()
        snapshot: Dict[str, str] = {}
        with self._lock:
            for idx, key in enumerate(self._keys, start=1):
                reasons = [
                    f"{sc}:{rsn}"
                    for (k, sc), (exp, rsn) in self._cooldowns.items()
                    if k == key and exp > now
                ]
                snapshot[f"key_{idx}"] = ", ".join(reasons) if reasons else "ready"
        return snapshot
