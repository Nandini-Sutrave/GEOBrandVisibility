"""Cooperative time budget shared by all pipeline stages."""
import time


class DeadlineExceeded(Exception):
    pass


class Deadline:
    def __init__(self, seconds: float) -> None:
        self._expires = time.monotonic() + seconds

    def remaining(self) -> float:
        return max(0.0, self._expires - time.monotonic())

    def check(self) -> None:
        if self.remaining() <= 0:
            raise DeadlineExceeded()
