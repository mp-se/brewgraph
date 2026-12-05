# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""Tests for the batch's own yeast profile: create, update, response and validation."""
import pytest

from core.config import get_settings
from tests.conftest import truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}

PROFILE = {
    "yeastAttenuationMin": 78.0,
    "yeastAttenuationMax": 82.0,
    "yeastTempMin": 15.0,
    "yeastTempMax": 22.0,
    "yeastFlocculation": "medium",
    "yeastType": "ale",
}


def _create(app_client, **extra):
    return app_client.post(
        "/batches", json={"name": "Profile", "acceptIngest": True, **extra}, headers=headers
    )


def test_create_returns_the_profile(app_client):
    """Every profile field sent on create comes back on the create, detail and list responses."""
    truncate_database()
    created = _create(app_client, yeast="Kölsch", **PROFILE)
    assert created.status_code == 201
    batch_id = created.json()["id"]
    for key, value in PROFILE.items():
        assert created.json()[key] == value

    detail = app_client.get(f"/batches/{batch_id}", headers=headers).json()
    listed = app_client.get("/batches", headers=headers).json()
    items = listed["items"] if isinstance(listed, dict) else listed
    row = next(item for item in items if item["id"] == batch_id)
    for key, value in PROFILE.items():
        assert detail[key] == value
        assert row[key] == value


def test_profile_defaults_to_null(app_client):
    """A batch created without the profile reports every field as null."""
    truncate_database()
    created = _create(app_client).json()
    for key in PROFILE:
        assert created[key] is None


def test_patch_changes_and_clears_the_profile(app_client):
    """PATCH sets profile fields and an explicit null clears one."""
    truncate_database()
    batch_id = _create(app_client).json()["id"]

    patched = app_client.patch(f"/batches/{batch_id}", json=PROFILE, headers=headers)
    assert patched.status_code == 200
    for key, value in PROFILE.items():
        assert patched.json()[key] == value

    cleared = app_client.patch(
        f"/batches/{batch_id}", json={"yeastFlocculation": None}, headers=headers
    )
    assert cleared.status_code == 200
    assert cleared.json()["yeastFlocculation"] is None
    assert cleared.json()["yeastAttenuationMin"] == 78.0


@pytest.mark.parametrize(
    "payload",
    [
        {"yeastAttenuationMin": -1},
        {"yeastAttenuationMax": 100.5},
        {"yeastAttenuationMin": 85, "yeastAttenuationMax": 80},
        {"yeastTempMin": 25, "yeastTempMax": 20},
        {"yeastFlocculation": "sticky"},
        {"yeastType": "bacteria"},
    ],
)
def test_invalid_profile_is_rejected(app_client, payload):
    """Out-of-range, inverted and out-of-vocabulary values are refused with 422."""
    truncate_database()
    assert _create(app_client, **payload).status_code == 422
    batch_id = _create(app_client).json()["id"]
    assert (
        app_client.patch(f"/batches/{batch_id}", json=payload, headers=headers).status_code == 422
    )


def test_equal_bounds_are_accepted(app_client):
    """A source that gives one value stores it as both minimum and maximum."""
    truncate_database()
    created = _create(app_client, yeastAttenuationMin=75, yeastAttenuationMax=75)
    assert created.status_code == 201
