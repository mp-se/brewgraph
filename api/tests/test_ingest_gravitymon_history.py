# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""GravityMon history payloads: a `readings` list where each reading carries its age."""
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import select, text, update

from core.config import get_settings
from core.db import create_session, engine
from core.middleware.auth import AuthContext, ingest_auth
from core.models.registry import resolve_model
from main_oss import app
from oss.services.ingestion import IngestionService, UnstorableValueError
from oss.services.ingestion._gravity import select_history_readings
from tests.conftest import DEVICE_DEFAULTS, truncate_database

Device = resolve_model("Device")
GravityReading = resolve_model("GravityReading")

HEADERS = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}
T0 = datetime(2026, 6, 1, 12, 0, 0, tzinfo=UTC)
ROUTES = ["/ingest/gravitymon", "/ingest/dispatch", "path"]


class _Clock(datetime):
    """`datetime` whose `now()` is the time the test sets."""

    current = T0

    @classmethod
    def now(cls, tz=None):
        return cls.current


@pytest.fixture(autouse=True)
def clean_database():
    """Every test starts with an empty database."""
    truncate_database()


@pytest.fixture(name="clock", autouse=True)
def clock_fixture():
    """Fix the request time; `clock.current = ...` moves it."""
    _Clock.current = T0
    with patch("oss.routers.ingest.gravity.datetime", _Clock):
        yield _Clock


@pytest.fixture(name="min_interval", autouse=True)
def min_interval_fixture():
    """Set the per-device minimum interval the ingest endpoints see (default none)."""
    def set_interval(seconds: int) -> None:
        app.dependency_overrides[ingest_auth] = lambda: AuthContext(ingest_interval_seconds=seconds)

    set_interval(0)
    yield set_interval
    app.dependency_overrides.pop(ingest_auth, None)


@pytest.fixture(name="effects")
def effects_fixture():
    """Replace the side effects a stored reading triggers with recorders."""
    with patch("oss.routers.ingest.gravity.notify_clients") as notify, \
            patch("oss.routers.ingest.gravity.enqueue_forward") as forward, \
            patch.object(IngestionService, "trigger_dry_hops") as dry_hops:
        yield SimpleNamespace(notify=notify, forward=forward, dry_hops=dry_hops)


@pytest.fixture(name="client")
def client_fixture():
    """A client that answers an unhandled error with a 500 instead of raising it."""
    with TestClient(app, base_url="http://testserver/api", raise_server_exceptions=False) as c:
        yield c


def _device(client, chip_id: str = "HIST01") -> dict:
    response = client.post("/devices", json={
        "name": f"GravityMon {chip_id}", "chipId": chip_id, **DEVICE_DEFAULTS,
    }, headers=HEADERS)
    assert response.status_code == 201
    return response.json()


def _reading(age, gravity=1.0121, **fields) -> dict:
    return {
        "age": age, "gravity": gravity, "temperature": 20.1, "angle": 35.21, "velocity": -1.2,
        "battery": 4.05, "RSSI": -71, "run-time": 4.1, **fields,
    }


def _body(token: str, readings, **top) -> dict:
    return {
        "name": "gravitymon", "ID": "1a2b3c", "token": token, "interval": 900,
        "temp_units": "C", "gravity-unit": "G", "readings": readings, **top,
    }


def _send(client, route: str, body: dict):
    if route == "path":
        token = body.pop("token")
        return client.post(f"/ingest/gravitymon/{token}", json=body)
    return client.post(route, json=body)


def _stored(device_id: str | None = None) -> list[dict]:
    """The stored gravity readings, oldest first."""
    session = create_session()
    try:
        query = select(GravityReading).order_by(GravityReading.created_at, GravityReading.id)
        return [
            {column.name: getattr(row, column.name) for column in GravityReading.__table__.columns}
            for row in session.scalars(query)
            if device_id is None or str(row.device_id) == device_id
        ]
    finally:
        session.close()


def _times(rows: list[dict]) -> list[datetime]:
    return [row["created_at"] for row in rows]


def _batch_count() -> int:
    with engine.connect() as con:
        return con.execute(text("SELECT COUNT(*) FROM batch")).scalar()


def _assign_batch(client, device: dict, **batch_fields) -> dict:
    batch = client.post("/batches", json={"name": "Brew", **batch_fields}, headers=HEADERS).json()
    client.patch(f"/devices/{device['id']}", json={"batchId": batch["id"]}, headers=HEADERS)
    return batch


