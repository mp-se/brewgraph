# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""The beer a vessel shows: resolver, wire shape and its lifecycle rules."""
from types import SimpleNamespace

from core.config import get_settings
from oss.vessel_beer import resolve_vessel_beer
from tests.conftest import truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}

OWN = {"beerName": "House Lager", "beerStyle": "Helles", "beerAbv": 4.9,
       "beerIbu": 18, "beerEbc": 6}
BATCH = {"name": "Batch Wit", "style": "Witbier", "abv": 4.8, "ibu": 14, "ebc": 7}


def _vessel_row(**own):
    return SimpleNamespace(beer_name=own.get("name"), beer_style=own.get("style"),
                           beer_abv=own.get("abv"), beer_ibu=own.get("ibu"),
                           beer_ebc=own.get("ebc"))


def _batch_row(**values):
    base = {"name": "B", "style": "S", "abv": 5.0, "ibu": 10.0, "ebc": 8.0,
            "og_measured": None, "fg_measured": None}
    return SimpleNamespace(**{**base, **values})


def test_resolver_batch_wins_over_own_fields():
    """A linked batch is the whole answer; own fields are ignored."""
    beer = resolve_vessel_beer(_vessel_row(name="Own", abv=1.0), _batch_row())
    assert (beer.name, beer.style, beer.abv, beer.ibu, beer.ebc, beer.source) == (
        "B", "S", 5.0, 10.0, 8.0, "batch")


def test_resolver_batch_abv_is_measured_when_both_gravities_exist():
    """The measured ABV replaces the planned one only when both gravities exist."""
    measured = resolve_vessel_beer(
        _vessel_row(), _batch_row(og_measured=1.050, fg_measured=1.010))
    assert measured.abv != 5.0
    assert round(measured.abv, 1) == 5.3
    planned = resolve_vessel_beer(_vessel_row(), _batch_row(og_measured=1.050))
    assert planned.abv == 5.0


def test_resolver_uses_own_fields_without_a_batch():
    """Without a batch the vessel's own fields apply."""
    beer = resolve_vessel_beer(
        _vessel_row(name="Own", style="St", abv=4.0, ibu=1.0, ebc=2.0), None)
    assert (beer.name, beer.style, beer.abv, beer.ibu, beer.ebc, beer.source) == (
        "Own", "St", 4.0, 1.0, 2.0, "vessel")


def test_resolver_none_without_batch_or_own_name():
    """No batch and no own name resolves to nothing, even with other own values."""
    beer = resolve_vessel_beer(_vessel_row(abv=4.0), None)
    assert beer.source == "none"
    assert (beer.name, beer.abv) == (None, None)


def _keg(app_client, **extra) -> dict:
    body = {"vesselType": "keg", "name": "Keg", "fillDate": "2026-05-01", "totalVolume": 19.0,
            "volumeRemaining": 19.0, "status": "filled", **extra}
    r = app_client.post("/vessels", json=body, headers=headers)
    assert r.status_code == 201, r.text
    return r.json()


def _batch(app_client) -> dict:
    r = app_client.post("/batches", json=BATCH, headers=headers)
    assert r.status_code == 201
    return r.json()


def _get(app_client, vessel_id) -> dict:
    return app_client.get(f"/vessels/{vessel_id}", headers=headers).json()


def test_vessel_round_trips_own_fields_and_resolved_beer(app_client):
    """The own fields are stored as sent; `resolvedBeer` reports the vessel as source."""
    truncate_database()
    vessel = _keg(app_client, **OWN)
    assert (vessel["beerName"], vessel["beerStyle"], vessel["beerAbv"], vessel["beerIbu"],
            vessel["beerEbc"]) == ("House Lager", "Helles", 4.9, 18.0, 6.0)
    assert vessel["resolvedBeer"] == {"name": "House Lager", "style": "Helles", "abv": 4.9,
                                      "ibu": 18.0, "ebc": 6.0, "source": "vessel"}
    assert _get(app_client, vessel["id"])["resolvedBeer"]["source"] == "vessel"


def test_vessel_without_beer_information_resolves_to_none(app_client):
    """A vessel with neither a batch nor an own name reports source none."""
    truncate_database()
    vessel = _keg(app_client)
    assert vessel["beerName"] is None
    assert vessel["resolvedBeer"]["source"] == "none"
    assert vessel["resolvedBeer"]["name"] is None


def test_own_fields_are_validated(app_client):
    """Name and style are capped at 60 characters; ABV, IBU and EBC cannot be negative."""
    truncate_database()
    vessel = _keg(app_client)
    for body in ({"beerName": "x" * 61}, {"beerStyle": "x" * 61}, {"beerAbv": -1},
                 {"beerIbu": -1}, {"beerEbc": -1}):
        r = app_client.patch(f"/vessels/{vessel['id']}", json=body, headers=headers)
        assert r.status_code == 422, body


