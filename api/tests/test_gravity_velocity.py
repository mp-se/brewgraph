# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only
# BrewGraph — https://github.com/mp-se/brewgraph
"""The gravity velocity rule: pure function edge cases and the ingest path."""
# pylint: disable=missing-function-docstring
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import UUID

import pytest

from core.config import get_settings
from core.db import create_session
from core.models.registry import resolve_model
from oss.services.gravity_velocity import calculated_velocity, velocity_points_per_day
from tests.conftest import DEVICE_DEFAULTS, truncate_database

NOW = datetime(2026, 1, 10, 12, 0, tzinfo=UTC)
HEADERS = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}


def _h(hours_ago: float) -> datetime:
    return NOW - timedelta(hours=hours_ago)


def test_falling_gravity_is_negative_points_per_day():
    # Oldest bucket mean 1.050 at 16 h ago, newest bucket 1.040 at now: 10 points over 16 h.
    samples = [(_h(16), 1.050), (_h(0), 1.040)]
    assert velocity_points_per_day(samples, NOW) == pytest.approx(-10 / (16 / 24))


def test_rising_gravity_is_positive():
    assert velocity_points_per_day([(_h(8), 1.040), (_h(0), 1.042)], NOW) > 0


def test_null_until_readings_span_five_hours():
    assert velocity_points_per_day([(_h(4.9), 1.050), (_h(0), 1.040)], NOW) is None
    assert velocity_points_per_day([(_h(5), 1.050), (_h(0), 1.040)], NOW) is not None


def test_null_without_readings_or_with_one_reading():
    assert velocity_points_per_day([], NOW) is None
    assert velocity_points_per_day([(_h(0), 1.040)], NOW) is None


def test_readings_without_gravity_are_ignored():
    samples = [(_h(10), None), (_h(0), 1.040)]
    assert velocity_points_per_day(samples, NOW) is None


def test_readings_older_than_sixteen_hours_are_outside_the_window():
    samples = [(_h(20), 1.060), (_h(0), 1.040)]
    assert velocity_points_per_day(samples, NOW) is None


def test_readings_after_the_reading_are_outside_the_window():
    samples = [(_h(10), 1.050), (_h(0), 1.040), (_h(-1), 1.000)]
    assert velocity_points_per_day(samples, NOW) == pytest.approx(-10 / (10 / 24))


def test_each_bucket_uses_the_mean_gravity_and_mean_time():
    samples = [
        (_h(10), 1.050), (_h(8), 1.048),   # oldest bucket: mean 1.049 at 9 h ago
        (_h(5), 1.045),                    # in neither bucket
        (_h(2), 1.040), (_h(0), 1.038),    # newest bucket: mean 1.039 at 1 h ago
    ]
    assert velocity_points_per_day(samples, NOW) == pytest.approx(-10 / (8 / 24))


def test_rate_uses_real_timestamps_not_sample_counts():
    dense = [(_h(10), 1.050), (_h(9.9), 1.050), (_h(9.8), 1.050), (_h(0), 1.040)]
    sparse = [(_h(10), 1.050), (_h(0), 1.040)]
    assert velocity_points_per_day(dense, NOW) != velocity_points_per_day(sparse, NOW)
    assert velocity_points_per_day(sparse, NOW) == pytest.approx(-10 / (10 / 24))


def _seed(device_id, batch_id, rows):
    model = resolve_model("GravityReading")
    session = create_session()
    for created_at, gravity, kwargs in rows:
        session.add(model(
            device_id=UUID(device_id), batch_id=UUID(batch_id), gravity=gravity,
            created_at=created_at, **kwargs,
        ))
    session.commit()
    session.remove()


def _device_and_batch(client, chip_id):
    device = client.post("/devices", json={
        "name": f"Velocity {chip_id}", "chipId": chip_id, **DEVICE_DEFAULTS,
    }, headers=HEADERS).json()
    first = client.post("/ingest/gravitymon", json={
        "id": chip_id, "token": device["token"], "gravity": 1.050, "gravity-unit": "G",
    })
    assert first.status_code == 200
    batch = client.get(f"/batches/?deviceId={device['id']}", headers=HEADERS).json()["items"][0]
    # The opening reading is soft-deleted so it stays out of every window under test.
    session = create_session()
    session.query(resolve_model("GravityReading")).update({"deleted_at": datetime.now(UTC)})
    session.commit()
    session.remove()
    return device, batch["id"]


def _latest(client, batch_id):
    return client.get(f"/batches/{batch_id}/gravity", headers=HEADERS).json()["items"][-1]


def _post(client, device, **extra):
    response = client.post("/ingest/gravitymon", json={
        "id": device["chipId"], "token": device["token"], "gravity": 1.040,
        "gravity-unit": "G", **extra,
    })
    assert response.status_code == 200


def test_ingest_calculates_velocity_when_the_payload_has_none(app_client):
    truncate_database()
    device, batch_id = _device_and_batch(app_client, "VEL001")
    assert _latest(app_client, batch_id)["velocity"] is None
    now = datetime.now(UTC)
    _seed(device["id"], batch_id, [(now - timedelta(hours=10), 1.050, {})])
    _post(app_client, device)
    # Oldest bucket: the seeded 1.050 ten hours ago; newest: this 1.040 now.
    assert _latest(app_client, batch_id)["velocity"] == pytest.approx(-24.0, rel=0.02)


def test_ingest_keeps_a_reported_velocity(app_client):
    truncate_database()
    device, batch_id = _device_and_batch(app_client, "VEL002")
    _seed(device["id"], batch_id, [(datetime.now(UTC) - timedelta(hours=10), 1.050, {})])
    _post(app_client, device, velocity=0.25)
    assert _latest(app_client, batch_id)["velocity"] == 0.25


