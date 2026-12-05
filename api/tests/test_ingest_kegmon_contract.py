# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph

"""KegMon ingest request contract: the OpenAPI key set and the accepted field aliases."""

from main_oss import app
from oss.schemas.ingest import KegmonIngestRequest

WIRE_KEYS = {"token", "pour", "volume", "maxVolume", "eventId", "temperature", "glassSize"}
# The shared ingest base also lists its dropped-fields bookkeeping in the generated schema.
SCHEMA_KEYS = WIRE_KEYS | {"dropped_fields"}
BASE = {"token": "t", "volume": 10.0, "maxVolume": 20.0}


def test_openapi_exposes_the_kegmon_wire_keys():
    """The documented request has exactly the canonical wire keys."""
    schema = app.openapi()["components"]["schemas"]["KegmonIngestRequest"]
    assert set(schema["properties"]) == SCHEMA_KEYS


def test_schema_fields_match_the_wire_keys():
    """Every model field is exposed under its alias, so an added or removed field fails here."""
    aliases = {f.alias or name for name, f in KegmonIngestRequest.model_fields.items()}
    assert aliases == SCHEMA_KEYS


def test_event_id_accepted_under_its_wire_name():
    """The event id is read from its wire name."""
    assert KegmonIngestRequest.model_validate({**BASE, "eventId": "evt-1"}).event_id == "evt-1"


def test_snake_case_event_id_is_ignored():
    """An `event_id` key is an unknown field: ignored, not read and not reported dropped."""
    for bad in ("evt-1", 7, " "):
        request = KegmonIngestRequest.model_validate({**BASE, "event_id": bad})
        assert request.event_id is None
        assert not request.dropped_fields


def test_glass_size_accepted_under_its_wire_name():
    """The glass size is read from its wire name."""
    assert KegmonIngestRequest.model_validate({**BASE, "glassSize": 0.4}).glass_size == 0.4


def test_snake_case_glass_size_is_ignored():
    """A `glass_size` key is an unknown field: ignored, not read and not reported dropped."""
    request = KegmonIngestRequest.model_validate({**BASE, "glass_size": 0.4})
    assert request.glass_size is None
    assert not request.dropped_fields
