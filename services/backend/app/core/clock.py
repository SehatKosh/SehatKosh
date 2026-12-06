"""Injectable UTC clock. Tests swap it via ``set_clock`` / ``reset_clock``."""
from datetime import datetime, timezone
from typing import Callable

_default: Callable[[], datetime] = lambda: datetime.now(timezone.utc)
_now_fn: Callable[[], datetime] = _default


def utcnow() -> datetime:
    return _now_fn()


def set_clock(fn: Callable[[], datetime]) -> None:
    global _now_fn
    _now_fn = fn


def reset_clock() -> None:
    global _now_fn
    _now_fn = _default


def as_aware(dt: datetime) -> datetime:
    """SQLite drops tzinfo; normalise to aware UTC for comparisons."""
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
