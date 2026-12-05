# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Tests for core/routers/brewfather.py — Brewfather API proxy endpoints."""
from unittest.mock import AsyncMock, MagicMock, patch

import httpx
from pydantic import SecretStr

from core.config import get_settings

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}

_NO_KEY_SETTINGS = {
    "brewfather_user_key": SecretStr(""),
    "brewfather_api_key": SecretStr(""),
}


def _mock_settings(user_key="user", api_key="key"):
    s = MagicMock()
    s.brewfather_user_key = SecretStr(user_key)
    s.brewfather_api_key = SecretStr(api_key)
    return s


def _fake_batch():
    return {
        "_id": "abc123",
        "name": "Test Lager",
        "brewer": "Magnus",
        "brewDate": 1700000000000,
        "recipe": {
            "name": "Test Lager",
            "abv": 5.0,
            "color": 10.0,
            "ibu": 25.0,
            "og": 1.050,
            "fg": 1.010,
            "carbonation": 2.3,
            "style": {"name": "Pilsner"},
            "fermentation": {"steps": [{"stepTemp": 12, "stepTime": 14, "type": "Primary"}]},
        },
    }


def _fake_batch_with_hops(hops):
    batch = _fake_batch()
    batch["recipe"]["hops"] = hops
    return batch


def _async_client_mock(response_data, side_effect=None):
    mock_response = MagicMock()
    mock_response.json.return_value = response_data

    mock_client = AsyncMock()
    if side_effect:
        mock_client.get = AsyncMock(side_effect=side_effect)
    else:
        mock_client.get = AsyncMock(return_value=mock_response)
    mock_client.__aenter__ = AsyncMock(return_value=mock_client)
    mock_client.__aexit__ = AsyncMock(return_value=None)
    return mock_client


# ---------------------------------------------------------------------------
# GET /brewfather/batch/
# ---------------------------------------------------------------------------

def _batch_with(batch_id, brew_date):
    batch = _fake_batch()
    batch["_id"] = batch_id
    if brew_date is None:
        del batch["brewDate"]
    else:
        batch["brewDate"] = brew_date
    return batch


def test_list_no_flags_makes_single_request_without_status(app_client):
    """GET with no status flags makes one request with no status filter."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        client = _async_client_mock([_fake_batch()])
        mock_cls.return_value = client
        r = app_client.get("/brewfather/batch", headers=headers)
    assert r.status_code == 200
    assert len(r.json()) == 1
    assert client.get.await_count == 1
    assert "status" not in client.get.await_args.kwargs["params"]


def test_list_request_params_limit_and_ordering(app_client):
    """Every request asks for the newest 50 batches, ordered by brew date."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        client = _async_client_mock([_fake_batch()])
        mock_cls.return_value = client
        app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    params = client.get.await_args.kwargs["params"]
    assert params["limit"] == 50
    assert params["order_by"] == "brewDate"
    assert params["order_by_direction"] == "desc"
    assert params["status"] == "Fermenting"


def test_list_missing_api_keys_returns_424(app_client):
    """GET returns 424 when Brewfather keys are not configured."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg:
        mock_cfg.return_value = MagicMock(
            brewfather_user_key=SecretStr(""),
            brewfather_api_key=SecretStr("key"),
        )
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    assert r.status_code == 424


def test_list_connect_error_returns_400(app_client):
    """GET returns 400 when Brewfather is unreachable."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock(None, side_effect=httpx.ConnectError(""))
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    assert r.status_code == 400


