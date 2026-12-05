# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Tests for GET /api/dashboard endpoint."""
import json
import uuid

import pytest
from sqlalchemy import event

from core.config import get_settings
from core.db import create_session, engine
from oss.models.pressure_reading import PressureReading
from oss.models.temp_reading import TempReading
from oss.schemas.gravity_reading import GravityReadingCreate
from oss.schemas.pressure_reading import PressureReadingCreate
from oss.schemas.temp_reading import TempReadingCreate
from oss.services.batch import BatchService
from oss.services.device import DeviceService
from oss.services.gravity import GravityService
from oss.services.pressure import PressureService
from oss.services.temp_reading import TempService
from tests.conftest import truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}

BATCH_DATA = {
    "name": "Dashboard Test Batch",
    "status": "fermenting",
    "og": 1.055,
    "fg": 1.010,
}

GRAVITY_DATA = {
    "temperature": 20.0,
    "gravity": 1.050,
    "battery": 3.8,
    "rssi": -75.0,
    "excluded": False,
}


@pytest.fixture(autouse=True)
def clean_db():
    """Truncate database before each test."""
    truncate_database()


def _create_batch(app_client, **kwargs) -> str:
    """Create a batch and return its id."""
    data = {**BATCH_DATA, **kwargs}
    r = app_client.post("/batches", json=data, headers=headers)
    assert r.status_code == 201
    return json.loads(r.text)["id"]


def _create_device(app_client, name="DashDev", device_type="gravitymon") -> dict:
    """Create a device and return its JSON response."""
    r = app_client.post(
        "/devices",
        json={"name": name, "deviceType": device_type, "description": "", "chipFamily": "ESP32",
              "collectLogs": False},
        headers=headers,
    )
    assert r.status_code == 201
    return r.json()


def test_dashboard_empty(app_client):
    """Fresh database returns 200 with empty lists for all dashboard keys."""
    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert "devices" in body
    assert "batches" in body
    assert "taps" in body
    assert "vessels" in body
    assert body["devices"] == []
    assert body["batches"] == []
    assert body["taps"] == []
    assert body["vessels"] == []


def test_dashboard_with_device(app_client):
    """Device created via POST appears in dashboard devices list."""
    dev = _create_device(app_client, name="DashDevice1")
    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    ids = [d["id"] for d in body["devices"]]
    assert dev["id"] in ids


def test_dashboard_with_active_batch(app_client):
    """Batch with accept_ingest=True appears in dashboard batches list."""
    batch_id = _create_batch(app_client, name="ActiveBatch", accept_ingest=True)

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    ids = [b["id"] for b in body["batches"]]
    assert batch_id in ids


def test_dashboard_with_tap(app_client):
    """Tap created via POST appears in dashboard taps list."""
    r = app_client.post(
        "/taps",
        json={"name": "Main Tap", "tapNumber": 1, "location": "Kegerator"},
        headers=headers,
    )
    assert r.status_code == 201
    tap_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    ids = [t["id"] for t in body["taps"]]
    assert tap_id in ids


def test_dashboard_tap_includes_vessel_id(app_client):
    """Tap with an assigned vessel exposes the vessel's id in the dashboard response."""
    r = app_client.post(
        "/taps",
        json={"name": "Vessel Tap", "tapNumber": 2, "location": "Kegerator"},
        headers=headers,
    )
    assert r.status_code == 201
    tap_id = r.json()["id"]

    r = app_client.post(
        "/vessels",
        json={
            "vesselNumber": 2,
            "vesselType": "keg",
            "name": "TapKeg",
            "fillDate": "2026-05-01",
            "totalVolume": 19.0,
            "volumeRemaining": 19.0,
            "status": "filled",
        },
        headers=headers,
    )
    assert r.status_code == 201
    vessel_id = r.json()["id"]

    r = app_client.patch(
        f"/vessels/{vessel_id}",
        json={"tapId": tap_id},
        headers=headers,
    )
    assert r.status_code == 200

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    match = next(t for t in body["taps"] if t["id"] == tap_id)
    assert match["vesselId"] == vessel_id