def _log_details() -> list[str]:
    with engine.connect() as con:
        return [row[0] for row in con.execute(text("SELECT error_detail FROM ingestion_log"))]


# --- the flat format is untouched ------------------------------------------------------


def test_flat_payload_is_unchanged(client):
    """Flat payload is unchanged."""
    device = _device(client)
    flat = {"name": "gravitymon", "token": device["token"], "gravity": 1.05,
            "gravity-unit": "G", "temperature": 20.0}
    assert client.post("/ingest/gravitymon", json=flat).status_code == 200
    rows = _stored()
    assert len(rows) == 1 and rows[0]["gravity"] == 1.05


def test_flat_validation_errors_are_unchanged(client):
    """Flat validation errors are unchanged."""
    device = _device(client)
    flat = {"token": device["token"], "gravity": 1.05}
    flat_response = client.post("/ingest/gravitymon", json=flat)
    assert flat_response.status_code == 422
    assert flat_response.json()["error"] == "validation_error"
    assert client.post("/ingest/gravitymon", json={"token": device["token"],
                       "gravity-unit": "G"}).status_code == 422
    assert client.post("/ingest/gravitymon", json=[1, 2]).status_code == 422
    assert _stored() == []


# --- storing -----------------------------------------------------------------------------


@pytest.mark.parametrize("route", ROUTES)
def test_single_current_reading(client, clock, route):
    """Single current reading."""
    device = _device(client)
    assert _send(client, route, _body(device["token"], [_reading(0)])).status_code == 200
    rows = _stored()
    assert len(rows) == 1
    assert rows[0]["created_at"] == clock.current
    assert rows[0]["velocity"] == -1.2
    assert _batch_count() == 1


@pytest.mark.parametrize("route", ROUTES)
def test_three_readings_keep_their_nulls(client, route):
    """Three readings keep their nulls."""
    device = _device(client)
    readings = [
        _reading(0),
        _reading(931, RSSI=None),
        _reading(1862, gravity=None),
    ]
    assert _send(client, route, _body(device["token"], readings)).status_code == 200
    rows = _stored()
    assert _times(rows) == [T0 - timedelta(seconds=1862), T0 - timedelta(seconds=931), T0]
    assert rows[0]["gravity"] is None and rows[0]["rssi"] == -71
    assert rows[1]["rssi"] is None and rows[1]["gravity"] == 1.0121
    assert rows[2]["gravity"] == 1.0121 and rows[2]["run_time"] == 4.1
    assert len({row["batch_id"] for row in rows}) == 1
    assert _batch_count() == 1


def test_resend_adds_only_the_new_reading(client, clock):
    """Resend adds only the new reading."""
    device = _device(client)
    readings = [_reading(0), _reading(931), _reading(1862)]
    client.post("/ingest/gravitymon", json=_body(device["token"], readings))
    clock.current = T0 + timedelta(seconds=900)
    resent = [_reading(0, gravity=1.0100), _reading(900), _reading(1831), _reading(2762)]
    assert client.post("/ingest/gravitymon", json=_body(device["token"], resent)).status_code == 200
    rows = _stored()
    assert len(rows) == 4
    assert rows[-1]["created_at"] == T0 + timedelta(seconds=900)
    assert rows[-1]["gravity"] == 1.0100
    assert _batch_count() == 1


def test_resend_of_a_removed_reading_does_not_bring_it_back(client):
    """Resend of a removed reading does not bring it back."""
    device = _device(client)
    first = [_reading(0), _reading(931), _reading(1862)]
    client.post("/ingest/gravitymon", json=_body(device["token"], first))
    session = create_session()
    session.execute(update(GravityReading).values(deleted_at=T0))
    session.commit()
    session.close()
    resent = _body(device["token"], [_reading(931), _reading(1862)])
    assert client.post("/ingest/gravitymon", json=resent).status_code == 200
    assert len(_stored()) == 3


def test_twenty_one_readings_exactly_the_minimum_interval_apart(client, min_interval):
    """Twenty one readings exactly the minimum interval apart."""
    min_interval(900)
    device = _device(client)
    readings = [_reading(900 * step) for step in range(21)]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    assert len(_stored()) == 21


