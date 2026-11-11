# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""One resolution for the controller poll and the batch response.

Covers step applicability (a step with no device applies to the batch's chamber
controllers), the `chamberStatus` field on the batch, and that reading it never writes.
"""
from datetime import date, timedelta

import pytest

from core.config import get_settings
from core.db import create_session
from core.models.registry import resolve_model
from tests.conftest import DEVICE_DEFAULTS, truncate_database

headers = {
    "Authorization": "Bearer " + get_settings().api_key.get_secret_value(),
    "Content-Type": "application/json",
}


def _batch(app_client) -> str:
    return app_client.post(
        "/batches", json={"name": "Status Batch", "status": "fermenting"}, headers=headers
    ).json()["id"]


def _device(app_client, chip_id: str, batch_id=None, role="chamber") -> dict:
    created = app_client.post(
        "/devices",
        json={"name": f"Chamber {chip_id}", "deviceType": "chamber", "chipId": chip_id,
              **DEVICE_DEFAULTS},
        headers=headers,
    ).json()
    if batch_id:
        patch = {"batchId": batch_id, "batchRole": role}
        assert app_client.patch(f"/devices/{created['id']}", json=patch,
                                headers=headers).status_code == 200
    return created


def _steps(app_client, batch_id: str, device_id=None, controls=("fridge", "beer")) -> None:
    body = [
        {"batchId": batch_id, "deviceId": device_id, "order": i + 1, "type": "primary",
         "name": f"Step {i + 1}", "temp": 12.0 + i, "days": 2, "control": control}
        for i, control in enumerate(controls)
    ]
    assert app_client.post(f"/batches/{batch_id}/fermentation-steps", json=body,
                           headers=headers).status_code in (200, 201)


def _activate(app_client, batch_id: str) -> None:
    assert app_client.post(f"/batches/{batch_id}/fermentation-steps/activate",
                           headers=headers).status_code == 200


def _poll(app_client, token: str) -> dict:
    r = app_client.post("/ingest/chamber", json={"token": token, "beer_temperature": 18.5,
                                                 "temp_units": "C"})
    assert r.status_code == 200
    return r.json()


def _status(app_client, batch_id: str):
    return app_client.get(f"/batches/{batch_id}", headers=headers).json()["chamberStatus"]


def _shift_steps(days: int) -> None:
    """Move every step's start by `days` relative to today's activation."""
    step_model = resolve_model("FermentationStep")
    db = create_session()
    try:
        for step in db.query(step_model).all():
            step.date = step.date + timedelta(days=days)
        db.commit()
    finally:
        db.remove()


def _stop_accepting_ingest() -> None:
    batch_model = resolve_model("Batch")
    db = create_session()
    try:
        for batch in db.query(batch_model).all():
            batch.accept_ingest = False
        db.commit()
    finally:
        db.remove()


class TestStepApplicability:
    """Which steps a polling device is given."""

    @pytest.mark.parametrize("control,mode", [("fridge", "F"), ("beer", "B")])
    def test_unassigned_step_is_matched_by_the_batchs_chamber_controller(
        self, app_client, control, mode
    ):
        """A step the web editor saved with no device is followed by the batch's controller."""
        truncate_database()
        batch_id = _batch(app_client)
        device = _device(app_client, "ST01", batch_id)
        _steps(app_client, batch_id, controls=(control,))
        _activate(app_client, batch_id)

        data = _poll(app_client, device["token"])
        assert data["mode"] == mode
        assert data["target_temperature"] == 12.0

    def test_step_for_another_device_does_not_apply(self, app_client):
        """A step naming a different device applies only to that device."""
        truncate_database()
        batch_id = _batch(app_client)
        device = _device(app_client, "ST02", batch_id)
        other = _device(app_client, "ST03", batch_id)
        _steps(app_client, batch_id, device_id=other["id"])
        _activate(app_client, batch_id)

        assert _poll(app_client, device["token"])["mode"] == "R"
        assert _poll(app_client, other["token"])["mode"] == "F"

    def test_controller_not_linked_to_the_batch_gets_r(self, app_client):
        """An unassigned step does not reach a controller linked to no batch."""
        truncate_database()
        batch_id = _batch(app_client)
        device = _device(app_client, "ST04")
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)

        data = _poll(app_client, device["token"])
        assert data["mode"] == "R"
        assert data["target_temperature"] is None

    def test_two_chamber_controllers_both_get_the_unassigned_step(self, app_client):
        """Every chamber controller of the batch follows a step that names none."""
        truncate_database()
        batch_id = _batch(app_client)
        first = _device(app_client, "ST05", batch_id)
        second = _device(app_client, "ST06", batch_id)
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)

        for device in (first, second):
            data = _poll(app_client, device["token"])
            assert (data["mode"], data["target_temperature"]) == ("F", 12.0)

    def test_device_without_the_chamber_role_does_not_get_the_unassigned_step(self, app_client):
        """Linked to the batch as a gravity device, a controller gets no unassigned step."""
        truncate_database()
        batch_id = _batch(app_client)
        device = _device(app_client, "ST07", batch_id, role="gravity")
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)

        assert _poll(app_client, device["token"])["mode"] == "R"


