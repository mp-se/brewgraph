# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""KegMon pour events carry an optional glass size that updates the tap."""
import json
import uuid as _uuid
from unittest.mock import AsyncMock, patch

import pytest

from core.db import create_session
from core.models.registry import resolve_model
from tests.test_ingest_extended import _kegmon_setup, _pours

Tap = resolve_model("Tap")

POUR = {"pour": 0.4, "volume": 14.0, "maxVolume": 19}


def _set_glass(tap_id, value):
    """Store a glass size on the tap."""
    session = create_session()
    try:
        session.get(Tap, _uuid.UUID(tap_id)).glass_size = value
        session.commit()
    finally:
        session.close()


def _glass(tap_id):
    """The tap's stored glass size."""
    session = create_session()
    try:
        return session.get(Tap, _uuid.UUID(tap_id)).glass_size
    finally:
        session.close()


def _post(app_client, tap, body):
    """Post a KegMon event with the notifier mocked; return the response and the mock."""
    with patch("oss.routers.ingest.pour.notify_clients", new=AsyncMock()) as notify:
        response = app_client.post(
            "/ingest/kegmon", content=json.dumps({"token": tap["token"], **body}),
            headers={"Content-Type": "application/json"},
        )
    return response, notify


def _tap_events(notify):
    """The glass size events sent for a tap."""
    return [c for c in notify.await_args_list if c.args[0] == "tap"]


def test_valid_glass_size_updates_tap_and_publishes(app_client):
    """The event's glassSize overwrites the tap value, quantised, and publishes a tap event."""
    tap, _vessel_id = _kegmon_setup(app_client)
    _set_glass(tap["id"], 0.3)
    response, notify = _post(app_client, tap, {**POUR, "glassSize": 0.40049})
    assert response.status_code == 200
    assert _glass(tap["id"]) == 0.4
    events = _tap_events(notify)
    assert len(events) == 1
    assert events[0].args[:3] == ("tap", "update", _uuid.UUID(tap["id"]))
    assert events[0].kwargs == {"source": "glass_size"}


def test_same_glass_size_publishes_nothing(app_client):
    """A value equal to the stored one changes nothing and sends no tap event."""
    tap, _vessel_id = _kegmon_setup(app_client)
    _set_glass(tap["id"], 0.4)
    _response, notify = _post(app_client, tap, {**POUR, "glassSize": 0.4})
    assert not _tap_events(notify)


@pytest.mark.parametrize("bad", ["0.4", 0, -0.4, float("nan"), float("inf"), True, None])
def test_invalid_glass_size_drops_only_the_field(app_client, bad):
    """An unusable value leaves the tap alone; the pour is stored and no tap event is sent."""
    tap, vessel_id = _kegmon_setup(app_client)
    _set_glass(tap["id"], 0.3)
    response, notify = _post(app_client, tap, {**POUR, "glassSize": bad})
    assert response.status_code == 200
    assert _glass(tap["id"]) == 0.3
    assert len(_pours(app_client, vessel_id)) == 1
    assert not _tap_events(notify)


def test_stable_volume_event_ignores_glass_size(app_client):
    """A level event without a pour does not touch the tap."""
    tap, _vessel_id = _kegmon_setup(app_client)
    _response, notify = _post(app_client, tap, {"volume": 14.0, "maxVolume": 19, "glassSize": 0.4})
    assert _glass(tap["id"]) is None
    assert not _tap_events(notify)
