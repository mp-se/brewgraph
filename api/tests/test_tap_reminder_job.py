# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Tests for oss/jobs/tap_reminder.py — tap-line cleaning reminder."""
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

import pytest
from sqlalchemy import select, update

from core.config import get_settings
from core.db import create_session
from core.models.platform import SystemLog
from core.models.registry import resolve_model
from oss.jobs.tap_reminder import task_tap_line_reminder
from tests.conftest import truncate_database

TenantSettings = resolve_model("TenantSettings")

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}


def _create_tap(app_client, name: str = "Left Tap") -> str:
    return app_client.post(
        "/taps", json={"name": name, "tapNumber": 1}, headers=headers
    ).json()["id"]


def _set_last_cleaned(app_client, tap_id: str, days_ago: int) -> None:
    when = datetime.now(UTC) - timedelta(days=days_ago)
    app_client.patch(
        f"/taps/{tap_id}", json={"lastCleanedAt": when.isoformat()}, headers=headers
    )


def _set_interval(days: int) -> None:
    """Store the interval on the settings row, creating the row when the truncate removed it."""
    session = create_session()()
    try:
        row = session.scalars(select(TenantSettings)).first()
        if row is None:
            session.add(TenantSettings(tap_line_cleaning_interval_days=days))
        else:
            row.tap_line_cleaning_interval_days = days
        session.commit()
    finally:
        session.close()


def _reminder_count() -> int:
    session = create_session()()
    try:
        return len(
            session.scalars(
                select(SystemLog.id).where(SystemLog.message.like("Tap 'Left Tap': line hasn't%"))
            ).all()
        )
    finally:
        session.close()


@pytest.mark.asyncio
async def test_no_taps_runs_cleanly(app_client):  # pylint: disable=unused-argument
    """No taps at all -> the job runs cleanly, no reminders logged."""
    truncate_database()
    await task_tap_line_reminder()  # must not raise


@pytest.mark.asyncio
async def test_logs_reminder_for_overdue_tap(app_client):
    """A tap last cleaned more than the default 45 days ago logs a reminder."""
    truncate_database()
    tap_id = _create_tap(app_client)
    _set_last_cleaned(app_client, tap_id, days_ago=50)

    with patch("oss.jobs.tap_reminder.system_log_scheduler") as mock_log:
        await task_tap_line_reminder()

    mock_log.assert_called_once()
    message = mock_log.call_args.args[0]
    assert "Left Tap" in message
    assert "50 days" in message
    assert "45-day interval" in message


@pytest.mark.asyncio
async def test_skips_recently_cleaned_tap(app_client):
    """A tap cleaned within the default interval does not log a reminder."""
    truncate_database()
    tap_id = _create_tap(app_client)
    _set_last_cleaned(app_client, tap_id, days_ago=20)

    with patch("oss.jobs.tap_reminder.system_log_scheduler") as mock_log:
        await task_tap_line_reminder()

    mock_log.assert_not_called()


@pytest.mark.asyncio
async def test_uses_the_configured_interval(app_client):
    """The reminder follows the setting: a 20-day-old clean is overdue at 14, not at 30."""
    truncate_database()
    tap_id = _create_tap(app_client)
    _set_last_cleaned(app_client, tap_id, days_ago=20)

    _set_interval(30)
    with patch("oss.jobs.tap_reminder.system_log_scheduler") as mock_log:
        await task_tap_line_reminder()
    mock_log.assert_not_called()

    _set_interval(14)
    with patch("oss.jobs.tap_reminder.system_log_scheduler") as mock_log:
        await task_tap_line_reminder()
    mock_log.assert_called_once()
    assert "14-day interval" in mock_log.call_args.args[0]


@pytest.mark.asyncio
async def test_reminder_repeats_at_most_once_per_seven_days(app_client):
    """A second run inside the window logs nothing; after 7 days the reminder repeats."""
    truncate_database()
    tap_id = _create_tap(app_client)
    _set_last_cleaned(app_client, tap_id, days_ago=60)

    await task_tap_line_reminder()
    await task_tap_line_reminder()
    assert _reminder_count() == 1

    session = create_session()()
    try:
        session.execute(
            update(SystemLog).values(created_at=datetime.now(UTC) - timedelta(days=8))
        )
        session.commit()
    finally:
        session.close()

    await task_tap_line_reminder()
    assert _reminder_count() == 2


@pytest.mark.asyncio
async def test_skips_never_cleaned_recently_created_tap(app_client):
    """A tap that has never been cleaned but was just created falls back to
    created_at, which is recent -> no reminder."""
    truncate_database()
    _create_tap(app_client)

    with patch("oss.jobs.tap_reminder.system_log_scheduler") as mock_log:
        await task_tap_line_reminder()

    mock_log.assert_not_called()


@pytest.mark.asyncio
@pytest.mark.parametrize("deleted, expected_calls", [(False, 1), (True, 0)])
async def test_deleted_tap_gets_no_reminder(app_client, deleted, expected_calls):
    """An overdue tap is reminded about only while it is not soft-deleted."""
    truncate_database()
    tap_id = _create_tap(app_client)
    _set_last_cleaned(app_client, tap_id, days_ago=50)
    if deleted:
        assert app_client.delete(f"/taps/{tap_id}", headers=headers).status_code < 300

    with patch("oss.jobs.tap_reminder.system_log_scheduler") as mock_log:
        await task_tap_line_reminder()

    assert mock_log.call_count == expected_calls