def test_history_older_than_the_stored_readings_is_stored_in_place(client, clock):
    """History older than the stored readings is stored in place."""
    device = _device(client)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0, gravity=1.050)]))
    clock.current = T0 + timedelta(seconds=7200)
    readings = [_reading(0, gravity=1.040), _reading(8200, gravity=1.060), _reading(7200 + 5000)]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    rows = _stored()
    assert _times(rows) == [
        T0 - timedelta(seconds=5000), T0 - timedelta(seconds=1000), T0, T0 + timedelta(seconds=7200)
    ]
    assert rows[-1]["gravity"] == 1.040


def test_text_in_a_field_is_stored_as_null_and_logged_once(client):
    """Text in a field is stored as null and logged once."""
    device = _device(client)
    readings = [_reading(0), _reading(931, gravity="1.01"), _reading(1862, RSSI="loud", angle="x")]
    with patch("oss.routers.ingest._shared.set_key_if_absent", return_value=True):
        assert client.post("/ingest/gravitymon",
                           json=_body(device["token"], readings)).status_code == 200
    rows = _stored()
    assert len(rows) == 3
    assert rows[1]["gravity"] is None and rows[0]["rssi"] is None and rows[0]["angle"] is None
    detail = [d for d in _log_details() if d and d.startswith("fields:")]
    assert len(detail) == 1
    assert "gravity" in detail[0] and "RSSI" in detail[0] and "angle" in detail[0]


def test_explicit_nulls_are_not_logged(client):
    """Explicit nulls are not logged."""
    device = _device(client)
    readings = [_reading(0, RSSI=None, gravity=None, angle=None)]
    with patch("oss.routers.ingest._shared.set_key_if_absent", return_value=True):
        assert client.post("/ingest/gravitymon",
                           json=_body(device["token"], readings)).status_code == 200
    assert _log_details() == []
    assert len(_stored()) == 1


@pytest.mark.parametrize("route", ROUTES)
def test_units_apply_to_every_reading(client, route):
    """Units apply to every reading."""
    device = _device(client)
    readings = [_reading(0, temperature=68.0, gravity=12.0),
                _reading(931, temperature=68.0, gravity=12.0, temp_units="C",
                         **{"gravity-unit": "G"})]
    body = _body(device["token"], readings, temp_units="F", **{"gravity-unit": "P"})
    assert _send(client, route, body).status_code == 200
    rows = _stored()
    assert len(rows) == 2
    for row in rows:
        assert row["temperature"] == pytest.approx(20.0, abs=0.01)
        assert row["gravity"] == pytest.approx(1.048, abs=0.001)


def test_unknown_fields_are_ignored_and_velocity_is_not_invented(client):
    """Unknown fields are ignored and velocity is not invented."""
    device = _device(client)
    reading = {"age": 0, "gravity": 1.05, "temperature": 20, "future-field": 3,
               "corr-gravity": 1.06}
    with patch("oss.routers.ingest._shared.set_key_if_absent", return_value=True):
        assert client.post("/ingest/gravitymon",
                           json=_body(device["token"], [reading])).status_code == 200
    row = _stored()[0]
    assert row["velocity"] is None and row["velocity_calculated"] is False
    assert _log_details() == []


def test_velocity_is_calculated_from_readings_of_the_same_request(client):
    """Velocity is calculated from readings of the same request."""
    device = _device(client)
    readings = [
        {"age": 3600 * hour, "gravity": 1.050 - 0.001 * (6 - hour)} for hour in range(7)
    ]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    rows = _stored()
    assert len(rows) == 7
    assert rows[0]["velocity"] is None
    assert rows[-1]["velocity_calculated"] is True
    assert rows[-1]["velocity"] < 0


def test_excluded_mark_follows_the_batch(client):
    """Excluded mark follows the batch."""
    device = _device(client)
    _assign_batch(client, device, og=1.050)
    readings = [_reading(0, gravity=1.060), _reading(931, gravity=1.300)]
    client.post("/ingest/gravitymon", json=_body(device["token"], readings))
    assert [row["excluded"] for row in _stored()] == [True, False]


def test_a_gravity_that_cannot_be_stored_leaves_the_rest_of_the_reading(client):
    """A gravity that cannot be stored leaves the rest of the reading."""
    device = _device(client)
    original = IngestionService.write_gravity

    def write(self, batch, dev, payload, *args, **kwargs):
        if payload.get("gravity") == 1.234:
            raise UnstorableValueError("gravity", "no specific gravity")
        return original(self, batch, dev, payload, *args, **kwargs)

    readings = [_reading(0), _reading(931, gravity=1.234)]
    with patch.object(IngestionService, "write_gravity", write):
        assert client.post("/ingest/gravitymon",
                           json=_body(device["token"], readings)).status_code == 200
    rows = _stored()
    assert len(rows) == 2
    assert rows[0]["gravity"] is None and rows[0]["temperature"] == 20.1


