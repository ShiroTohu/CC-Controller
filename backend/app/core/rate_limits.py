"""Bounded single-worker token buckets. Never evict active limits to admit abuse."""

from dataclasses import dataclass
from time import monotonic
from fastapi import HTTPException


@dataclass
class Bucket:
    tokens: float
    updated: float


class RateLimits:
    def __init__(self):
        self.buckets: dict[tuple, Bucket] = {}

    def consume(
        self, key: tuple, limit: int, period: float = 60, burst: int | None = None
    ):
        now = monotonic()
        capacity = burst or limit
        bucket = self.buckets.get(key)
        if bucket is None:
            if len(self.buckets) >= 10000:
                self.buckets = {
                    key: value
                    for key, value in self.buckets.items()
                    if now - value.updated < 3600
                }
                if len(self.buckets) >= 10000:
                    raise HTTPException(
                        429,
                        "Rate limit capacity reached",
                        headers={"Retry-After": "60"},
                    )
            bucket = self.buckets[key] = Bucket(float(capacity), now)
        bucket.tokens = min(
            float(capacity),
            bucket.tokens + max(0, now - bucket.updated) * limit / period,
        )
        bucket.updated = now
        if bucket.tokens < 1:
            retry = max(1, int((1 - bucket.tokens) * period / limit) + 1)
            raise HTTPException(
                429, "Rate limit exceeded", headers={"Retry-After": str(retry)}
            )
        bucket.tokens -= 1


rate_limits = RateLimits()