@pytest.mark.parametrize("notes, expected", [
    ("Imported from Brewer's Friend session 4711\nBatch code: X", "4711"),
    ("Some text\nImported from Brewer's Friend session 42\n", "42"),
    ("Imported from Brewer's Friend session 7 and more", None),
    ("Imported from Brewer's Friend session abc", None),
    ("Imported from Brewer's Friend session ", None),
    ("Imported from Brewer's Friend session 12a", None),
    ("Imported from Brewfather batch 4711", None),
    ("", None),
])
def test_dashboard_batch_carries_the_imported_brewers_friend_session(app_client, notes, expected):
    """The row names the Brewer's Friend session from the notes marker line, else null."""
    batch_id = _create_batch(app_client, name="Imported", accept_ingest=True, notes=notes)
    row = next(b for b in app_client.get("/dashboard", headers=headers).json()["batches"]
               if b["id"] == batch_id)
    assert row["brewersFriendSessionId"] == expected
    assert "notes" not in row


def test_dashboard_batch_without_notes_has_no_brewers_friend_session(app_client):
    """A batch with no notes at all has a null session id."""
    batch_id = _create_batch(app_client, name="Plain", accept_ingest=True)
    row = next(b for b in app_client.get("/dashboard", headers=headers).json()["batches"]
               if b["id"] == batch_id)
    assert row["brewersFriendSessionId"] is None


def test_dashboard_batch_with_brew_date(app_client):
    """Active batch with brew_date produces a non-None day_count in dashboard response."""
    _create_batch(app_client, name="BrewDateBatch", accept_ingest=True, brew_date="2026-04-01")
    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    batches = r.json()["batches"]
    assert any(b["dayCount"] is not None for b in batches)


def test_dashboard_device_with_gravity_reading(app_client):
    """Device with batch_role=gravity and a reading has latest_reading populated."""
    batch_id = _create_batch(app_client, accept_ingest=True)
    dev = _create_device(app_client, name="GravityDev")
    dev_id = uuid.UUID(dev["id"])

    session = create_session()
    device = DeviceService(session).get(dev_id)
    device.batch_role = "gravity"
    device.batch_id = uuid.UUID(batch_id)
    session.commit()

    GravityService(session).create(GravityReadingCreate(
        batch_id=uuid.UUID(batch_id),
        device_id=dev_id,
        gravity=1.048,
        temperature=19.5,
        battery_percent=87.12345,
    ))

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    devices = r.json()["devices"]
    match = next((d for d in devices if d["id"] == str(dev_id)), None)
    assert match is not None
    assert match["latestReading"] is not None
    assert match["latestReading"]["gravity"] == 1.048
    assert match["latestReading"]["batteryPercent"] == 87.12345
    batch = next(b for b in r.json()["batches"] if b["id"] == batch_id)
    assert batch["batteryPercent"] == 87.12345


def test_dashboard_temp_probe_only_batch_reports_current_temp(app_client):
    """A batch with only a nominated temp_device_id (no gravity/pressure device) still
    gets current_temp populated — sourced from that device, not guessed from a reading
    that doesn't exist."""
    batch_id = _create_batch(app_client, name="TempProbeOnlyBatch", accept_ingest=True)
    dev = _create_device(app_client, name="TempOnlyDev")
    dev_id = uuid.UUID(dev["id"])
    batch_uuid = uuid.UUID(batch_id)

    session = create_session()
    batch = BatchService(session).get(batch_uuid)
    batch.temp_device_id = dev_id
    session.commit()

    TempService(session).create(TempReadingCreate(
        batch_id=batch_uuid,
        device_id=dev_id,
        temperature=18.4,
        battery=None,
        rssi=-60.0,
    ))

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    batches = r.json()["batches"]
    match = next(b for b in batches if b["id"] == batch_id)
    assert match["currentGravity"] is None
    assert match["currentPressure"] is None
    assert match["currentTemp"] == 18.4
    assert match["tempDeviceId"] == str(dev_id)
    assert match["rssi"] == -60.0
    assert match["lastReadingAt"] is not None