class TestChamberStatusField:
    """`chamberStatus` on the batch response."""

    def test_null_while_control_is_not_active(self, app_client):
        """Without activation there is no status."""
        truncate_database()
        batch_id = _batch(app_client)
        _device(app_client, "SF01", batch_id)
        _steps(app_client, batch_id)
        assert _status(app_client, batch_id) is None

    def test_controlling_carries_the_step_position(self, app_client):
        """The status names the step, its position and the day within it."""
        truncate_database()
        batch_id = _batch(app_client)
        _device(app_client, "SF02", batch_id)
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)
        step_id = app_client.get(f"/batches/{batch_id}/fermentation-steps",
                                 headers=headers).json()[0]["id"]

        assert _status(app_client, batch_id) == {
            "mode": "F", "targetTemperature": 12.0, "tempUnits": "C", "reason": "controlling",
            "stepId": step_id, "stepNumber": 1, "stepCount": 2, "dayOfStep": 1,
        }
        _shift_steps(-1)
        assert _status(app_client, batch_id)["dayOfStep"] == 2

    def test_second_step_is_numbered_two(self, app_client):
        """Once the first step's window has passed the second is current."""
        truncate_database()
        batch_id = _batch(app_client)
        _device(app_client, "SF03", batch_id)
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)
        _shift_steps(-2)

        status = _status(app_client, batch_id)
        assert (status["stepNumber"], status["mode"], status["targetTemperature"]) == (2, "B", 13.0)

    def test_list_items_carry_the_status(self, app_client):
        """The batch list returns the same field."""
        truncate_database()
        batch_id = _batch(app_client)
        _device(app_client, "SF04", batch_id)
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)

        items = app_client.get("/batches", headers=headers).json()["items"]
        assert items[0]["chamberStatus"]["reason"] == "controlling"

    def test_reading_the_batch_never_deactivates(self, app_client):
        """Past the last step the poll deactivates; reading the batch does not."""
        truncate_database()
        batch_id = _batch(app_client)
        _device(app_client, "SF05", batch_id)
        _steps(app_client, batch_id)
        _activate(app_client, batch_id)
        _shift_steps(-30)

        for _ in range(2):
            status = _status(app_client, batch_id)
            assert status["reason"] == "no_step_today"
        batch = app_client.get(f"/batches/{batch_id}", headers=headers).json()
        assert batch["chamberControlActive"] is True


def _no_controller(app_client, batch_id):
    del app_client, batch_id


def _unassigned_non_chamber_device(app_client, batch_id):
    return _device(app_client, "PR02", batch_id, role="gravity")


def _chamber(app_client, batch_id):
    return _device(app_client, "PR03", batch_id)


def _named_non_chamber_device(app_client, batch_id):
    return _device(app_client, "PR05", batch_id, role="gravity")


def _named_unlinked_device(app_client, batch_id):
    del batch_id
    return _device(app_client, "PR06")


def _start_every_step_today() -> None:
    step_model = resolve_model("FermentationStep")
    db = create_session()
    try:
        for step in db.query(step_model).all():
            step.date = date.today()
        db.commit()
    finally:
        db.remove()


def _step_naming_device(app_client, batch_id, device):
    _steps(app_client, batch_id, device_id=device["id"])


def test_step_naming_a_non_chamber_device_controls_the_status(app_client):
    """A linked device a step names is a controller whatever its role."""
    truncate_database()
    batch_id = _batch(app_client)
    device = _named_non_chamber_device(app_client, batch_id)
    _step_naming_device(app_client, batch_id, device)
    _activate(app_client, batch_id)

    status = _status(app_client, batch_id)
    polled = _poll(app_client, device["token"])
    assert (status["reason"], status["mode"]) == ("controlling", "F")
    assert (polled["mode"], polled["target_temperature"]) == ("F", status["targetTemperature"])
    assert status["targetTemperature"] == 12.0


def test_step_naming_an_unlinked_device_leaves_no_controller(app_client):
    """A device linked to no batch is no controller, even when a step names it."""
    truncate_database()
    batch_id = _batch(app_client)
    device = _named_unlinked_device(app_client, batch_id)
    _step_naming_device(app_client, batch_id, device)
    _activate(app_client, batch_id)

    status = _status(app_client, batch_id)
    assert (status["reason"], status["mode"]) == ("no_chamber_controller", "R")
    assert _poll(app_client, device["token"])["mode"] == "R"


def test_status_picks_the_controller_that_has_a_target(app_client):
    """With a role controller and a step-named one, the one given a target represents the batch."""
    truncate_database()
    batch_id = _batch(app_client)
    by_role = _device(app_client, "PR07", batch_id)
    by_step = _device(app_client, "PR08", batch_id, role="gravity")
    # The step names the gravity-role device; the role controller then follows none.
    _step_naming_device(app_client, batch_id, by_step)
    _activate(app_client, batch_id)

    status = _status(app_client, batch_id)
    assert _poll(app_client, by_role["token"])["mode"] == "R"
    polled = _poll(app_client, by_step["token"])
    assert (status["reason"], status["mode"]) == ("controlling", polled["mode"])
    assert status["targetTemperature"] == polled["target_temperature"] == 12.0
    assert _status(app_client, batch_id) == status