def test_failure_half_way_stores_nothing(client):
    """Failure half way stores nothing."""
    device = _device(client)
    original = IngestionService.write_gravity
    calls = []

    def write(self, *args, **kwargs):
        calls.append(1)
        if len(calls) == 2:
            raise RuntimeError("disk full")
        return original(self, *args, **kwargs)

    readings = [_reading(0), _reading(931), _reading(1862)]
    with patch.object(IngestionService, "write_gravity", write):
        response = client.post("/ingest/gravitymon", json=_body(device["token"], readings))
    assert response.status_code == 500
    assert _stored() == []
    assert _batch_count() == 0
    session = create_session()
    assert session.scalar(select(Device.batch_id)) is None
    session.close()


def test_unknown_token_is_refused(client):
    """Unknown token is refused."""
    assert client.post("/ingest/gravitymon",
                       json=_body("nope", [_reading(0)])).status_code == 401
    assert client.post("/ingest/dispatch", json=_body("nope", [_reading(0)])).status_code == 401
    assert _stored() == []


# --- time --------------------------------------------------------------------------------


def test_current_reading_is_stored_close_to_the_previous_one_without_a_minimum(client, clock):
    """Current reading is stored close to the previous one without a minimum."""
    device = _device(client)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
    clock.current = T0 + timedelta(seconds=60)
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], [_reading(0)])).status_code == 200
    assert len(_stored()) == 2


def test_minimum_interval_thins_a_burst(client, min_interval):
    """Minimum interval thins a burst."""
    min_interval(900)
    device = _device(client)
    readings = [_reading(300 * step) for step in range(10)]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    assert _times(_stored()) == [T0 - timedelta(seconds=s) for s in (2700, 1800, 900, 0)]


def test_requests_closer_than_the_minimum_answer_200_and_every_third_is_stored(
        client, clock, min_interval):
    """Requests closer than the minimum are answered and every third is stored."""
    min_interval(900)
    device = _device(client)
    for step in range(7):
        clock.current = T0 + timedelta(seconds=300 * step)
        response = client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
        assert response.status_code == 200
    assert _times(_stored()) == [T0, T0 + timedelta(seconds=900), T0 + timedelta(seconds=1800)]


def test_no_throttle_budget_is_claimed(client):
    """No throttle budget is claimed."""
    device = _device(client)
    with patch("oss.routers.ingest._throttle_budget") as budget, \
            patch("oss.routers.ingest._check_throttle") as check:
        client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
    budget.assert_not_called()
    check.assert_not_called()


def test_bad_ages_skip_only_their_reading(client):
    """Bad ages skip only their reading."""
    device = _device(client)
    week = 7 * 86400
    readings = [
        _reading(0), _reading(None), _reading(-5), _reading("1"), _reading(True),
        _reading(week), _reading(week + 1), _reading(10**400),
        _reading(100), {"gravity": 1.01, "temperature": 20}, 5, "x", [], {"age": 50},
    ]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    assert _times(_stored()) == [
        T0 - timedelta(seconds=week), T0 - timedelta(seconds=100), T0
    ]


def test_only_the_first_age_zero_reading_is_current(client):
    """Only the first age zero reading is current."""
    device = _device(client)
    readings = [_reading(0, gravity=1.011), _reading(0, gravity=1.022),
                _reading(0.0, gravity=1.033)]
    client.post("/ingest/gravitymon", json=_body(device["token"], readings))
    rows = _stored()
    assert [row["gravity"] for row in rows] == [1.011]


def test_a_missing_age_is_zero(client):
    """A missing age is zero."""
    device = _device(client)
    reading = _reading(0)
    del reading["age"]
    client.post("/ingest/gravitymon", json=_body(device["token"], [reading]))
    assert _times(_stored()) == [T0]


# --- batch -------------------------------------------------------------------------------


def test_archived_batch_gets_one_new_batch_with_all_history(client):
    """Archived batch gets one new batch with all history."""
    device = _device(client)
    old = _assign_batch(client, device)
    client.patch(f"/batches/{old['id']}", json={"status": "archived"}, headers=HEADERS)
    readings = [_reading(0), _reading(931), _reading(1862)]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    rows = _stored()
    assert len(rows) == 3
    assert len({row["batch_id"] for row in rows}) == 1
    assert str(rows[0]["batch_id"]) != old["id"]
    assert _batch_count() == 2


