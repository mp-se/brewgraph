# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Gravity ingestion use case — GravityMon and iSpindel readings."""
import logging
import math
import uuid
from bisect import bisect_left
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, NamedTuple, Optional, Sequence

from sqlalchemy import select

from core.log import LogLevel, system_log
from oss.numbers import finite_float
from oss.precision import quantise
from oss.schemas.gravity_reading import GravityReadingIngest
from oss.services.gravity_velocity import calculated_velocity

from ._utils import (
    Batch,
    Device,
    GravityReading,
    UnstorableValueError,
    _finite,
    _optional_float,
    _payload_temperature,
    _required_float,
)


logger = logging.getLogger(__name__)


def _payload_gravity(payload: dict, gravity_units: str, device: Device) -> Optional[float]:
    """The payload's gravity as SG. Only an iSpindel or GravityMon device may omit it (the
    reading then keeps a null gravity); for every other source it cannot be stored."""
    if payload.get("gravity") is None and device.device_type in ("ispindel", "gravitymon"):
        return None
    gravity = _required_float(payload, "gravity")
    if gravity_units.upper() == "P":
        try:
            gravity = quantise(1 + (gravity / (258.6 - ((gravity / 258.2) * 227.1))), "gravity")
        except ZeroDivisionError as exc:
            raise UnstorableValueError("gravity", "no specific gravity for this Plato") from exc
    return _finite(gravity, "gravity")


MAX_HISTORY_AGE = timedelta(days=7)
DEFAULT_HISTORY_INTERVAL = 900.0


class _Candidate(NamedTuple):
    """A reading of a history request: when it was taken and what it carried."""

    moment: datetime
    is_current: bool
    payload: dict


@dataclass
class GravityHistory:
    """A history request: ``(age in seconds, payload)`` pairs, the device's reporting
    ``interval`` as sent, and the time the request was received."""

    readings: Sequence[tuple[float, dict]]
    received_at: datetime
    interval: Any = None


@dataclass
class GravityHistoryResult:
    """What a history request stored: the batch, every stored reading (oldest first) and
    the one among them that is the current reading, if any."""

    batch: Optional[Batch] = None
    stored: list[GravityReading] = field(default_factory=list)
    current: Optional[GravityReading] = None


def _half_interval(interval) -> float:
    """Half the device's reporting interval in seconds; 900 when it is not a positive number."""
    seconds = finite_float(interval)
    return (seconds if seconds is not None and seconds > 0 else DEFAULT_HISTORY_INTERVAL) / 2


def _history_candidates(
    readings: Sequence[tuple[float, dict]], received_at: datetime
) -> list[_Candidate]:
    """The readings of a history request as candidates, oldest first.

    A reading older than 7 days is left out, and so is every age-0 reading but the first,
    which is the current one."""
    candidates: list[_Candidate] = []
    seen_current = False
    for age, payload in readings:
        if not math.isfinite(age) or age < 0 or age > MAX_HISTORY_AGE.total_seconds():
            continue
        is_current = age == 0
        if is_current and seen_current:
            continue
        seen_current = seen_current or is_current
        candidates.append(_Candidate(received_at - timedelta(seconds=age), is_current, payload))
    return sorted(candidates, key=lambda candidate: candidate.moment)


def _gap(times: Sequence[datetime], moment: datetime) -> float:
    """Seconds from ``moment`` to the nearest of the ascending ``times``; infinite when none."""
    position = bisect_left(times, moment)
    nearby = times[max(position - 1, 0):position + 1]
    return min((abs((time - moment).total_seconds()) for time in nearby), default=math.inf)


def select_history_readings(
    candidates: Sequence[tuple[datetime, bool]], stored: Sequence[datetime],
    *, half_interval: float, min_interval: float,
) -> list[int]:
    """Positions of the candidates to store.

    ``candidates`` are ``(time, is_current)`` pairs, oldest first; ``stored`` are the times
    of the device's stored readings, ascending. Any candidate closer than ``min_interval``
    seconds to a stored reading or to one already selected is skipped. A candidate that is
    not the current reading is also skipped when a stored reading is closer than
    ``half_interval`` seconds, since it is then a resend of that reading."""
    selected: list[datetime] = []
    kept: list[int] = []
    for position, (moment, is_current) in enumerate(candidates):
        stored_gap = _gap(stored, moment)
        if min(stored_gap, _gap(selected, moment)) < min_interval:
            continue
        if not is_current and stored_gap < half_interval:
            continue
        selected.append(moment)
        kept.append(position)
    return kept


