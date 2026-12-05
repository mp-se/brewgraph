# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
#
# This file is part of BrewGraph. For open source use it is licensed under
# the GNU General Public License v3.0. For commercial use without source
# disclosure, a separate Commercial License is required.
# See LICENSE for details.

"""A JSON integer too large for a float never makes an ingest request a server error.

Between Python's integer-parse limit (about 4300 digits) and the float range sits a band of
integers that parse but cannot be converted to a float. A required field carrying one is a 422;
an optional field carrying one is dropped and the rest of the reading is stored.
"""
import pytest

from core.db import create_session
from core.models.registry import resolve_model
from oss.numbers import finite_float
from tests.conftest import truncate_database
from tests.test_ingest_chamber import _create_device

GravityReading = resolve_model("GravityReading")
PressureReading = resolve_model("PressureReading")

DIGITS = [400, 5000]
SIGNS = ["", "-"]


def _huge(digits, sign):
    """A JSON integer literal of ``digits`` nines."""
    return f"{sign}{'9' * digits}"


def _raw(token, **fields):
    """A JSON body whose values are written verbatim, so a huge integer stays an integer."""
    members = [f'"token": "{token}"', *(f'"{key}": {value}' for key, value in fields.items())]
    return "{" + ", ".join(members) + "}"


def _post(app_client, path, raw):
    """POST a verbatim JSON body."""
    return app_client.post(path, content=raw, headers={"Content-Type": "application/json"})


def _rows(model):
    """Every stored row of ``model``."""
    session = create_session()
    try:
        return session.query(model).all()
    finally:
        session.close()


@pytest.mark.parametrize("value, expected", [
    (1.05, 1.05), (18, 18.0), (0, 0.0), (-3.9, -3.9),
    (True, None), (False, None), (None, None), ("18.5", None), ([1], None),
    (float("nan"), None), (float("inf"), None), (float("-inf"), None),
    (10 ** 400, None), (-(10 ** 400), None), (10 ** 4000, None),
])
def test_finite_float(value, expected):
    """Only a finite int or float is a number; a bool, text and out-of-range ints are not."""
    assert finite_float(value) == expected


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("digits", DIGITS)
@pytest.mark.parametrize("path", [
    "/ingest/gravitymon", "/ingest/ispindel", "/ingest/dispatch",
])
def test_huge_gravity_is_refused_and_stores_nothing(app_client, path, digits, sign):
    """A required gravity that is not a usable number is refused, never a 500."""
    truncate_database()
    token = _create_device(app_client, "HUGE01")["token"]
    raw = _raw(token, gravity=_huge(digits, sign), **{"gravity-unit": '"G"', "name": '"[SG] t"'})
    response = _post(app_client, path, raw)
    assert response.status_code in ((422,) if digits == 400 else (400, 422)), response.text
    assert not _rows(GravityReading)


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("digits", DIGITS)
@pytest.mark.parametrize("field", ["temperature", "battery", "angle", "RSSI"])
def test_huge_optional_value_is_never_a_server_error(app_client, field, digits, sign):
    """A huge optional field loses that field only; the reading is accepted."""
    truncate_database()
    token = _create_device(app_client, "HUGE02")["token"]
    raw = _raw(token, gravity="1.050", **{"gravity-unit": '"G"', field: _huge(digits, sign)})
    response = _post(app_client, "/ingest/gravitymon", raw)
    assert response.status_code == (200 if digits == 400 else 400), response.text
    for row in _rows(GravityReading):
        assert row.gravity == pytest.approx(1.050)
        assert getattr(row, {"RSSI": "rssi"}.get(field, field)) is None


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("path", ["/ingest/gravitymon", "/ingest/dispatch"])
def test_huge_temperature_in_fahrenheit_is_dropped(app_client, path, sign):
    """Unit conversion of a huge integer is dropped like the integer itself."""
    truncate_database()
    token = _create_device(app_client, "HUGE03")["token"]
    raw = _raw(token, gravity="1.050", temperature=_huge(400, sign),
               **{"gravity-unit": '"G"', "temp_units": '"F"'})
    response = _post(app_client, path, raw)
    assert response.status_code == 200, response.text
    for row in _rows(GravityReading):
        assert row.temperature is None


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("digits", DIGITS)
def test_huge_value_without_a_valid_token_is_never_a_server_error(app_client, digits, sign):
    """An unknown token with a huge value answers a client error."""
    truncate_database()
    response = _post(app_client, "/ingest/gravitymon", _raw(
        "no-such-token", gravity=_huge(digits, sign), **{"gravity-unit": '"G"'}))
    assert 400 <= response.status_code < 500, response.text


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("digits", DIGITS)
def test_pressuremon_huge_required_pressure_is_refused(app_client, digits, sign):
    """A huge pressure is not a usable number and nothing is stored."""
    truncate_database()
    token = _create_device(app_client, "HUGE04", "pressuremon")["token"]
    response = _post(app_client, "/ingest/pressuremon", _raw(
        token, pressure=_huge(digits, sign), pressure_units='"psi"'))
    assert response.status_code in ((422,) if digits == 400 else (400, 422)), response.text
    assert not _rows(PressureReading)


@pytest.mark.parametrize("sign", SIGNS)
def test_pressuremon_huge_optional_battery_is_dropped(app_client, sign):
    """The pressure request is accepted and a huge battery is never stored."""
    truncate_database()
    token = _create_device(app_client, "HUGE05", "pressuremon")["token"]
    response = _post(app_client, "/ingest/pressuremon", _raw(
        token, pressure="14.5", battery=_huge(400, sign), pressure_units='"psi"'))
    assert response.status_code == 200, response.text
    for row in _rows(PressureReading):
        assert row.battery is None


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("digits", DIGITS)
def test_chamber_huge_temperature_is_refused(app_client, digits, sign):
    """A huge chamber temperature is a client error, never a 500."""
    truncate_database()
    token = _create_device(app_client, "HUGE06")["token"]
    response = _post(app_client, "/ingest/chamber", _raw(
        token, beer_temperature=_huge(digits, sign)))
    assert response.status_code in ((422,) if digits == 400 else (400, 422)), response.text


@pytest.mark.parametrize("sign", SIGNS)
@pytest.mark.parametrize("digits", DIGITS)
@pytest.mark.parametrize("field", ["volume", "maxVolume", "pour", "temperature", "glassSize"])
def test_kegmon_huge_value_is_never_a_server_error(app_client, field, digits, sign):
    """Kegmon with a huge value in any numeric field answers a client error."""
    truncate_database()
    fields = {"volume": "10", "maxVolume": "20", field: _huge(digits, sign)}
    response = _post(app_client, "/ingest/kegmon", _raw("no-such-token", **fields))
    assert 400 <= response.status_code < 500, response.text
