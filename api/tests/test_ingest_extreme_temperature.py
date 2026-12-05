# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""A finite value whose unit conversion overflows is dropped, never stored as infinity.

An optional field that is not a usable number is stored as null, the ingestion log names the
dropped field and never its value, and the other fields of the request are stored.
"""
import math

import pytest

from core.db import create_session
from core.models.platform import IngestionLog
from core.models.registry import resolve_model
from oss.numbers import celsius_from_fahrenheit
from tests.conftest import truncate_database
from tests.test_ingest_chamber import _create_device

GravityReading = resolve_model("GravityReading")
PressureReading = resolve_model("PressureReading")

FLOAT_COLUMNS = ("temperature", "gravity", "pressure", "pressure2", "battery", "rssi")


def _rows(model):
    """Every stored row of ``model``."""
    session = create_session()
    try:
        return session.query(model).all()
    finally:
        session.close()


def _assert_all_finite(rows):
    """No stored measurement is NaN or infinity."""
    for row in rows:
        for column in FLOAT_COLUMNS:
            value = getattr(row, column, None)
            assert value is None or math.isfinite(value), column


def _dropped_log_details():
    """The error detail of every ingestion log row."""
    return [row.error_detail or "" for row in _rows(IngestionLog)]


def _gravitymon(app_client, token, **fields):
    """POST a gravitymon reading with a valid gravity."""
    body = {"token": token, "gravity": 1.05, "gravity-unit": "G", **fields}
    return app_client.post("/ingest/gravitymon", json=body)


def test_celsius_from_fahrenheit():
    """A normal value converts exactly; an overflow gives None."""
    assert celsius_from_fahrenheit(68.0) == 20.0
    assert celsius_from_fahrenheit(1e308) is None
    assert celsius_from_fahrenheit(-1e308) is None


@pytest.mark.parametrize("sign", [1, -1])
def test_overflowing_fahrenheit_temperature_is_dropped_and_logged(app_client, sign):
    """The reading is stored with a null temperature and the log names the field only."""
    truncate_database()
    token = _create_device(app_client, "EXT01")["token"]
    response = _gravitymon(app_client, token, temperature=sign * 1e308, temp_units="F",
                           battery=3.9)
    assert response.status_code == 200, response.text
    rows = _rows(GravityReading)
    assert len(rows) == 1
    assert rows[0].temperature is None
    assert rows[0].gravity == pytest.approx(1.05)
    assert rows[0].battery == pytest.approx(3.9)
    details = _dropped_log_details()
    assert any("temperature" in detail for detail in details)
    assert not any("e+308" in detail or "e308" in detail for detail in details)


def test_finite_celsius_temperature_is_stored_as_sent(app_client):
    """No range: a huge finite Celsius value is stored unchanged."""
    truncate_database()
    token = _create_device(app_client, "EXT02")["token"]
    response = _gravitymon(app_client, token, temperature=1e308, temp_units="C")
    assert response.status_code == 200, response.text
    assert [row.temperature for row in _rows(GravityReading)] == [1e308]
    assert not _dropped_log_details()


def test_normal_fahrenheit_temperature_converts_as_before(app_client):
    """68 F is 20 C and nothing is logged."""
    truncate_database()
    token = _create_device(app_client, "EXT03")["token"]
    response = _gravitymon(app_client, token, temperature=68.0, temp_units="F")
    assert response.status_code == 200, response.text
    assert [row.temperature for row in _rows(GravityReading)] == [20.0]
    assert not _dropped_log_details()


def test_overflowing_fahrenheit_only_measurement_is_refused(app_client):
    """A payload whose only measurement is dropped carries nothing storable: a client error."""
    truncate_database()
    token = _create_device(app_client, "EXT04")["token"]
    response = app_client.post("/ingest/gravitymon", json={
        "token": token, "gravity-unit": "G", "temperature": 1e308, "temp_units": "F"})
    assert 400 <= response.status_code < 500, response.text
    assert not _rows(GravityReading)


@pytest.mark.parametrize("unit_key", ["temp_units", "temperature-unit", "temp_unit"])
def test_pressuremon_overflowing_fahrenheit_temperature_is_dropped(app_client, unit_key):
    """The pressure and its other fields are stored, whichever spelling names the unit."""
    truncate_database()
    token = _create_device(app_client, "EXT05", "pressuremon")["token"]
    response = app_client.post("/ingest/pressuremon", json={
        "token": token, "pressure": 14.5, "pressure_units": "psi", "temperature": 1e308,
        unit_key: "F"})
    assert response.status_code == 200, response.text
    rows = _rows(PressureReading)
    assert len(rows) == 1
    assert rows[0].temperature is None
    assert rows[0].pressure == pytest.approx(14.5 * 6.89476, rel=1e-3)
    assert any("temperature" in detail for detail in _dropped_log_details())


@pytest.mark.parametrize("unit", ["bar", "psi"])
def test_pressuremon_overflowing_pressure2_is_dropped_and_logged(app_client, unit):
    """A second-sensor pressure that overflows in kPa is null; the first sensor is kept."""
    truncate_database()
    token = _create_device(app_client, "EXT06", "pressuremon")["token"]
    response = app_client.post("/ingest/pressuremon", json={
        "token": token, "pressure": 1.0, "pressure2": 1e308, "pressure_units": unit})
    assert response.status_code == 200, response.text
    rows = _rows(PressureReading)
    assert len(rows) == 1
    assert rows[0].pressure2 is None
    assert rows[0].pressure is not None
    details = _dropped_log_details()
    assert any("pressure2" in detail for detail in details)
    assert not any("e308" in detail or "e+308" in detail for detail in details)


@pytest.mark.parametrize("unit", ["kPa", "bar", "psi"])
@pytest.mark.parametrize("value", [1e308, -1e308, 1e306, 1e300])
def test_pressuremon_extreme_pressure_never_stores_a_non_finite_value(app_client, unit, value):
    """A converted pressure is stored finite or not stored; never a server error."""
    truncate_database()
    token = _create_device(app_client, "EXT07", "pressuremon")["token"]
    response = app_client.post("/ingest/pressuremon", json={
        "token": token, "pressure": value, "pressure_units": unit})
    assert response.status_code < 500, response.text
    _assert_all_finite(_rows(PressureReading))


@pytest.mark.parametrize("value", [1e308, -1e308, 294.0, 258.6, 1e-300])
@pytest.mark.parametrize("unit", ["G", "P"])
def test_gravitymon_extreme_gravity_never_stores_a_non_finite_value(app_client, unit, value):
    """A Plato conversion is stored finite or not stored; never a server error."""
    truncate_database()
    token = _create_device(app_client, "EXT08")["token"]
    response = app_client.post("/ingest/gravitymon", json={
        "token": token, "gravity": value, "gravity-unit": unit})
    assert response.status_code < 500, response.text
    _assert_all_finite(_rows(GravityReading))
