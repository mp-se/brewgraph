# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Data coverage for the revision that frees the devices of already archived batches."""
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, text

API_ROOT = Path(__file__).resolve().parents[1]
TENANT = "c" * 32


def _run(database_url: str, action, revision: str) -> None:
    cfg = Config(str(API_ROOT / "alembic.ini"))
    cfg.set_main_option("script_location", str(API_ROOT / "migrations"))
    cfg.set_main_option("sqlalchemy.url", database_url)
    previous = os.environ.get("DATABASE_URL")
    os.environ["DATABASE_URL"] = database_url
    try:
        action(cfg, revision)
    finally:
        if previous is None:
            os.environ.pop("DATABASE_URL", None)
        else:
            os.environ["DATABASE_URL"] = previous


def _insert_batch(conn, batch_id: str, status: str, device_id: str) -> None:
    conn.execute(
        text(
            "INSERT INTO batch (id, name, status, gravity_device_id, pressure_device_id, "
            "temp_device_id, tenant_id, accept_ingest, chamber_control_active, created_at, updated_at) "
            "VALUES (:id, :id, :status, :dev, :dev, :dev, :tenant, 1, 0, CURRENT_TIMESTAMP, "
            "CURRENT_TIMESTAMP)"
        ),
        {"id": batch_id, "status": status, "dev": device_id, "tenant": TENANT},
    )


def _insert_device(conn, device_id: str, batch_id: str) -> None:
    conn.execute(
        text(
            "INSERT INTO device (id, name, device_type, chip_id, batch_id, batch_role, tenant_id, "
            "config, gravity_calibration_data, collect_logs, device_filtered, created_at, "
            "updated_at) "
            "VALUES (:id, :id, 'gravity', :id, :batch, 'gravity', :tenant, '{}', '[]', 0, 0, "
            "CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"
        ),
        {"id": device_id, "batch": batch_id, "tenant": TENANT},
    )


def test_archived_batches_lose_devices_and_nominations(tmp_path):
    """Only archived batches are touched; the revision can be applied twice."""
    url = f"sqlite:///{tmp_path / 'archived.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "015")
        with engine.begin() as conn:
            _insert_batch(conn, "a" * 32, "archived", "d1")
            _insert_batch(conn, "b" * 32, "fermenting", "d2")
            _insert_device(conn, "d1", "a" * 32)
            _insert_device(conn, "d2", "b" * 32)

        _run(url, command.upgrade, "016")
        _run(url, command.downgrade, "015")
        _run(url, command.upgrade, "016")

        with engine.connect() as conn:
            archived_device = conn.execute(
                text("SELECT batch_id, batch_role FROM device WHERE id = 'd1'")
            ).one()
            active_device = conn.execute(
                text("SELECT batch_id, batch_role FROM device WHERE id = 'd2'")
            ).one()
            archived_batch = conn.execute(
                text(
                    "SELECT gravity_device_id, pressure_device_id, temp_device_id "
                    "FROM batch WHERE status = 'archived'"
                )
            ).one()
            active_batch = conn.execute(
                text("SELECT gravity_device_id FROM batch WHERE status = 'fermenting'")
            ).one()
        assert tuple(archived_device) == (None, None)
        assert tuple(active_device) == ("b" * 32, "gravity")
        assert tuple(archived_batch) == (None, None, None)
        assert tuple(active_batch) == ("d2",)
    finally:
        engine.dispose()