class _GravityIngestionMixin:
    """Parses and persists gravity readings, and triggers gravity-driven side effects."""

    def write_gravity(
        self, batch: Batch, device: Device, payload: dict, commit: bool = True
    ) -> GravityReading:
        """Parse and write a gravity reading from raw payload dict.

        The reading is taken now unless the payload carries a ``created_at`` datetime."""
        # Best-effort liveness stamp: device is already resolved for attribution above,
        # so this rides in the same transaction as the reading write below.
        device.last_seen = datetime.now(UTC)
        device.failed_ingest_counter = 0
        gravity_units = "SG"

        if payload.get("gravity-unit") is not None:
            gravity_units = payload["gravity-unit"]
        elif "name" in payload and not str(payload["name"]).startswith("[SG]"):
            gravity_units = "P"

        temperature = _payload_temperature(payload)

        gravity = _payload_gravity(payload, gravity_units, device)

        excluded = False
        if gravity is not None:
            if batch.og is not None and gravity > batch.og * 1.10:
                excluded = True
            elif batch.fg is not None and gravity < batch.fg * 0.90:
                excluded = True

        # A velocity the device reported is stored as sent; without one the server
        # calculates it from the device's recent readings.
        created_at = payload.get("created_at") or datetime.now(UTC)
        velocity = _optional_float(payload, "velocity")
        velocity_calculated = False
        if velocity is None:
            this_reading = [] if excluded or gravity is None else [(created_at, gravity)]
            velocity = calculated_velocity(self._db, device.id, created_at, this_reading)
            velocity_calculated = velocity is not None

        # Every measurement is stored as received; an optional one that was not sent is
        # null. Battery is volts, rssi is dBm: neither is range-checked.
        reading = GravityReadingIngest(
            batch_id=batch.id,
            device_id=device.id,
            temperature=temperature,
            gravity=gravity,
            velocity=velocity,
            velocity_calculated=velocity_calculated,
            angle=_optional_float(payload, "angle"),
            battery=_optional_float(payload, "battery"),
            battery_percent=_optional_float(payload, "battery_percent"),
            rssi=_optional_float(payload, "RSSI", "rssi"),
            run_time=_optional_float(payload, "run-time"),
            excluded=excluded,
            created_at=created_at,
        )
        return self._gravity_svc.create(reading) if commit else self._gravity_svc.build(reading)

    def ingest_gravity(
        self, device: Device, device_type: str, payload: dict
    ) -> tuple[Batch, GravityReading]:
        """Atomically create/attach context and persist one gravity reading."""
        try:
            batch = self.find_or_create_batch(device, device_type)
            reading = self.write_gravity(
                batch, device, payload, commit=False
            )
            self._commit_or_raise()
            return batch, reading
        except Exception:
            self._db.rollback()
            raise

    def _history_batch(
        self, device: Device, device_type: str, has_current: bool
    ) -> Optional[Batch]:
        """The batch a history request is stored on.

        The current reading finds or creates the device's batch. History alone only joins
        the device's live batch and never creates one."""
        if has_current:
            return self.find_or_create_batch(device, device_type)
        return self.live_batch(device)

    def _select_history(
        self, device: Device, candidates: list[_Candidate], interval, min_interval: float
    ) -> list[_Candidate]:
        """The candidates (oldest first) that are neither too close to a stored reading of
        the device nor to each other. Soft-deleted stored readings count, so a resend never
        brings back a reading the user removed."""
        if not candidates:
            return []
        half = _half_interval(interval)
        reach = timedelta(seconds=max(min_interval, half))
        stored = self._db.scalars(
            select(GravityReading.created_at).where(
                GravityReading.device_id == device.id,
                GravityReading.created_at >= candidates[0].moment - reach,
                GravityReading.created_at <= candidates[-1].moment + reach,
            )
        ).all()
        kept = select_history_readings(
            [(candidate.moment, candidate.is_current) for candidate in candidates],
            sorted(stored), half_interval=half, min_interval=min_interval,
        )
        return [candidates[index] for index in kept]

    def ingest_gravity_history(
        self, device: Device, device_type: str, history: GravityHistory, min_interval: float
    ) -> GravityHistoryResult:
        """Atomically store the readings of a history request, oldest first.

        A reading is taken at the request time minus its age; the first one with age 0 is
        the current reading. Readings too close to a stored one or to one taken from this
        request are skipped (see ``select_history_readings``). Everything goes on one batch
        in one transaction, and the device row is locked meanwhile so two resends of the
        same history are applied one after the other."""
        result = GravityHistoryResult()
        try:
            self._db.refresh(device, with_for_update=True)
            chosen = self._select_history(
                device, _history_candidates(history.readings, history.received_at),
                history.interval, min_interval)
            result.batch = self._history_batch(
                device, device_type, any(candidate.is_current for candidate in chosen))
            for candidate in chosen if result.batch is not None else ():
                reading = self._write_history_reading(
                    result.batch, device, {**candidate.payload, "created_at": candidate.moment})
                result.stored.append(reading)
                if candidate.is_current:
                    result.current = reading
            self._commit_or_raise()
            return result
        except Exception:
            self._db.rollback()
            raise

    def _write_history_reading(
        self, batch: Batch, device: Device, payload: dict
    ) -> GravityReading:
        """Stage one reading and flush it so the next one's velocity sees it. A gravity that
        cannot be stored is left out and the rest of the reading is kept."""
        try:
            reading = self.write_gravity(batch, device, payload, commit=False)
        except UnstorableValueError:
            reading = self.write_gravity(
                batch, device, {**payload, "gravity": None}, commit=False)
        self._db.flush()
        return reading

    def trigger_dry_hops(self, batch_id: uuid.UUID, gravity: float) -> None:
        """Evaluate and trigger pending dry hops for a batch after a gravity reading.

        Owned by the service so the router does not need its session handle. Advisory:
        Dry-hop triggering must never fail the measurement ingest, so callers schedule
        it as a background task.  A failure is nevertheless recorded: the next gravity
        reading will retry this idempotent evaluation, and the brewer can diagnose an
        outage in System Logs instead of silently missing a scheduled addition.
        """
        from oss.services.batch_dry_hop import BatchDryHopService  # pylint: disable=import-outside-toplevel

        try:
            BatchDryHopService(self._db).check_and_trigger(
                batch_id, gravity=gravity, hours_left=None
            )
            self._commit_or_log("Dry hop commit failed: %s")
        except Exception as exc:  # pylint: disable=broad-exception-caught
            self._db.rollback()
            logger.error("Dry-hop trigger failed for batch %s: %s", batch_id, exc)
            system_log(
                "dry_hop_trigger_failed",
                f"Dry-hop trigger failed for batch {batch_id}: {exc}",
                level=LogLevel.ERROR,
            )
