"""Regex cleaning of messy INR price strings.

Returns None rather than guessing when a string is ambiguous or not in rupees.
"""
import re
from decimal import Decimal
from typing import Optional, Union

MAX_PRICE = Decimal("1000000")  # sanity bound for INR product prices
_FOREIGN = re.compile(r"[$€£¥]|\b(?:USD|EUR|GBP|AED|SGD)\b", re.IGNORECASE)
_INR_MARK = re.compile(r"₹|(?<![A-Za-z])(?:Rs\.?|INR)(?![A-Za-z])", re.IGNORECASE)
_AMOUNT = re.compile(
    r"(?<![\d.,])"
    r"((?:\d{1,3}(?:,\d{2,3})+|\d+)(?:\.\d{1,2})?)"  # 2999 | 2,999.00 | 1,23,456
    r"(?![.,]?\d)(?!\s*%)"
)
_MARKED_AMOUNT = re.compile("¤\\s*" + _AMOUNT.pattern)


def has_inr_marker(text: str) -> bool:
    return bool(_INR_MARK.search(text))


def clean_inr_price(raw: Union[str, int, float, Decimal, None]) -> Optional[Decimal]:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float, Decimal)):
        candidates = {Decimal(str(raw))}
    else:
        if _FOREIGN.search(raw):
            return None
        text = _INR_MARK.sub(" ¤ ", raw)
        # Amounts next to a rupee marker win over stray numbers such as sizes.
        found = _MARKED_AMOUNT.findall(text) or _AMOUNT.findall(text)
        candidates = {Decimal(value.replace(",", "")) for value in found}
    if len(candidates) != 1:  # e.g. MRP and offer price in one string
        return None
    price = candidates.pop()
    if not price.is_finite() or not (0 < price <= MAX_PRICE):
        return None
    price = price.quantize(Decimal("0.01"))
    return price if price > 0 else None  # 0.001 would round down to zero
