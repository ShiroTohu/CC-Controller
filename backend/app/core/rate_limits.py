"""Bounded single-worker token buckets. Never evict active limits to admit abuse."""

from dataclasses import dataclass
from time import monotonic
from threading import RLock
from fastapi import HTTPException

# Manual actions produce an acknowledgement, an immediate pose and occasionally
# background poses, while bounded block/log uploads and heartbeats continue.
MANUAL_FRAME_LIMIT = 3200
MANUAL_TELEMETRY_LIMIT = 2000


@dataclass
class Bucket:
    tokens: float
    updated: float


class RateLimits:
    def __init__(self):
        self.buckets: dict[tuple, Bucket] = {}
        self._lock = RLock()

    def consume(
        self,
        key: tuple,
        limit: int,
        period: float = 60,
        burst: int | None = None,
        amount: int = 1,
    ):
        with self._lock:
            self._consume(key, limit, period, burst, amount)

    def consume_many(self, requests):
        """Reserve an observation batch across device/user/org buckets atomically."""
        with self._lock:
            previous = {}
            for key, _, _, _ in requests:
                bucket = self.buckets.get(key)
                previous[key] = (
                    Bucket(bucket.tokens, bucket.updated) if bucket else None
                )
            try:
                for key, limit, burst, amount in requests:
                    self._consume(key, limit, burst=burst, amount=amount)
            except HTTPException:
                for key, bucket in previous.items():
                    if bucket is None:
                        self.buckets.pop(key, None)
                    else:
                        self.buckets[key] = bucket
                raise

    def _consume(
        self,
        key: tuple,
        limit: int,
        period: float = 60,
        burst: int | None = None,
        amount: int = 1,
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
        if bucket.tokens < amount:
            retry = max(1, int((amount - bucket.tokens) * period / limit) + 1)
            raise HTTPException(
                429,
                "Rate limit exceeded",
                headers={"Retry-After": str(retry), "X-RateLimit-Scope": str(key[0])},
            )
        bucket.tokens -= amount


rate_limits = RateLimits()


def block_upload_burst(limit: int, minimum: int) -> int:
    """Allow one second of configured throughput, retaining legacy small bursts."""
    return max(minimum, (limit + 59) // 60)