@pytest.mark.parametrize("archived", [False, True])
def test_history_alone_never_creates_a_batch(client, effects, archived):
    """History alone never creates a batch."""
    device = _device(client)
    if archived:
        old = _assign_batch(client, device)
        client.patch(f"/batches/{old['id']}", json={"status": "archived"}, headers=HEADERS)
    batches_before = _batch_count()
    response = client.post("/ingest/gravitymon",
                           json=_body(device["token"], [_reading(931), _reading(1862)]))
    assert response.status_code == 200
    assert _stored() == []
    assert _batch_count() == batches_before
    effects.notify.assert_not_called()
    effects.forward.assert_not_called()


def test_history_joins_the_batch_that_is_active_now(client, clock):
    """History joins the batch that is active now."""
    device = _device(client)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
    first_batch = _stored()[0]["batch_id"]
    second = _assign_batch(client, device)
    clock.current = T0 + timedelta(seconds=3600)
    body = _body(device["token"], [_reading(900), _reading(1800)])
    assert client.post("/ingest/gravitymon", json=body).status_code == 200
    rows = _stored()
    assert [str(row["batch_id"]) for row in rows[1:]] == [second["id"]] * 2
    assert rows[0]["batch_id"] == first_batch


# --- side effects --------------------------------------------------------------------------


def test_a_stored_current_reading_notifies_once_and_triggers(client, effects):
    """A stored current reading notifies once and triggers."""
    device = _device(client)
    readings = [_reading(0, gravity=1.044), _reading(931), _reading(1862)]
    client.post("/ingest/gravitymon", json=_body(device["token"], readings))
    effects.notify.assert_called_once()
    effects.forward.assert_called_once()
    effects.dry_hops.assert_called_once()
    assert effects.dry_hops.call_args.args[1] == 1.044


def test_current_reading_without_gravity_forwards_but_has_no_dry_hop(client, effects):
    """Current reading without gravity forwards but has no dry hop."""
    device = _device(client)
    client.post("/ingest/gravitymon",
                json=_body(device["token"], [_reading(0, gravity=None)]))
    effects.forward.assert_called_once()
    effects.dry_hops.assert_not_called()


def test_history_only_notifies_without_forwarding(client, effects):
    """History only notifies without forwarding."""
    device = _device(client)
    _assign_batch(client, device)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(931), _reading(1862)]))
    effects.notify.assert_called_once()
    effects.forward.assert_not_called()
    effects.dry_hops.assert_not_called()


def test_nothing_stored_means_no_side_effects_but_last_seen(client, effects):
    """Nothing stored means no side effects but last seen."""
    device = _device(client)
    body = _body(device["token"], [_reading(0), _reading(931)])
    client.post("/ingest/gravitymon", json=body)
    effects.notify.reset_mock()
    effects.forward.reset_mock()
    effects.dry_hops.reset_mock()
    resent = _body(device["token"], [_reading(931)])
    assert client.post("/ingest/gravitymon", json=resent).status_code == 200
    effects.notify.assert_not_called()
    effects.forward.assert_not_called()
    effects.dry_hops.assert_not_called()
    assert len(_stored()) == 2


def test_current_reading_skipped_by_the_minimum_does_not_forward(
        client, clock, effects, min_interval):
    """Current reading skipped by the minimum does not forward."""
    min_interval(900)
    device = _device(client)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
    effects.forward.reset_mock()
    clock.current = T0 + timedelta(seconds=300)
    again = _body(device["token"], [_reading(0)])
    assert client.post("/ingest/gravitymon", json=again).status_code == 200
    effects.forward.assert_not_called()


def test_skipped_readings_do_not_count_as_failed_ingests(client, clock, min_interval):
    """Skipped readings do not count as failed ingests."""
    min_interval(900)
    device = _device(client)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
    clock.current = T0 + timedelta(seconds=300)
    client.post("/ingest/gravitymon", json=_body(device["token"], [_reading(0)]))
    assert _log_details() == []
    session = create_session()
    assert session.scalar(select(Device.failed_ingest_counter)) == 0
    assert session.scalar(select(Device.last_seen)) is not None
    session.close()


# --- validation ----------------------------------------------------------------------------