def test_ingest_window_spans_batches_and_skips_excluded_readings(app_client):
    truncate_database()
    device, batch_id = _device_and_batch(app_client, "VEL003")
    other = app_client.post("/batches/", json={"name": "Other"}, headers=HEADERS).json()["id"]
    now = datetime.now(UTC)
    _seed(device["id"], other, [
        (now - timedelta(hours=10), 1.050, {}),
        (now - timedelta(hours=9), 1.000, {"excluded": True}),
    ])
    _post(app_client, device)
    assert _latest(app_client, batch_id)["velocity"] == pytest.approx(-24.0, rel=0.02)


def test_calculated_velocity_matches_the_pure_rule(app_client):
    truncate_database()
    device, batch_id = _device_and_batch(app_client, "VEL004")
    now = datetime.now(UTC)
    _seed(device["id"], batch_id, [(now - timedelta(hours=8), 1.048, {})])
    session = create_session()
    try:
        stored = calculated_velocity(session, UUID(device["id"]), now, [(now, 1.040)])
    finally:
        session.remove()
    assert stored == pytest.approx(-8 / (8 / 24), rel=0.01)


def _markers(batch_id):
    model = resolve_model("GravityReading")
    session = create_session()
    try:
        rows = session.query(model).filter_by(
            batch_id=UUID(batch_id), deleted_at=None
        ).order_by(model.created_at).all()
        return [(row.velocity is None, row.velocity_calculated) for row in rows]
    finally:
        session.remove()


def test_calculated_velocity_is_marked_and_a_reported_one_is_not(app_client):
    truncate_database()
    device, batch_id = _device_and_batch(app_client, "VEL005")
    _seed(device["id"], batch_id, [(datetime.now(UTC) - timedelta(hours=10), 1.050, {})])
    _post(app_client, device)
    _post(app_client, device, velocity=0.25)
    assert _markers(batch_id) == [(True, False), (False, True), (False, False)]


def test_a_null_velocity_is_never_marked(app_client):
    truncate_database()
    device, batch_id = _device_and_batch(app_client, "VEL006")
    _post(app_client, device)
    assert _markers(batch_id) == [(True, False)]


def test_marker_is_internal_and_manual_readings_are_unmarked(app_client):
    truncate_database()
    _, batch_id = _device_and_batch(app_client, "VEL007")
    body = {"gravity": 1.040, "velocity": -3.0, "velocityCalculated": True}
    created = app_client.post(f"/batches/{batch_id}/gravity", json=body, headers=HEADERS)
    assert created.status_code == 201
    assert "velocityCalculated" not in created.json()
    assert "velocity_calculated" not in created.json()
    assert "velocityCalculated" not in _latest(app_client, batch_id)
    assert _markers(batch_id) == [(False, False)]


def test_bulk_write_keeps_the_marker_and_an_absent_key_means_false(app_client):
    truncate_database()
    _, batch_id = _device_and_batch(app_client, "VEL008")
    now = datetime.now(UTC)
    rows = [
        {"gravity": 1.040, "velocity": -3.0, "velocityCalculated": True,
         "createdAt": (now - timedelta(hours=2)).isoformat()},
        {"gravity": 1.039, "velocity": -2.0, "createdAt": (now - timedelta(hours=1)).isoformat()},
    ]
    response = app_client.post(f"/batches/{batch_id}/gravity/bulk", json=rows, headers=HEADERS)
    assert response.status_code == 201
    assert _markers(batch_id) == [(False, True), (False, False)]


def test_a_reading_with_no_velocity_key_is_stored_unmarked(app_client):
    truncate_database()
    _, batch_id = _device_and_batch(app_client, "VEL009")
    created = app_client.post(f"/batches/{batch_id}/gravity", json={"gravity": 1.040}, headers=HEADERS)
    assert created.status_code == 201
    assert _markers(batch_id) == [(True, False)]


VECTORS = json.loads(
    (Path(__file__).parents[2] / "web/src/core/gravityVelocity/vectors.json").read_text(
        encoding="utf-8"
    )
)["cases"]


def _counts(sample):
    return not sample.get("excluded") and not sample.get("deleted") and sample["gravity"] is not None


@pytest.mark.parametrize("case", VECTORS, ids=[c["name"] for c in VECTORS])
def test_pure_rule_matches_the_shared_vectors(case):
    samples = [(_h(s["hoursAgo"]), s["gravity"]) for s in case["samples"] if _counts(s)]
    result = velocity_points_per_day(samples, NOW)
    if case["expected"] is None:
        assert result is None
    else:
        assert result == pytest.approx(case["expected"], abs=1e-6)


@pytest.mark.parametrize("case", VECTORS, ids=[c["name"] for c in VECTORS])
def test_stored_readings_match_the_shared_vectors(app_client, case):
    truncate_database()
    device, batch_a = _device_and_batch(app_client, "VELVEC")
    batch_b = app_client.post("/batches/", json={"name": "Other"}, headers=HEADERS).json()["id"]
    batches = {"a": batch_a, "b": batch_b}
    for sample in case["samples"]:
        kwargs = {"excluded": bool(sample.get("excluded"))}
        if sample.get("deleted"):
            kwargs["deleted_at"] = NOW
        _seed(device["id"], batches[sample.get("batch", "a")],
              [(_h(sample["hoursAgo"]), sample["gravity"], kwargs)])
    session = create_session()
    try:
        result = calculated_velocity(session, UUID(device["id"]), NOW)
    finally:
        session.remove()
    if case["expected"] is None:
        assert result is None
    else:
        assert result == pytest.approx(case["expected"], abs=1e-6)