def test_dashboard_batch_first_gravity(app_client):
    """Batch with multiple gravity readings exposes the earliest reading as first_gravity."""
    batch_id = _create_batch(app_client, name="FirstGravityBatch", accept_ingest=True)

    r = app_client.post(
        f"/batches/{batch_id}/gravity",
        json={**GRAVITY_DATA, "gravity": 1.052, "createdAt": "2026-04-01T08:00:00Z"},
        headers=headers,
    )
    assert r.status_code == 201
    r = app_client.post(
        f"/batches/{batch_id}/gravity",
        json={**GRAVITY_DATA, "gravity": 1.020, "createdAt": "2026-04-05T08:00:00Z"},
        headers=headers,
    )
    assert r.status_code == 201

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    batches = r.json()["batches"]
    match = next(b for b in batches if b["id"] == batch_id)
    assert match["firstGravity"] == 1.052


def test_dashboard_batch_first_gravity_null_without_readings(app_client):
    """Batch with no gravity readings has first_gravity == None in the dashboard response."""
    batch_id = _create_batch(app_client, name="NoGravityBatch", accept_ingest=True)

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    batches = r.json()["batches"]
    match = next(b for b in batches if b["id"] == batch_id)
    assert match["firstGravity"] is None
    assert match["firstReadingAt"] is None


def test_dashboard_batch_first_reading_at_uses_earliest_measurement(app_client):
    """The dashboard age anchor is the first reading across every batch stream."""
    batch_id = _create_batch(app_client, name="FirstMeasurementBatch", accept_ingest=True)

    gravity = app_client.post(
        f"/batches/{batch_id}/gravity",
        json={**GRAVITY_DATA, "createdAt": "2026-04-02T08:00:00Z"},
        headers=headers,
    )
    assert gravity.status_code == 201
    pressure = app_client.post(
        f"/batches/{batch_id}/pressure",
        json={"pressure": 101.3, "createdAt": "2026-04-01T08:00:00Z"},
        headers=headers,
    )
    assert pressure.status_code == 201
    temperature = app_client.post(
        f"/batches/{batch_id}/temp",
        json={"temperature": 19.5, "createdAt": "2026-03-31T08:00:00Z"},
        headers=headers,
    )
    assert temperature.status_code == 201

    response = app_client.get("/dashboard", headers=headers)
    assert response.status_code == 200
    match = next(b for b in response.json()["batches"] if b["id"] == batch_id)
    assert match["firstReadingAt"] == "2026-03-31T08:00:00Z"


def test_dashboard_device_with_pressure_reading(app_client):
    """Device with batch_role=pressure and a reading has latest_reading populated."""
    batch_id = _create_batch(app_client, accept_ingest=True)
    dev = _create_device(app_client, name="PressureDev", device_type="pressuremon")
    dev_id = uuid.UUID(dev["id"])

    session = create_session()
    device = DeviceService(session).get(dev_id)
    device.batch_role = "pressure"
    device.batch_id = uuid.UUID(batch_id)
    session.commit()

    PressureService(session).create(PressureReadingCreate(
        batch_id=uuid.UUID(batch_id),
        device_id=dev_id,
        pressure=105.0,
        temperature=18.0,
        battery_percent=72.54321,
    ))

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    devices = r.json()["devices"]
    match = next((d for d in devices if d["id"] == str(dev_id)), None)
    assert match is not None
    assert match["latestReading"] is not None
    assert match["latestReading"]["pressure"] == 105.0
    assert match["latestReading"]["batteryPercent"] == 72.54321


def _vessel_assigned_pressuremon(app_client, pressure):
    """Create a pressuremon assigned to a vessel (no batch role) with one reading."""
    batch_id = _create_batch(app_client, name="VesselBatch", status="packaged")
    r = app_client.post(
        "/vessels",
        json={"batchId": batch_id, "vesselNumber": 1, "vesselType": "keg", "name": "K",
              "fillDate": "2026-05-01", "totalVolume": 19.0, "volumeRemaining": 19.0,
              "status": "filled"},
        headers=headers,
    )
    assert r.status_code == 201
    vessel_id = uuid.UUID(r.json()["id"])
    dev_id = uuid.UUID(_create_device(app_client, name="VesselPM", device_type="pressuremon")["id"])

    session = create_session()
    device = DeviceService(session).get(dev_id)
    device.vessel_id = vessel_id
    device.batch_role = None
    session.add(PressureReading(vessel_id=vessel_id, device_id=dev_id, pressure=pressure,
                                temperature=4.5))
    session.commit()
    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    return next(d for d in r.json()["devices"] if d["id"] == str(dev_id))