@pytest.mark.parametrize("change", [
    {"gravity-unit": None},
    {"gravity-unit": "X"},
    {"readings": "abc"},
    {"readings": {"age": 0, "gravity": 1.05}},
    {"readings": []},
    {"readings": [_reading(0)] * 201},
    {"readings": [{"age": 0}, 5, "x", {"gravity": None}, {"RSSI": "x"}]},
])
@pytest.mark.parametrize("route", ["/ingest/gravitymon", "/ingest/dispatch"])
def test_invalid_history_payloads_are_refused(client, route, change):
    """Invalid history payloads are refused."""
    device = _device(client)
    body = _body(device["token"], [_reading(0)])
    body.update(change)
    if body["gravity-unit"] is None:
        del body["gravity-unit"]
    assert client.post(route, json=body).status_code == 422
    assert _stored() == []


def test_two_hundred_readings_are_accepted(client):
    """Two hundred readings are accepted."""
    device = _device(client)
    readings = [_reading(60 * step) for step in range(200)]
    assert client.post("/ingest/gravitymon",
                       json=_body(device["token"], readings)).status_code == 200
    assert len(_stored()) == 200


def test_ispindel_payload_with_a_readings_key_is_still_ispindel(client):
    """Ispindel payload with a readings key is still ispindel."""
    device = _device(client, "SPIN01")
    payload = {"name": "[SG] spindel", "ID": "SPIN01", "token": device["token"],
               "gravity": 1.05, "temperature": 20.0, "readings": [_reading(0), _reading(60)]}
    assert client.post("/ingest/dispatch", json=payload).status_code == 200
    assert len(_stored()) == 1


def test_a_top_level_gravity_beside_readings_is_the_history_format(client):
    """A top level gravity beside readings is the history format."""
    device = _device(client)
    body = _body(device["token"], [_reading(0, gravity=1.021)], gravity=1.099)
    assert client.post("/ingest/gravitymon", json=body).status_code == 200
    assert [row["gravity"] for row in _stored()] == [1.021]


def test_openapi_describes_the_history_schema():
    """Openapi describes the history schema."""
    spec = app.openapi()
    schema = spec["components"]["schemas"]["GravityHistoryIngestRequest"]
    assert schema["properties"]["readings"]["minItems"] == 1
    assert schema["properties"]["readings"]["maxItems"] == 200
    assert "gravity-unit" in schema["required"]
    body = spec["paths"]["/api/ingest/gravitymon"]["post"]["requestBody"]
    refs = {item["$ref"].rsplit("/", 1)[1]
            for item in body["content"]["application/json"]["schema"]["oneOf"]}
    assert refs == {"GravityIngestRequest", "GravityHistoryIngestRequest"}
    dispatch = spec["paths"]["/api/ingest/dispatch"]["post"]["requestBody"]
    names = {item["$ref"].rsplit("/", 1)[1]
             for item in dispatch["content"]["application/json"]["schema"]["oneOf"]}
    assert "GravityHistoryIngestRequest" in names


# --- selection -----------------------------------------------------------------------------


def _at(seconds: float) -> datetime:
    return T0 + timedelta(seconds=seconds)


def test_selection_without_stored_readings_or_minimum_takes_everything():
    """Selection without stored readings or minimum takes everything."""
    candidates = [(_at(0), False), (_at(0), False), (_at(5), True)]
    assert select_history_readings(candidates, [], half_interval=450, min_interval=0) == [0, 1, 2]


def test_selection_minimum_looks_before_and_after_stored_readings():
    """Selection minimum looks before and after stored readings."""
    candidates = [(_at(-100), False), (_at(300), False), (_at(1000), True)]
    kept = select_history_readings(candidates, [_at(0)], half_interval=0, min_interval=500)
    assert kept == [2]


def test_selection_duplicate_rule_spares_the_current_reading():
    """Selection duplicate rule spares the current reading."""
    candidates = [(_at(10), False), (_at(449), False), (_at(450), False), (_at(30), True)]
    candidates.sort(key=lambda candidate: candidate[0])
    kept = select_history_readings(candidates, [_at(0)], half_interval=450, min_interval=0)
    assert [candidates[i][0] for i in kept] == [_at(30), _at(450)]


def test_selection_does_not_apply_the_duplicate_rule_inside_one_request():
    """Selection does not apply the duplicate rule inside one request."""
    candidates = [(_at(0), False), (_at(1), False), (_at(2), False)]
    assert select_history_readings(candidates, [], half_interval=450, min_interval=0) == [0, 1, 2]
