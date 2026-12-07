# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""KegMon level, pour and beer lookup for a vessel that holds no batch."""
import hashlib
import uuid as _uuid

from core.config import get_settings
from core.db import create_session, get_session
from core.models.registry import resolve_model
from tests.conftest import truncate_database

Tap = resolve_model("Tap")
PourEvent = resolve_model("PourEvent")

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}


def _create_tap_with_token(app_client, token: str) -> dict:
    """Create a tap and give it a known ingest token (hash kept in sync)."""
    r = app_client.post("/taps", json={"name": "Test Tap", "tapNumber": 1}, headers=headers)
    assert r.status_code == 201
    tap_id = r.json()["id"]
    db = next(get_session())
    tap = db.get(Tap, _uuid.UUID(tap_id))
    tap.token = token
    tap.token_hash = hashlib.sha256(token.encode()).hexdigest()
    db.commit()
    return {"id": tap_id, "token": token}


def _vessel(app_client, vessel_id) -> dict:
    return app_client.get(f"/vessels/{vessel_id}", headers=headers).json()


def _count_rows(model) -> int:
    session = create_session()
    try:
        return session.query(model).count()
    finally:
        session.close()


def _batchless_keg_on_tap(app_client, token: str, **own_beer) -> tuple[dict, str]:
    """A keg with no batch on a new tap; returns the tap and the vessel id."""
    tap = _create_tap_with_token(app_client, token)
    vessel_id = app_client.post("/vessels", json={
        "vesselType": "keg", "name": "Loose keg", "fillDate": "2026-05-01",
        "totalVolume": 20.0, "volumeRemaining": 20.0, "status": "serving", **own_beer,
    }, headers=headers).json()["id"]
    app_client.patch(f"/vessels/{vessel_id}", json={"tapId": tap["id"]}, headers=headers)
    return tap, vessel_id


def test_kegmon_level_for_a_vessel_without_batch_is_stored(app_client):
    """A level report for a vessel holding no batch updates the level and temperature."""
    truncate_database()
    tap, vessel_id = _batchless_keg_on_tap(app_client, "kegmon-nobatch-tok")
    r = app_client.post(
        "/ingest/kegmon",
        json={"volume": 10.0, "maxVolume": 19.0, "temperature": 20.0, "token": tap["token"]},
    )
    assert r.status_code == 200
    assert r.text == ""
    assert _count_rows(resolve_model("PourEvent")) == 0
    assert _count_rows(resolve_model("TempReading")) == 1
    vessel = _vessel(app_client, vessel_id)
    assert vessel["volumeRemaining"] == 10.0
    assert vessel["totalVolume"] == 19.0
    assert vessel["batchId"] is None


def test_kegmon_pour_for_a_vessel_without_batch_is_stored_with_empty_batch(app_client):
    """A pour creates a PourEvent with no batch, advances the tap total and is idempotent."""
    truncate_database()
    tap, vessel_id = _batchless_keg_on_tap(app_client, "kegmon-nobatch-pour")
    body = {"pour": 0.5, "eventId": "nb1", "volume": 19.5, "maxVolume": 20.0,
            "token": tap["token"]}
    assert app_client.post("/ingest/kegmon", json=body).status_code == 200
    assert app_client.post("/ingest/kegmon", json=body).status_code == 200

    session = create_session()
    try:
        events = session.query(PourEvent).all()
        assert [(str(e.vessel_id), e.batch_id, e.pour_amount) for e in events] == [
            (vessel_id, None, 0.5)]
        tap_row = session.get(resolve_model("Tap"), _uuid.UUID(tap["id"]))
        assert tap_row.total_volume_poured == 0.5
        assert tap_row.last_seen is not None
    finally:
        session.close()
    assert _vessel(app_client, vessel_id)["volumeRemaining"] == 19.5


def test_a_batch_linked_later_does_not_take_over_earlier_pours(app_client):
    """Pours stored while the vessel had no batch keep their empty batch id."""
    truncate_database()
    tap, vessel_id = _batchless_keg_on_tap(app_client, "kegmon-nobatch-link")
    app_client.post("/ingest/kegmon", json={
        "pour": 0.5, "eventId": "e1", "volume": 19.5, "maxVolume": 20.0, "token": tap["token"]})
    batch_id = app_client.post("/batches", json={"name": "Later"}, headers=headers).json()["id"]
    app_client.patch(f"/vessels/{vessel_id}", json={"batchId": batch_id}, headers=headers)
    app_client.post("/ingest/kegmon", json={
        "pour": 0.5, "eventId": "e2", "volume": 19.0, "maxVolume": 20.0, "token": tap["token"]})

    session = create_session()
    try:
        by_event = {e.event_id: e.batch_id for e in session.query(PourEvent).all()}
    finally:
        session.close()
    assert by_event["e1"] is None
    assert str(by_event["e2"]) == batch_id


def test_kegmon_beer_for_a_vessel_without_batch_answers_its_own_beer(app_client):
    """/ingest/kegmon/beer answers 200 from the vessel's own fields when it has no batch."""
    truncate_database()
    tap, _ = _batchless_keg_on_tap(
        app_client, "kegmon-nobatch-beer", beerName="House Lager", beerStyle="Helles",
        beerAbv=4.9, beerIbu=18, beerEbc=6)
    r = app_client.post("/ingest/kegmon/beer", json={"token": tap["token"]})
    assert r.status_code == 200
    assert r.json() == {"name": "House Lager", "abv": 4.9, "ibu": 18.0, "ebc": 6.0}


def test_kegmon_beer_for_a_vessel_without_beer_information(app_client):
    """No batch and no own beer name: 200 with the vessel's name and null values."""
    truncate_database()
    tap, _ = _batchless_keg_on_tap(app_client, "kegmon-nobatch-none")
    r = app_client.post("/ingest/kegmon/beer", json={"token": tap["token"]})
    assert r.status_code == 200
    assert r.json() == {"name": "Loose keg", "abv": None, "ibu": None, "ebc": None}


def test_kegmon_beer_for_a_tap_without_vessel_is_refused(app_client):
    """A tap with no vessel is the only 401 left besides an unknown token."""
    truncate_database()
    tap = _create_tap_with_token(app_client, "kegmon-novessel-beer")
    assert app_client.post("/ingest/kegmon/beer", json={"token": tap["token"]}).status_code == 401


def test_kegmon_beer_ignores_own_fields_while_a_batch_is_linked(app_client):
    """A linked batch wins over the vessel's own fields, which stay stored."""
    truncate_database()
    tap, vessel_id = _batchless_keg_on_tap(
        app_client, "kegmon-batch-wins", beerName="Own beer", beerAbv=1.0)
    batch_id = app_client.post(
        "/batches", json={"name": "Batch beer", "abv": 5.5}, headers=headers).json()["id"]
    app_client.patch(f"/vessels/{vessel_id}", json={"batchId": batch_id}, headers=headers)

    r = app_client.post("/ingest/kegmon/beer", json={"token": tap["token"]})
    assert r.json()["name"] == "Batch beer"
    assert r.json()["abv"] == 5.5
    assert _vessel(app_client, vessel_id)["beerName"] == "Own beer"
