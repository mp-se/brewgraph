# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Tap-line cleaning reminder.

Kegerator tap lines need periodic cleaning regardless of pour volume. This app
has no dedicated notification/inbox model — system_log (surfaced in the System
Logs view) is the existing mechanism used for every other scheduler-driven alert
in this codebase (see task_check_database, task_chamber_step_reminder).
"""
import logging
from datetime import UTC, datetime, timedelta

from sqlalchemy import select

from core.db import create_session
from core.log import LogLevel, system_log_scheduler
from core.models.platform import SystemLog
from core.models.registry import resolve_model

logger = logging.getLogger(__name__)

Tap = resolve_model("Tap")
TenantSettings = resolve_model("TenantSettings")

_DEFAULT_INTERVAL_DAYS = 45
_REPEAT_DAYS = 7


def _days_overdue(tap, now: datetime, interval_days: int) -> int | None:
    """Days since last_cleaned_at (or created_at, when never cleaned), or None
    if the tap isn't yet overdue (or has neither timestamp set)."""
    last_cleaned = tap.last_cleaned_at or tap.created_at
    if last_cleaned is None:
        return None
    age_days = (now - last_cleaned).days
    return age_days if age_days >= interval_days else None


def _message_prefix(tap) -> str:
    return f"Tap '{tap.name}': line hasn't been cleaned in "


def _recently_reminded(db, tap, now: datetime) -> bool:
    """True when a reminder for this tap was logged within the repeat window."""
    since = now - timedelta(days=_REPEAT_DAYS)
    found = db.scalars(
        select(SystemLog.id)
        .where(SystemLog.event == "scheduler_event")
        .where(SystemLog.created_at > since)
        .where(SystemLog.message.startswith(_message_prefix(tap), autoescape=True))
        .limit(1)
    ).first()
    return found is not None


async def task_tap_line_reminder() -> None:
    """For every tap, if last_cleaned_at (or created_at, when never cleaned) is
    older than the configured cleaning interval, log a reminder. While a tap
    stays overdue the reminder repeats at most once every 7 days; the previous
    reminder is looked up in system_log, so the limit survives a restart.
    """
    db = create_session()
    reminders = 0
    try:
        now = datetime.now(UTC)
        settings = db.scalars(select(TenantSettings)).first()
        interval_days = (
            settings.tap_line_cleaning_interval_days if settings else _DEFAULT_INTERVAL_DAYS
        )
        taps = db.scalars(select(Tap).where(Tap.deleted_at.is_(None))).all()
        for tap in taps:
            days_overdue = _days_overdue(tap, now, interval_days)
            if days_overdue is None or _recently_reminded(db, tap, now):
                continue
            system_log_scheduler(
                f"{_message_prefix(tap)}{days_overdue} days"
                f" — consider cleaning it (~{interval_days}-day interval)",
                level=LogLevel.INFO,
            )
            reminders += 1
    except Exception as exc:  # pylint: disable=broad-exception-caught
        logger.error("task_tap_line_reminder failed: %s", exc)
    finally:
        if reminders:
            logger.info("task_tap_line_reminder: %d reminder(s) logged", reminders)
        db.remove()