def test_dashboard_vessel_assigned_pressure_device_has_latest_reading(app_client):
    """A pressuremon in a vessel (batch_role null) still shows its latest reading."""
    match = _vessel_assigned_pressuremon(app_client, 12.5)
    assert match["batchRole"] is None
    assert match["latestReading"]["pressure"] == 12.5
    assert match["latestReading"]["temperature"] == 4.5


def test_dashboard_vessel_assigned_null_pressure_keeps_reading(app_client):
    """A reading without a pressure value is still returned, with pressure null."""
    match = _vessel_assigned_pressuremon(app_client, None)
    assert match["latestReading"] is not None
    assert match["latestReading"]["pressure"] is None
    assert match["latestReading"]["temperature"] == 4.5


def _chamber_controller_dashboard(app_client, role, reading):
    """Create a chamber controller with the given role and reading; return its dashboard entry."""
    batch_id = uuid.UUID(_create_batch(app_client, accept_ingest=True))
    dev_id = uuid.UUID(
        _create_device(app_client, name="Chamber", device_type="chamber_controller")["id"])
    session = create_session()
    device = DeviceService(session).get(dev_id)
    device.batch_role = role
    device.batch_id = batch_id if role else None
    session.add(reading(batch_id if role else None, dev_id))
    session.commit()
    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    return next(d for d in r.json()["devices"] if d["id"] == str(dev_id))


def test_dashboard_chamber_controller_without_role_reads_temperature(app_client):
    """A chamber controller with no batch role reports its latest temperature reading."""
    match = _chamber_controller_dashboard(
        app_client, None,
        lambda _batch, dev: TempReading(device_id=dev, temperature=3.5))
    assert match["latestReading"]["temperature"] == 3.5


def test_dashboard_chamber_controller_with_chamber_role_reads_pressure(app_client):
    """The chamber batch role keeps reading pressure."""
    match = _chamber_controller_dashboard(
        app_client, "chamber",
        lambda batch, dev: PressureReading(batch_id=batch, device_id=dev, pressure=7.0,
                                           temperature=5.0))
    assert match["latestReading"]["pressure"] == 7.0


def test_dashboard_with_vessel(app_client):
    """Vessel linked to a batch appears in dashboard vessels list."""
    batch_id = _create_batch(app_client, name="VesselBatch", status="packaged")
    r = app_client.post(
        "/vessels",
        json={
            "batchId": batch_id,
            "vesselNumber": 1,
            "vesselType": "keg",
            "name": "DashKeg",
            "fillDate": "2026-05-01",
            "totalVolume": 19.0,
            "volumeRemaining": 19.0,
            "status": "filled",
        },
        headers=headers,
    )
    assert r.status_code == 201
    vessel_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    ids = [v["id"] for v in body["vessels"]]
    assert vessel_id in ids

def test_dashboard_ready_batch_appears(app_client):
    """Packaged batch with ready_date <= today appears in ready_batches."""
    r = app_client.post(
        "/batches",
        json={
            "name": "ReadyBatch",
            "status": "packaged",
            "packageDate": "2026-01-01",
            "conditioningDays": 14,
        },
        headers=headers,
    )
    assert r.status_code == 201
    batch_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert "readyBatches" in body
    ids = [b["id"] for b in body["readyBatches"]]
    assert batch_id in ids
    match = next(b for b in body["readyBatches"] if b["id"] == batch_id)
    assert match["kind"] == "batch"
    assert match["readyDate"] is not None


def test_dashboard_not_yet_ready_batch_excluded(app_client):
    """Packaged batch with future ready_date does not appear in ready_batches."""
    r = app_client.post(
        "/batches",
        json={
            "name": "NotYetBatch",
            "status": "packaged",
            "packageDate": "2099-01-01",
            "conditioningDays": 14,
        },
        headers=headers,
    )
    assert r.status_code == 201
    batch_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    ids = [b["id"] for b in r.json()["readyBatches"]]
    assert batch_id not in ids


