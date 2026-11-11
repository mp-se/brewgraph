# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""The single resolution of what a batch's chamber controller is told to do.

The controller poll (`IngestionService.resolve_chamber_mode`) and the batch response
(`chamber_status`) both call `resolve_chamber_status` with `chamber_today()`, so what the
batch page shows is by construction what the controller receives. The resolution only
reads: the poll alone acts on `schedule_ended` to deactivate control.
"""
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Optional
from uuid import UUID

REASON_CONTROLLING = "controlling"
REASON_NO_CONTROLLER = "no_chamber_controller"
REASON_NOT_ACCEPTING = "not_accepting_ingest"
REASON_NO_STEP_TODAY = "no_step_today"
REASON_NOT_ACTIVE = "not_active"

CHAMBER_ROLE = "chamber"


def chamber_today() -> date:
    """The one date a chamber schedule is measured against.

    Activation, the controller poll, the batch response and the step reminder all take
    "today" from here, never from a controller's own clock: a controller in another
    timezone, or with a wrong clock, would otherwise be told a different step than the
    batch page shows around midnight.
    """
    return date.today()


@dataclass(frozen=True)
class StepPosition:
    """Where the schedule stands: the current step, its number and the day within it."""

    step_id: UUID
    number: int
    day: int


@dataclass(frozen=True)
class ChamberResolution:
    """Outcome of resolving a chamber controller's target for one moment.

    `position` is set only while a step is controlling. `schedule_ended` is True when no
    step matched and today is at or past the end of the last step; it is information for
    the poll, which then deactivates control.
    """

    mode: str = "R"
    reason: str = REASON_NO_STEP_TODAY
    target_temperature: Optional[float] = None
    position: Optional[StepPosition] = None
    step_count: int = 0
    schedule_ended: bool = False


def is_chamber_controller_of(device, batch) -> bool:
    """True when the device is linked to the batch with the chamber role."""
    role = getattr(device.batch_role, "value", device.batch_role)
    return device.batch_id == batch.id and role == CHAMBER_ROLE


def batch_controllers(batch) -> list:
    """The batch's controllers, ordered by id: the devices linked to it with the chamber
    role plus the linked devices one of its steps names, whatever their role."""
    named = {s.device_id for s in batch.fermentation_steps
             if s.deleted_at is None and s.device_id is not None}
    return sorted(
        (d for d in batch.devices
         if d.deleted_at is None and d.batch_id == batch.id
         and (d.id in named or is_chamber_controller_of(d, batch))),
        key=lambda d: str(d.id),
    )


def step_applies(step, device, batch) -> bool:
    """A step applies to the device it names, or to any chamber controller of the
    batch when it names none."""
    if step.device_id is not None:
        return step.device_id == device.id
    return is_chamber_controller_of(device, batch)


def _step_has_ended(step, today: date, end: date) -> bool:
    """Return True if a non-manual step's date/days window has elapsed.

    Manual-trigger steps never end via the days window -- only via triggered_at,
    which the caller checks first.
    """
    return step.trigger_type != "manual" and today >= end


def find_active_step(steps, today: date):
    """Return (matched_step_or_None, last_computed_end_date_or_None) for ordered steps.

    Walks steps in order, tracking the latest computed end date across all of them and
    returning the first step whose window is currently open. A step that already fired
    (triggered_at set) advances the cursor early so the next step becomes current even
    before its own window starts.
    """
    matched = None
    last_end = None
    advanced_early = False
    for step in steps:
        if step.date is None:
            continue
        end = step.date + timedelta(days=step.days)
        if last_end is None or end > last_end:
            last_end = end
        if step.triggered_at is not None:
            advanced_early = True
            continue
        if _step_has_ended(step, today, end):
            continue
        if (today if advanced_early else step.date) <= today:
            matched = step
            break
    return matched, last_end


def resolve_chamber_status(batch, device, today: date) -> ChamberResolution:
    """Resolve the target `device` (a chamber controller of `batch`, or None) is given.

    Read-only. Order: no controller linked to the batch, batch not accepting ingest or
    deleted, control not activated, then the first applicable step whose window holds
    `today` and that has not completed early. Mode is B for a beer-controlled step, F
    otherwise, R when nothing applies.
    """
    if device is None or device.batch_id != batch.id:
        return ChamberResolution(reason=REASON_NO_CONTROLLER)
    all_steps = sorted(
        (s for s in batch.fermentation_steps if s.deleted_at is None), key=lambda s: s.order
    )
    count = len(all_steps)
    if not batch.accept_ingest or batch.deleted_at is not None:
        return ChamberResolution(reason=REASON_NOT_ACCEPTING, step_count=count)
    if not batch.chamber_control_active:
        return ChamberResolution(reason=REASON_NOT_ACTIVE, step_count=count)

    matched, last_end = find_active_step(
        [s for s in all_steps if step_applies(s, device, batch)], today
    )
    if matched is None:
        return ChamberResolution(
            step_count=count, schedule_ended=last_end is not None and today >= last_end
        )
    return ChamberResolution(
        mode="B" if matched.control == "beer" else "F",
        reason=REASON_CONTROLLING,
        target_temperature=matched.temp,
        position=StepPosition(
            step_id=matched.id,
            number=all_steps.index(matched) + 1,
            day=max(1, (today - matched.date).days + 1),
        ),
        step_count=count,
    )


def resolve_batch_chamber_status(
    batch, today: Optional[date] = None
) -> Optional[ChamberResolution]:
    """The batch's resolution for the response: None while control is not active.

    Evaluated for the batch's controllers (`batch_controllers`); the first one that is told a target
    represents the batch, otherwise the first controller does. `today` defaults to
    `chamber_today()`, the date the poll uses.
    """
    if not batch.chamber_control_active:
        return None
    today = today or chamber_today()
    controllers = batch_controllers(batch)
    if not controllers:
        return resolve_chamber_status(batch, None, today)
    results = [resolve_chamber_status(batch, d, today) for d in controllers]
    return next((r for r in results if r.mode != "R"), results[0])
