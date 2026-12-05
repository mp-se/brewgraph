# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""The import_source marker survives a bulk write (restore) and is read back."""
import pytest

from core.config import get_settings
from tests.conftest import truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}

READINGS = {
    "gravity": {"gravity": 1.050, "createdAt": "2024-01-01T12:00:00"},
    "pressure": {"pressure": 1.2, "createdAt": "2024-01-01T12:00:00"},
    "temp": {"temperature": 18.0, "createdAt": "2024-01-01T12:00:00"},
}


def _batch(app_client) -> str:
    response = app_client.post(
        "/batches",
        json={"name": "Marker", "brewDate": "2024-01-01", "status": "fermenting"},
        headers=headers,
    )
    return response.json()["id"]


@pytest.mark.parametrize("kind", list(READINGS))
def test_bulk_write_keeps_the_marker(app_client, kind):
    """A reading written with a marker returns it; one written without returns null."""
    truncate_database()
    batch_id = _batch(app_client)
    payload = [
        {**READINGS[kind], "importSource": "brewfather"},
        {**READINGS[kind], "createdAt": "2024-01-01T13:00:00"},
    ]
    response = app_client.post(f"/batches/{batch_id}/{kind}/bulk", json=payload, headers=headers)
    assert response.status_code == 201

    items = app_client.get(f"/batches/{batch_id}/{kind}", headers=headers).json()["items"]
    assert sorted(item["importSource"] or "" for item in items) == ["", "brewfather"]