def test_dashboard_archived_batch_excluded_from_ready(app_client):
    """Archived batch does not appear in ready_batches even if past ready_date."""
    r = app_client.post(
        "/batches",
        json={
            "name": "ArchivedBatch",
            "status": "packaged",
            "packageDate": "2026-01-01",
            "conditioningDays": 14,
        },
        headers=headers,
    )
    assert r.status_code == 201
    batch_id = r.json()["id"]

    app_client.patch(f"/batches/{batch_id}", json={"status": "archived"}, headers=headers)

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    ids = [b["id"] for b in r.json()["readyBatches"]]
    assert batch_id not in ids


def test_dashboard_batch_missing_conditioning_days_excluded(app_client):
    """Packaged batch without conditioning_days does not appear in ready_batches."""
    r = app_client.post(
        "/batches",
        json={
            "name": "NoDaysBatch",
            "status": "packaged",
            "packageDate": "2026-01-01",
        },
        headers=headers,
    )
    assert r.status_code == 201
    batch_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    ids = [b["id"] for b in r.json()["readyBatches"]]
    assert batch_id not in ids


def test_dashboard_ready_vessel_appears(app_client):
    """Filled vessel with conditioning complete appears in ready_vessels."""
    batch_id = _create_batch(app_client, name="VBatch", status="packaged")
    r = app_client.post(
        "/vessels",
        json={
            "batchId": batch_id,
            "vesselNumber": 1,
            "vesselType": "keg",
            "name": "ReadyKeg",
            "fillDate": "2026-01-01",
            "conditioningDays": 14,
            "totalVolume": 19.0,
            "volumeRemaining": 19.0,
            "status": "filled",
        },
        headers=headers,
    )
    assert r.status_code == 201
    vessel_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert "readyVessels" in body
    ids = [v["id"] for v in body["readyVessels"]]
    assert vessel_id in ids
    match = next(v for v in body["readyVessels"] if v["id"] == vessel_id)
    assert match["kind"] == "vessel"
    assert match["readyDate"] is not None


def test_dashboard_vessel_wrong_status_excluded(app_client):
    """Vessel with status != filled does not appear in ready_vessels."""
    batch_id = _create_batch(app_client, name="VBatch2", status="packaged")
    r = app_client.post(
        "/vessels",
        json={
            "batchId": batch_id,
            "vesselNumber": 2,
            "vesselType": "keg",
            "name": "ServingKeg",
            "fillDate": "2026-01-01",
            "conditioningDays": 14,
            "totalVolume": 19.0,
            "volumeRemaining": 15.0,
            "status": "serving",
        },
        headers=headers,
    )
    assert r.status_code == 201
    vessel_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    ids = [v["id"] for v in r.json()["readyVessels"]]
    assert vessel_id not in ids


def test_dashboard_vessel_missing_conditioning_days_excluded(app_client):
    """Filled vessel without conditioning_days does not appear in ready_vessels."""
    batch_id = _create_batch(app_client, name="VBatch3", status="packaged")
    r = app_client.post(
        "/vessels",
        json={
            "batchId": batch_id,
            "vesselNumber": 3,
            "vesselType": "keg",
            "name": "NoDaysKeg",
            "fillDate": "2026-01-01",
            "totalVolume": 19.0,
            "volumeRemaining": 19.0,
            "status": "filled",
        },
        headers=headers,
    )
    assert r.status_code == 201
    vessel_id = r.json()["id"]

    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    ids = [v["id"] for v in r.json()["readyVessels"]]
    assert vessel_id not in ids


def _create_keg(app_client, name, batch_id=None, tap_id=None) -> str:
    """Create a filled, conditioned keg and return its id."""
    payload = {
        "vesselNumber": 1,
        "vesselType": "keg",
        "name": name,
        "fillDate": "2026-01-01",
        "conditioningDays": 14,
        "totalVolume": 19.0,
        "volumeRemaining": 19.0,
        "status": "filled",
    }
    if batch_id:
        payload["batchId"] = batch_id
    if tap_id:
        payload["tapId"] = tap_id
    r = app_client.post("/vessels", json=payload, headers=headers)
    assert r.status_code == 201
    return r.json()["id"]


