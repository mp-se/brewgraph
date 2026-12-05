# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph

"""The gravity velocity rule: one definition of a calculated velocity (points per day).

Over a device's live readings of the 16 hours up to a reading (any batch, `excluded`
readings and readings without a gravity ignored), the rate is the change from the mean
of the oldest 4 hours to the mean of the newest 4 hours, using each reading's real
timestamp. It is `None` until the readings span at least 5 hours, or when either bucket
is empty.
"""
from datetime import datetime, timedelta
from typing import Iterable, Optional, Tuple
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from core.models.registry import resolve_model

GravityReading = resolve_model("GravityReading")

WINDOW = timedelta(hours=16)
BUCKET = timedelta(hours=4)
MIN_SPAN = timedelta(hours=5)
_POINTS_PER_SG = 1000.0
_SECONDS_PER_DAY = 86400.0

Sample = Tuple[datetime, Optional[float]]


def velocity_points_per_day(samples: Iterable[Sample], at: datetime) -> Optional[float]:
    """Calculated velocity in points/day (falling gravity negative) for the reading at `at`.

    `samples` are `(created_at, gravity)` pairs of the device's live, non-excluded readings;
    those outside the 16 hours up to and including `at`, or without a gravity, are ignored.
    """
    start = at - WINDOW
    window = sorted(
        (ts, g) for ts, g in samples if g is not None and start <= ts <= at
    )
    if not window:
        return None
    oldest_ts, newest_ts = window[0][0], window[-1][0]
    if newest_ts - oldest_ts < MIN_SPAN:
        return None
    old = [(ts, g) for ts, g in window if ts - oldest_ts <= BUCKET]
    new = [(ts, g) for ts, g in window if newest_ts - ts <= BUCKET]
    if not old or not new:
        return None
    old_t = sum(ts.timestamp() for ts, _ in old) / len(old)
    new_t = sum(ts.timestamp() for ts, _ in new) / len(new)
    old_g = sum(g for _, g in old) / len(old)
    new_g = sum(g for _, g in new) / len(new)
    if new_t <= old_t:
        return None
    return (new_g - old_g) * _POINTS_PER_SG / ((new_t - old_t) / _SECONDS_PER_DAY)


def calculated_velocity(
    db: Session, device_id: UUID, at: datetime, extra: Iterable[Sample] = ()
) -> Optional[float]:
    """Velocity at `at` from the device's stored readings plus `extra` unsaved samples."""
    rows = db.execute(
        select(GravityReading.created_at, GravityReading.gravity).where(
            GravityReading.device_id == device_id,
            GravityReading.created_at >= at - WINDOW,
            GravityReading.created_at <= at,
            GravityReading.gravity.isnot(None),
            ~GravityReading.excluded,
            GravityReading.deleted_at.is_(None),
        )
    ).all()
    return velocity_points_per_day([*(tuple(r) for r in rows), *extra], at)
