# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Tests for /api/tenant/settings endpoints."""
from unittest.mock import MagicMock

from pydantic import SecretStr

from core.config import get_settings
from oss.precision import DECIMALS
from tests.conftest import truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}


def test_init():
    """Reset database state before test scenarios."""
    truncate_database()


def test_get_tenant_settings(app_client):
    """GET /tenant returns tenant settings."""
    r = app_client.get("/tenant/settings", headers=headers)
    assert r.status_code == 200
    data = r.json()
    assert "temperatureFormat" in data
    assert "gravityFormat" in data
    assert data["precision"] == DECIMALS


def test_brewers_friend_configured_follows_the_server_key(app_client, monkeypatch):
    """The settings say whether a Brewer's Friend key is configured, never what it is."""
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr(""))
    r = app_client.get("/tenant/settings", headers=headers)
    assert r.json()["brewersFriendConfigured"] is False
    monkeypatch.setattr(get_settings(), "brewers_friend_api_key", SecretStr("a-server-key"))
    r = app_client.get("/tenant/settings", headers=headers)
    assert r.json()["brewersFriendConfigured"] is True
    assert "a-server-key" not in r.text
    r = app_client.patch("/tenant/settings", headers=headers,
                         json={"temperatureFormat": "c", "brewersFriendConfigured": False})
    assert r.json()["brewersFriendConfigured"] is True


def test_update_tenant_settings(app_client):
    """PATCH /tenant updates and returns updated settings."""
    r = app_client.patch(
        "/tenant/settings",
        json={"temperatureFormat": "f", "gravityFormat": "p"},
        headers=headers,
    )
    assert r.status_code == 200
    data = r.json()
    assert data["temperatureFormat"] == "f"
    assert data["gravityFormat"] == "p"


def test_update_tenant_settings_includes_public_display_presentation(app_client):
    """Authenticated settings owns display branding, never an access gate."""
    r = app_client.patch(
        "/tenant/settings",
        json={
            "breweryName": "Sunset Brewing",
            "tapListLogo": "barrel",
            "theme": "minimal",
            "primaryColor": "#f59e0b",
        },
        headers=headers,
    )
    assert r.status_code == 200
    data = r.json()
    assert data["breweryName"] == "Sunset Brewing"
    assert data["tapListLogo"] == "barrel"
    assert data["theme"] == "minimal"
    assert data["primaryColor"] == "#f59e0b"


def test_tap_list_logo_rejects_unknown_key_and_null_clears(app_client):
    """Only the fixed keys are accepted; null removes the logo."""
    bad = app_client.patch("/tenant/settings", json={"tapListLogo": "dragon"}, headers=headers)
    assert bad.status_code == 422
    assert bad.json()["error"] == "validation_error"

    url = app_client.patch(
        "/tenant/settings", json={"tapListLogo": "https://example.com/x.png"}, headers=headers
    )
    assert url.status_code == 422

    ok = app_client.patch("/tenant/settings", json={"tapListLogo": "yeast"}, headers=headers)
    assert ok.json()["tapListLogo"] == "yeast"
    cleared = app_client.patch("/tenant/settings", json={"tapListLogo": None}, headers=headers)
    assert cleared.status_code == 200
    assert cleared.json()["tapListLogo"] is None
    assert app_client.get("/tenant/settings", headers=headers).json()["tapListLogo"] is None


def test_tap_line_cleaning_interval_defaults_to_45_and_is_saved(app_client):
    """The interval reads 45 until set, is stored on PATCH, and survives an unrelated PATCH."""
    initial = app_client.get("/tenant/settings", headers=headers).json()
    assert initial["tapLineCleaningIntervalDays"] == 45
    ok = app_client.patch(
        "/tenant/settings", json={"tapLineCleaningIntervalDays": 30}, headers=headers
    )
    assert ok.status_code == 200
    assert ok.json()["tapLineCleaningIntervalDays"] == 30
    other = app_client.patch("/tenant/settings", json={"theme": "light"}, headers=headers)
    assert other.json()["tapLineCleaningIntervalDays"] == 30


def test_tap_line_cleaning_interval_rejects_out_of_range_and_null(app_client):
    """Only 7..365 is accepted; null is not an off switch."""
    for value in (6, 366, 0, -1, None, "weekly"):
        r = app_client.patch(
            "/tenant/settings", json={"tapLineCleaningIntervalDays": value}, headers=headers
        )
        assert r.status_code == 422, value
        assert r.json()["error"] == "validation_error"
    for value in (7, 365):
        r = app_client.patch(
            "/tenant/settings", json={"tapLineCleaningIntervalDays": value}, headers=headers
        )
        assert r.status_code == 200


def test_update_tenant_settings_ignores_precision(app_client):
    """PATCH /tenant cannot alter precision -- it is not a field on TenantSettingsUpdate."""
    r = app_client.patch(
        "/tenant/settings",
        json={"temperatureFormat": "c", "precision": {"temperature": 99}},
        headers=headers,
    )
    assert r.status_code == 200
    data = r.json()
    assert data["precision"] == DECIMALS


def test_get_tenant_settings_404_when_no_settings(app_client):
    """GET /tenant returns 404 when no settings record exists."""
    from main_oss import app  # pylint: disable=import-outside-toplevel
    from oss.services import get_settings_service  # pylint: disable=import-outside-toplevel

    mock_svc = MagicMock()
    mock_svc.list.return_value = []
    app.dependency_overrides[get_settings_service] = lambda: mock_svc
    try:
        r = app_client.get("/tenant/settings", headers=headers)
    finally:
        app.dependency_overrides.pop(get_settings_service, None)
    assert r.status_code == 404
    assert r.json()["message"] == "settings_not_found"


def test_update_tenant_settings_404_when_no_settings(app_client):
    """PATCH /tenant returns 404 when no settings record exists."""
    from main_oss import app  # pylint: disable=import-outside-toplevel
    from oss.services import get_settings_service  # pylint: disable=import-outside-toplevel

    mock_svc = MagicMock()
    mock_svc.list.return_value = []
    app.dependency_overrides[get_settings_service] = lambda: mock_svc
    try:
        r = app_client.patch("/tenant/settings", json={"temperatureFormat": "c"}, headers=headers)
    finally:
        app.dependency_overrides.pop(get_settings_service, None)
    assert r.status_code == 404


def test_tenant_auth_required(app_client):
    """GET /tenant requires auth."""
    r = app_client.get("/tenant/settings")
    assert r.status_code == 401