def test_list_success_returns_batches(app_client):
    """GET returns parsed batch list on success."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([_fake_batch()])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    assert r.status_code == 200
    data = r.json()
    assert len(data) == 1
    assert data[0]["brewfatherId"] == "abc123"
    assert data[0]["style"] == "Pilsner"


def test_list_multiple_flags_aggregates(app_client):
    """Multiple flags: one request per status, merged, de-duplicated, newest first."""
    old, new, dup, undated = 1600000000000, 1700000000000, 1650000000000, None
    responses = {
        "Fermenting": [_batch_with("a", old), _batch_with("b", new), _batch_with("n", undated)],
        "Completed": [_batch_with("b", new), _batch_with("c", dup)],
    }
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        client = _async_client_mock(None)

        async def _get(**kwargs):
            response = MagicMock()
            response.json.return_value = responses[kwargs["params"]["status"]]
            return response

        client.get = AsyncMock(side_effect=_get)
        mock_cls.return_value = client
        r = app_client.get(
            "/brewfather/batch/?fermenting=true&completed=true", headers=headers
        )
    assert r.status_code == 200
    assert client.get.await_count == 2
    assert [b["brewfatherId"] for b in r.json()] == ["b", "c", "a", "n"]
    assert r.json()[-1]["brewDate"] == ""


# ---------------------------------------------------------------------------
# Dry-hop parsing in GET /brewfather/batch/
# ---------------------------------------------------------------------------

def test_list_dry_hop_days_converted_to_hours(app_client):
    """A dry-hop entry with timeUnit=days is converted to hours (time * 24)."""
    hops = [{"name": "Galaxy", "use": "Dry Hop", "time": 4, "timeUnit": "days", "amount": 60}]
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([_fake_batch_with_hops(hops)])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    assert r.status_code == 200
    dry_hops = r.json()[0]["dryHops"]
    assert len(dry_hops) == 1
    assert dry_hops[0]["name"] == "Galaxy"
    assert dry_hops[0]["amount"] == 60
    assert dry_hops[0]["trigger_hours_before"] == 96


def test_list_dry_hop_hours_passthrough(app_client):
    """A dry-hop entry with timeUnit=hours is passed through unchanged."""
    hops = [{"name": "Citra", "use": "Dry Hop", "time": 48, "timeUnit": "hours", "amount": 30}]
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([_fake_batch_with_hops(hops)])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    dry_hops = r.json()[0]["dryHops"]
    assert dry_hops[0]["trigger_hours_before"] == 48


def test_list_dry_hop_missing_time_unit_defaults_to_24(app_client):
    """A dry-hop entry with a missing/unrecognized timeUnit defaults to 24 hours."""
    hops = [{"name": "Mosaic", "use": "Dry Hop", "time": 3, "amount": 40}]
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([_fake_batch_with_hops(hops)])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    dry_hops = r.json()[0]["dryHops"]
    assert dry_hops[0]["trigger_hours_before"] == 24


def test_list_non_dry_hop_use_excluded(app_client):
    """Hops with use values other than 'Dry Hop' (Boil, Aroma) are excluded."""
    hops = [
        {"name": "Warrior", "use": "Boil", "time": 60, "timeUnit": "minutes", "amount": 20},
        {"name": "Galaxy", "use": "Aroma", "time": 10, "timeUnit": "minutes", "amount": 25},
        {"name": "Citra", "use": "Dry Hop", "time": 2, "timeUnit": "days", "amount": 50},
    ]
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([_fake_batch_with_hops(hops)])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    dry_hops = r.json()[0]["dryHops"]
    assert len(dry_hops) == 1
    assert dry_hops[0]["name"] == "Citra"


def test_list_no_hops_returns_empty_dry_hops(app_client):
    """A batch with no hops in the recipe returns an empty dryHops list."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([_fake_batch()])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    assert r.json()[0]["dryHops"] == []


def test_list_returns_every_yeast_with_its_source_values(app_client):
    """Each yeast is passed through with laboratory, profile values and amount, first first."""
    batch = _fake_batch()
    batch["recipe"]["yeasts"] = [
        {"name": "Diamond Lager", "laboratory": "Lallemand (LalBrew)", "productId": "",
         "attenuation": 82, "minTemp": 10, "maxTemp": 15, "flocculation": "High",
         "type": "Lager", "amount": 11.5, "unit": "g"},
        {"name": "Brett", "laboratory": "Omega", "attenuation": "n/a"},
        "not an object",
    ]
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([batch])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    body = r.json()[0]
    assert body["yeast_name"] == "Diamond Lager"
    first, second = body["yeasts"]
    assert first["laboratory"] == "Lallemand (LalBrew)"
    assert first["attenuation"] == 82
    assert (first["minTemp"], first["maxTemp"]) == (10, 15)
    assert (first["flocculation"], first["type"]) == ("High", "Lager")
    assert (first["amount"], first["unit"]) == (11.5, "g")
    assert second["name"] == "Brett"
    assert second["attenuation"] is None