def test_linked_batch_wins_and_own_fields_stay_stored(app_client):
    """Linking a batch ignores the own fields without copying or clearing them."""
    truncate_database()
    vessel = _keg(app_client, **OWN)
    batch = _batch(app_client)
    r = app_client.patch(f"/vessels/{vessel['id']}", json={"batchId": batch["id"]},
                         headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["resolvedBeer"]["source"] == "batch"
    assert body["resolvedBeer"]["name"] == "Batch Wit"
    assert body["beerName"] == "House Lager"

    again = app_client.patch(f"/vessels/{vessel['id']}", json={"beerName": "Edited"},
                             headers=headers).json()
    assert again["beerName"] == "Edited"
    assert again["resolvedBeer"]["name"] == "Batch Wit"

    listed = app_client.get("/vessels", headers=headers).json()["items"][0]
    assert listed["batchName"] == "Batch Wit"
    assert listed["resolvedBeer"]["source"] == "batch"


def test_unlink_with_empty_own_fields_keeps_a_copy_of_the_batch(app_client):
    """Unlinking a vessel that stays filled copies the batch's beer into the empty fields."""
    truncate_database()
    batch = _batch(app_client)
    vessel = _keg(app_client, batchId=batch["id"])
    r = app_client.patch(f"/vessels/{vessel['id']}",
                         json={"batchId": None, "status": "filled", "volumeRemaining": 10},
                         headers=headers)
    assert r.status_code == 200
    body = r.json()
    assert body["batchId"] is None
    assert (body["beerName"], body["beerStyle"], body["beerAbv"], body["beerIbu"],
            body["beerEbc"]) == ("Batch Wit", "Witbier", 4.8, 14.0, 7.0)
    assert body["resolvedBeer"]["source"] == "vessel"
    assert body["resolvedBeer"]["name"] == "Batch Wit"


def test_unlink_with_own_fields_leaves_them_untouched(app_client):
    """Own values the brewer typed are not overwritten when the batch goes."""
    truncate_database()
    batch = _batch(app_client)
    vessel = _keg(app_client, batchId=batch["id"], **OWN)
    body = app_client.patch(f"/vessels/{vessel['id']}",
                            json={"batchId": None, "status": "filled", "volumeRemaining": 10},
                            headers=headers).json()
    assert (body["beerName"], body["beerStyle"], body["beerAbv"]) == (
        "House Lager", "Helles", 4.9)
    assert body["resolvedBeer"]["name"] == "House Lager"


def test_batch_delete_with_empty_own_fields_keeps_a_copy(app_client):
    """Deleting the batch copies its beer into a linked vessel with empty own fields."""
    truncate_database()
    batch = _batch(app_client)
    vessel = _keg(app_client, batchId=batch["id"])
    assert app_client.delete(f"/batches/{batch['id']}", headers=headers).status_code == 204

    body = _get(app_client, vessel["id"])
    assert (body["beerName"], body["beerAbv"]) == ("Batch Wit", 4.8)
    assert body["resolvedBeer"]["source"] == "vessel"
    assert body["resolvedBeer"]["name"] == "Batch Wit"


def test_batch_delete_with_own_fields_leaves_them_untouched(app_client):
    """Deleting the batch does not overwrite the vessel's own values; they apply again."""
    truncate_database()
    batch = _batch(app_client)
    vessel = _keg(app_client, batchId=batch["id"], **OWN)
    app_client.delete(f"/batches/{batch['id']}", headers=headers)

    body = _get(app_client, vessel["id"])
    assert body["beerName"] == "House Lager"
    assert body["resolvedBeer"]["source"] == "vessel"
    assert body["resolvedBeer"]["name"] == "House Lager"


def test_emptying_a_vessel_clears_its_own_fields(app_client):
    """The Empty action (`batchId: null`) makes the vessel clean and nulls the own fields."""
    truncate_database()
    batch = _batch(app_client)
    vessel = _keg(app_client, batchId=batch["id"], **OWN)
    body = app_client.patch(f"/vessels/{vessel['id']}", json={"batchId": None},
                            headers=headers).json()
    assert body["status"] == "clean"
    assert [body[k] for k in OWN] == [None] * 5
    assert body["resolvedBeer"]["source"] == "none"


def test_cleaning_by_status_clears_its_own_fields(app_client):
    """`status: clean` nulls the own fields of a batchless vessel too."""
    truncate_database()
    vessel = _keg(app_client, **OWN)
    body = app_client.patch(f"/vessels/{vessel['id']}", json={"status": "clean"},
                            headers=headers).json()
    assert [body[k] for k in OWN] == [None] * 5


def test_creating_a_clean_vessel_drops_its_own_fields(app_client):
    """A vessel created clean holds no beer, whatever the payload carried."""
    truncate_database()
    vessel = _keg(app_client, status="clean", **OWN)
    assert [vessel[k] for k in OWN] == [None] * 5


def test_tap_and_dashboard_rows_carry_the_resolved_beer(app_client):
    """Tap, dashboard tap and dashboard vessel rows use the same resolver."""
    truncate_database()
    tap = app_client.post("/taps", json={"name": "T1", "tapNumber": 1}, headers=headers).json()
    vessel = _keg(app_client, **OWN)
    app_client.patch(f"/vessels/{vessel['id']}", json={"tapId": tap["id"]}, headers=headers)

    dashboard = app_client.get("/dashboard", headers=headers).json()
    expected = {"name": "House Lager", "style": "Helles", "abv": 4.9, "ibu": 18.0,
                "ebc": 6.0, "source": "vessel"}
    assert dashboard["taps"][0]["resolvedBeer"] == expected
    assert dashboard["vessels"][0]["resolvedBeer"] == expected
    assert dashboard["readyVessels"][0]["name"] == "House Lager"

    batch = _batch(app_client)
    app_client.patch(f"/vessels/{vessel['id']}", json={"batchId": batch["id"]}, headers=headers)
    dashboard = app_client.get("/dashboard", headers=headers).json()
    assert dashboard["taps"][0]["resolvedBeer"]["source"] == "batch"
    assert dashboard["vessels"][0]["resolvedBeer"]["name"] == "Batch Wit"
    assert dashboard["taps"][0]["batchName"] == "Batch Wit"


def test_empty_tap_row_resolves_to_none(app_client):
    """A tap with no vessel has no beer."""
    truncate_database()
    app_client.post("/taps", json={"name": "T1", "tapNumber": 1}, headers=headers)
    dashboard = app_client.get("/dashboard", headers=headers).json()
    assert dashboard["taps"][0]["resolvedBeer"]["source"] == "none"