def _ready_names(app_client) -> list:
    body = app_client.get("/dashboard", headers=headers).json()
    return [i["name"] for i in body["readyBatches"] + body["readyVessels"]]


def test_dashboard_on_tap_lists_batch_once_when_vessel_has_same_batch(app_client):
    """A keg on a tap and the batch inside it are one row, labelled with the batch name."""
    tap_id = app_client.post(
        "/taps", json={"name": "T1", "tapNumber": 1}, headers=headers
    ).json()["id"]
    batch_id = _create_batch(app_client, name="Tap Lager", status="packaged")
    _create_keg(app_client, "Keg Alpha", batch_id=batch_id, tap_id=tap_id)

    assert _ready_names(app_client) == ["Tap Lager"]


def test_dashboard_on_tap_packaged_batch_and_its_vessel_are_one_row(app_client):
    """A conditioned batch and the conditioned keg holding it are not two rows off tap."""
    batch_id = _create_batch(
        app_client, name="Shelf Stout", status="packaged",
        packageDate="2026-01-01", conditioningDays=7,
    )
    _create_keg(app_client, "Keg Beta", batch_id=batch_id)

    assert _ready_names(app_client) == ["Shelf Stout"]


def test_dashboard_on_tap_vessel_without_batch_uses_vessel_name(app_client):
    """A vessel with no batch is listed by its own name."""
    _create_keg(app_client, "Empty Keg Gamma")

    assert _ready_names(app_client) == ["Empty Keg Gamma"]


def test_dashboard_on_tap_vessel_with_unlisted_batch_uses_batch_name(app_client):
    """A ready keg whose batch is not itself ready is labelled with the batch name."""
    batch_id = _create_batch(app_client, name="Fermenting IPA", status="fermenting")
    _create_keg(app_client, "Keg Delta", batch_id=batch_id)

    assert _ready_names(app_client) == ["Fermenting IPA"]


def test_dashboard_ready_empty_lists_by_default(app_client):
    """Fresh dashboard includes readyBatches and readyVessels keys (empty)."""
    r = app_client.get("/dashboard", headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert "readyBatches" in body
    assert "readyVessels" in body
    assert body["readyBatches"] == []
    assert body["readyVessels"] == []


def _count_dashboard_queries(app_client, entity_count: int) -> int:
    """Build `entity_count` of each entity, then count statements for one request."""
    for i in range(entity_count):
        batch_id = _create_batch(app_client, name=f"Budget Batch {i}")
        dev = _create_device(app_client, name=f"BudgetDev{i}")
        app_client.patch(
            f"/devices/{dev['id']}",
            json={"batchId": batch_id, "batchRole": "gravity"},
            headers=headers,
        )
        app_client.post(
            "/vessels",
            json={"vesselType": "keg", "name": f"Budget Keg {i}", "fillDate": "2026-01-01",
                  "totalVolume": 19.0, "volumeRemaining": 19.0, "status": "clean"},
            headers=headers,
        )
        app_client.post(
            "/taps",
            json={"name": f"Budget Tap {i}", "tapNumber": i + 1},
            headers=headers,
        )

    statements = []

    def _record(_conn, _cursor, statement, *_rest):
        statements.append(statement)

    event.listen(engine, "before_cursor_execute", _record)
    try:
        r = app_client.get("/dashboard", headers=headers)
        assert r.status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", _record)
    return len(statements)


def test_dashboard_query_count_does_not_grow_with_entity_count(app_client):
    """The home screen must not be O(entities) in round trips.

    It was: ~2.8 queries per entity, so 229 statements for twenty of each thing.
    A count assertion is the only kind of test that catches an N+1 — every query
    involved is individually cheap and correctly indexed, and the endpoint returns
    the same body either way.

    The assertion is on the *slope*, not an absolute number, so ordinary changes to
    the endpoint do not have to keep re-baselining a magic constant.
    """
    truncate_database()
    small = _count_dashboard_queries(app_client, 3)
    truncate_database()
    large = _count_dashboard_queries(app_client, 12)

    growth_per_entity = (large - small) / 9
    assert growth_per_entity <= 0.5, (
        f"dashboard queries grow {growth_per_entity:.1f} per entity "
        f"({small} at 3, {large} at 12) — a relation is still being fetched per row"
    )