def _list_yeast_batches(app_client, recipe_yeasts):
    """List one batch whose recipe carries `yeasts` as Brewfather names the key."""
    batch = _fake_batch()
    batch["recipe"]["yeasts"] = recipe_yeasts
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock([batch])
        r = app_client.get("/brewfather/batch/?fermenting=true", headers=headers)
    return r.json()[0], mock_cls.return_value.get.call_args.kwargs["params"]


def test_list_maps_first_of_two_yeasts_and_passes_both(app_client):
    """A recipe with two yeasts gives the first as the batch yeast and lists both."""
    body, _ = _list_yeast_batches(app_client, [
        {"name": "Safale American", "productId": "US-05", "laboratory": "Fermentis"},
        {"name": "Brett C", "productId": "WLP645", "laboratory": "White Labs"},
    ])
    assert body["yeast_name"] == "Safale American"
    assert body["yeast_product_id"] == "US-05"
    assert [y["name"] for y in body["yeasts"]] == ["Safale American", "Brett C"]
    assert body["yeasts"][1]["productId"] == "WLP645"


def test_list_yeast_with_empty_product_id_keeps_the_name(app_client):
    """An empty productId leaves the product id empty but still carries the name."""
    body, _ = _list_yeast_batches(app_client, [
        {"name": "House Ale", "productId": "", "laboratory": "Own"},
    ])
    assert body["yeast_name"] == "House Ale"
    assert body["yeast_product_id"] == ""
    assert len(body["yeasts"]) == 1


def test_list_requests_the_plural_yeasts_projection(app_client):
    """The field projection names `recipe.yeasts`; the singular key does not exist upstream."""
    _, params = _list_yeast_batches(app_client, [])
    fields = params["include"].split(",")
    assert "recipe.yeasts" in fields
    assert "recipe.yeast" not in fields


# ---------------------------------------------------------------------------
# GET /brewfather/batch/{id}
# ---------------------------------------------------------------------------

def test_get_batch_invalid_id_returns_400(app_client):
    """GET /batch/{id} returns 400 for invalid batch ID characters."""
    r = app_client.get("/brewfather/batch/inv@lid!", headers=headers)
    assert r.status_code == 400


def test_get_batch_missing_keys_returns_424(app_client):
    """GET /batch/{id} returns 424 when keys are not configured."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg:
        mock_cfg.return_value = MagicMock(
            brewfather_user_key=SecretStr(""),
            brewfather_api_key=SecretStr(""),
        )
        r = app_client.get("/brewfather/batch/abc123", headers=headers)
    assert r.status_code == 424


def test_get_batch_connect_error_returns_400(app_client):
    """GET /batch/{id} returns 400 when Brewfather is unreachable."""
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock(None, side_effect=httpx.ConnectError(""))
        r = app_client.get("/brewfather/batch/abc123", headers=headers)
    assert r.status_code == 400


def test_get_batch_success(app_client):
    """GET /batch/{id} returns raw JSON from Brewfather on success."""
    fake = _fake_batch()
    with patch("oss.routers.brewfather.get_settings") as mock_cfg, \
         patch("oss.routers.brewfather.httpx.AsyncClient") as mock_cls:
        mock_cfg.return_value = _mock_settings()
        mock_cls.return_value = _async_client_mock(fake)
        r = app_client.get("/brewfather/batch/abc123", headers=headers)
    assert r.status_code == 200
    assert r.json()["_id"] == "abc123"
