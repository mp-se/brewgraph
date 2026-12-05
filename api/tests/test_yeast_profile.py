# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""The yeast profile resolver, and its use by the fermentation prediction job."""
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest

from core.config import get_settings
from oss.jobs.predictions import task_update_predictions
from oss.services.yeast_profile import find_strain, resolve_yeast_profile
from tests.conftest import truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}


def _batch(**overrides):
    fields = {
        "yeast_attenuation_min": None,
        "yeast_attenuation_max": None,
        "yeast_temp_min": None,
        "yeast_temp_max": None,
        "yeast_flocculation": None,
        "yeast_type": None,
        "yeast_product_id": None,
    }
    return SimpleNamespace(**{**fields, **overrides})


def test_find_strain_matches_product_id_without_case():
    """`yeast_product_id` is compared with the library's `productId` case-insensitively."""
    assert find_strain("safale-us-05").product_id == "SAFALE-US-05"
    assert find_strain("WLP001").name
    assert find_strain(None) is None
    assert find_strain("no-such-strain") is None


def test_find_strain_falls_back_to_the_entry_id():
    """A value stored as the entry's `id` still resolves."""
    strain = find_strain("SAFALE-US-05")
    assert find_strain(strain.id) == strain


def test_own_profile_wins_over_the_linked_strain():
    """Any set field makes the batch profile the answer; the library is not mixed in."""
    profile = resolve_yeast_profile(
        _batch(yeast_product_id="SAFALE-US-05", yeast_temp_min=14.0)
    )
    assert profile.temp_min == 14.0
    assert profile.temp_max is None
    assert profile.attenuation_min is None


def test_empty_profile_reads_the_linked_strain():
    """A linked batch with an empty profile reads the library entry."""
    strain = find_strain("SAFALE-US-05")
    profile = resolve_yeast_profile(_batch(yeast_product_id="safale-us-05"))
    assert profile.attenuation_min == strain.attenuation_min
    assert profile.temp_max == strain.temp_max_c
    assert profile.type == strain.type


def test_unlinked_batch_without_profile_has_none():
    """Nothing known: the resolver returns None."""
    assert resolve_yeast_profile(_batch(yeast="Mystery")) is None


def _fermenting_batch_with_readings(app_client, chip_id, **batch_fields):
    batch = app_client.post("/batches", json={
        "name": "Seam", "acceptIngest": True, "og": 1.055, "fg": 1.010, **batch_fields,
    }, headers=headers).json()
    dev = app_client.post("/devices", json={
        "name": "Dev", "deviceType": "gravitymon", "chipId": chip_id,
        "mdns": "", "description": "", "chipFamily": "ESP32", "url": "", "config": "",
        "collectLogs": False,
    }, headers=headers).json()
    for i, gravity in enumerate([1.055, 1.040, 1.025]):
        app_client.post(f"/batches/{batch['id']}/gravity/bulk", json=[{
            "batchId": batch["id"], "deviceId": dev["id"], "gravity": gravity,
            "temperature": 20.0, "battery": 3.8, "rssi": -65, "angle": 30.0,
            "excluded": False, "createdAt": f"2024-05-0{i + 1}T12:00:00",
        }], headers=headers)
    return batch


async def _predict_kwargs():
    mock_predictor = MagicMock()
    mock_predictor.predict.return_value = 10.0
    with patch("oss.jobs.predictions._get_predictor", return_value=mock_predictor):
        await task_update_predictions()
    return mock_predictor.predict.call_args.kwargs


@pytest.mark.asyncio
async def test_picker_linked_batch_reaches_the_prediction_features(app_client):
    """A batch linked to a library strain, with no profile of its own, feeds the predictor."""
    truncate_database()
    strain = find_strain("SAFALE-US-05")
    _fermenting_batch_with_readings(
        app_client, "SEAM1", yeast="Safale", yeastProductId="safale-us-05"
    )

    kwargs = await _predict_kwargs()
    assert kwargs["yeast_attenuation_min"] == strain.attenuation_min
    assert kwargs["yeast_attenuation_max"] == strain.attenuation_max
    assert kwargs["yeast_temp_min"] == strain.temp_min_c
    assert kwargs["yeast_temp_max"] == strain.temp_max_c
    assert kwargs["is_lager"] == 0


@pytest.mark.asyncio
async def test_imported_unlinked_batch_reaches_the_prediction_features(app_client):
    """A batch with a profile of its own and no library link feeds the predictor."""
    truncate_database()
    _fermenting_batch_with_readings(
        app_client, "SEAM2", yeast="Some Lager", yeastAttenuationMin=76, yeastAttenuationMax=80,
        yeastTempMin=9, yeastTempMax=13, yeastType="lager",
    )

    kwargs = await _predict_kwargs()
    assert kwargs["yeast_attenuation_min"] == 76
    assert kwargs["yeast_attenuation_max"] == 80
    assert kwargs["yeast_temp_min"] == 9
    assert kwargs["yeast_temp_max"] == 13
    assert kwargs["is_lager"] == 1


@pytest.mark.asyncio
async def test_batch_without_any_yeast_data_passes_none(app_client):
    """No profile and no link: the predictor receives no yeast values and abstains."""
    truncate_database()
    _fermenting_batch_with_readings(app_client, "SEAM3", yeast="Unknown")

    kwargs = await _predict_kwargs()
    assert kwargs["yeast_temp_min"] is None
    assert kwargs["yeast_attenuation_max"] is None
