# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Chamber ingestion use case — chamber-controller temp readings and setpoint
resolution against a batch's FermentationStep schedule."""
import logging
import uuid
from datetime import UTC, date, datetime
from typing import Optional

from core.enums import DeviceType, TempType
from oss.services.chamber_status import chamber_today, resolve_chamber_status

from ._utils import Device


class _ChamberIngestionMixin:
    """Writes chamber temp readings and resolves the chamber's target setpoint."""

    def _resolve_temp_context(self, device: Device) -> tuple[bool, Optional[uuid.UUID]]:
        """Return ``(should_write, batch_id)`` for a temp reading from this device.

        A vessel-linked probe records **even when the vessel has no batch** — a keg in a
        storage fridge with no active fermentation is the primary use case, so `batch_id`
        is context when it exists rather than a precondition.

        Only two things suppress the write: nothing to attach the reading to at all, or a
        resolved batch that is refusing ingest (``accept_ingest`` False, or soft-deleted).
        """
        batch_id = device.batch_id
        if batch_id is None:
            vessel = self._vessel_svc.get(device.vessel_id) if device.vessel_id else None
            if vessel is None:
                return False, None
            batch_id = vessel.batch_id
            if batch_id is None:
                return True, None
        batch = self._batch_svc.get(batch_id)
        if not batch or not batch.accept_ingest or batch.deleted_at is not None:
            return False, None
        return True, batch_id

    def write_temp(  # pylint: disable=too-many-arguments
        self,
        token: Optional[str],
        temperature: Optional[float] = None,
        *,
        fridge_temp: Optional[float] = None,
        rssi: Optional[float] = None,
        temp_type: str = TempType.BEER.value,
        device_id: Optional[str] = None,
        battery: Optional[float] = None,
        battery_percent: Optional[float] = None,
    ) -> Optional[Device]:
        """Write TempReading row(s) resolved via device token or chamber chip ID.

        **One row per value present**, with no fallback from one to the other:
        ``temperature`` (the beer probe) is stored with ``temp_type`` (default `beer`)
        and ``fridge_temp`` is always stored as `chamber`.

        Identity resolves through ``resolve_device``, so a ``chamber_controller`` may be
        matched by its configured chip ID when no valid token is supplied — the same
        trusted-LAN path GravityMon and PressureMon already use, and not authentication.
        Callers that pass no ``device_id`` are unchanged: token or 401, as before.

        Drops silently (but still returns the resolved device) if the resolved batch has
        accept_ingest=False or is deleted. Raises HTTP 401 if neither identifier resolves.
        Returns the resolved device so callers (e.g. chamber setpoint resolution)
        can use it without a second lookup.
        """
        from fastapi import HTTPException  # pylint: disable=import-outside-toplevel

        device = self.resolve_device(token, device_id, DeviceType.CHAMBER_CONTROLLER.value)
        if device is None:
            raise HTTPException(status_code=401, detail="Token not registered")
        # Best-effort liveness stamp: covers both the dropped-write and normal paths below.
        device.last_seen = datetime.now(UTC)
        should_write, batch_id = self._resolve_temp_context(device)
        if not should_write:
            self._commit_or_log("Failed to stamp device liveness: %s", level=logging.ERROR)
            return device

        # Reading is actually going to persist below — this is the "next success"
        # that clears any prior drop streak, unlike the last_seen stamp above which
        # rides even the dropped (should_write=False) path.
        device.failed_ingest_counter = 0
        self._create_temp_rows(
            device, batch_id, ((temperature, temp_type), (fridge_temp, TempType.CHAMBER.value)),
            (rssi, battery, battery_percent),
        )
        self._commit_or_raise()
        return device

    def _create_temp_rows(self, device, batch_id, values, telemetry) -> None:
        """Create one TempReading per non-None (value, temp_type) pair, sharing a timestamp.

        Both rows from one chamber poll must carry the same ``created_at`` — they are two
        facets of a single observation, and a split timestamp would let aggregation bucket
        them apart. ``battery`` and ``rssi`` are likewise stamped on every row produced by
        this call: both readings come from one physical device on one poll, so there is
        only ever one battery/signal value to report, not one per temp_type.
        """
        from oss.schemas.temp_reading import TempReadingIngest  # pylint: disable=import-outside-toplevel
        rssi, battery, battery_percent = telemetry
        now = datetime.now(UTC)
        for value, kind in values:
            if value is None:
                continue
            self._temp_svc.create(TempReadingIngest(
                vessel_id=device.vessel_id,
                # A vessel-linked reading carries the vessel only: the table forbids both.
                batch_id=batch_id if device.vessel_id is None else None,
                device_id=device.id,
                temperature=value,
                battery=battery,
                battery_percent=battery_percent,
                rssi=rssi,
                temp_type=kind,
                is_aggregate=False,
                created_at=now,
            ))

    def _resolve_today(self) -> date:
        """Return "today" for chamber-mode day-based step-window resolution.

        The controller's own clock is deliberately not consulted: the batch response
        resolves its status with `chamber_today()` too, and the two must name the same
        step at every moment, including either side of local midnight.

        A subclass that measures schedules in another timezone overrides this method
        rather than reimplementing resolve_chamber_mode(); the same date must then be
        used wherever the batch status is resolved. The returned date is used verbatim
        as the day-based cursor for matching FermentationStep windows.
        """
        return chamber_today()

    def resolve_chamber_mode(self, device: Optional[Device]) -> dict:
        """Resolve the chamber controller's target setpoint for the polling device.

        The step is chosen for `_resolve_today()`, whatever time the controller
        reports about itself.

        The response is never empty: either a concrete target_temperature+mode pair,
        or mode R with no target temperature.
        """
        rest = {"target_temperature": None, "temp_units": "C", "mode": "R"}

        # A device not linked to any batch at all -> R.
        if device is None or device.batch_id is None:
            return rest
        batch = self._batch_svc.get(device.batch_id)
        if batch is None:
            return rest

        resolution = resolve_chamber_status(batch, device, self._resolve_today())
        # Past the last step's end -> auto-deactivate. Only the poll acts on this;
        # resolving the status for a batch response never writes.
        if resolution.schedule_ended:
            batch.chamber_control_active = False
            self._commit_or_log(
                "Failed to auto-deactivate chamber control for batch %s: %s", batch.id
            )
        if resolution.mode == "R":
            return rest
        return {
            "target_temperature": resolution.target_temperature,
            "temp_units": "C",
            "mode": resolution.mode,
        }