def test_status_with_differing_targets_is_deterministic(app_client):
    """Two controllers with targets: the first by id is shown, every time."""
    truncate_database()
    batch_id = _batch(app_client)
    by_role = _device(app_client, "PR09", batch_id)
    by_step = _device(app_client, "PR10", batch_id, role="gravity")
    body = [
        {"batchId": batch_id, "deviceId": device_id, "order": order, "type": "primary",
         "name": f"Step {order}", "temp": temp, "days": 2, "control": "fridge"}
        for order, device_id, temp in ((1, None, 10.0), (2, by_step["id"], 14.0))
    ]
    assert app_client.post(f"/batches/{batch_id}/fermentation-steps", json=body,
                           headers=headers).status_code in (200, 201)
    _activate(app_client, batch_id)
    _start_every_step_today()

    first = min((by_role, by_step), key=lambda d: str(d["id"]))
    status = _status(app_client, batch_id)
    targets = {d["id"]: _poll(app_client, d["token"])["target_temperature"]
               for d in (by_role, by_step)}
    assert sorted(targets.values()) == [10.0, 14.0]
    assert status["targetTemperature"] == targets[first["id"]]
    assert _status(app_client, batch_id) == status


@pytest.mark.parametrize("make_device,mutate,reason,mode", [
    (_chamber, None, "controlling", "F"),
    (_chamber, lambda: _shift_steps(-2), "controlling", "B"),
    (_chamber, lambda: _shift_steps(5), "no_step_today", "R"),
    (_chamber, lambda: _shift_steps(-30), "no_step_today", "R"),
    (_chamber, _stop_accepting_ingest, "not_accepting_ingest", "R"),
    (_unassigned_non_chamber_device, None, "no_chamber_controller", "R"),
    (_no_controller, None, "no_chamber_controller", "R"),
], ids=["step-one", "step-two", "before-first", "past-last", "not-accepting",
        "no-chamber-role", "no-controller"])
def test_status_matches_what_the_poll_returns(app_client, make_device, mutate, reason, mode):
    """The batch response and the poll come from one resolution, for every reason."""
    truncate_database()
    batch_id = _batch(app_client)
    device = make_device(app_client, batch_id)
    _steps(app_client, batch_id)
    _activate(app_client, batch_id)
    if mutate:
        mutate()

    status = _status(app_client, batch_id)
    assert (status["reason"], status["mode"]) == (reason, mode)
    if mode == "R":
        assert status["targetTemperature"] is None
        assert status["stepId"] is None
        assert status["stepNumber"] is None
        assert status["dayOfStep"] is None
    if device is not None:
        polled = _poll(app_client, device["token"])
        assert polled["mode"] == status["mode"]
        assert polled["target_temperature"] == status["targetTemperature"]


def test_status_date_is_the_server_date(app_client):
    """A step starting today is on day one."""
    truncate_database()
    batch_id = _batch(app_client)
    _device(app_client, "PR04", batch_id)
    _steps(app_client, batch_id)
    _activate(app_client, batch_id)
    steps = app_client.get(f"/batches/{batch_id}/fermentation-steps", headers=headers).json()
    assert steps[0]["date"] == date.today().isoformat()
    assert _status(app_client, batch_id)["dayOfStep"] == 1


@pytest.mark.parametrize("shift,local_offset", [(0, 0), (-1, 1), (0, -1), (-1, -1), (0, 1)],
                         ids=["same-day", "device-ahead", "device-behind-before-start",
                              "device-behind-inside", "device-ahead-inside"])
@pytest.mark.parametrize("timezone", [None, "Pacific/Kiritimati", "Pacific/Pago_Pago"])
def test_poll_and_status_resolve_the_same_day_whatever_the_controller_reports(
    app_client, shift, local_offset, timezone
):
    """A controller's own clock, near local midnight, never moves the poll to another step.

    The step boundary is placed between server today and the day the controller claims to
    be on, so any use of the reported date would answer differently from the batch page.
    """
    truncate_database()
    batch_id = _batch(app_client)
    device = _chamber(app_client, batch_id)
    _steps(app_client, batch_id)
    _activate(app_client, batch_id)
    _shift_steps(shift)

    claimed = date.today() + timedelta(days=local_offset)
    body = {"token": device["token"], "beer_temperature": 18.5, "temp_units": "C",
            "local_timestamp": f"{claimed.isoformat()}T23:59:30"}
    if timezone:
        body["timezone"] = timezone
    r = app_client.post("/ingest/chamber", json=body)
    assert r.status_code == 200
    polled = r.json()

    status = _status(app_client, batch_id)
    assert polled["mode"] == status["mode"]
    assert polled["target_temperature"] == status["targetTemperature"]
