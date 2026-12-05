# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Upgrade, idempotence and downgrade coverage for the velocity_calculated revision."""
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

API_ROOT = Path(__file__).resolve().parents[1]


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


def _has_marker(engine) -> bool:
    columns = inspect(engine).get_columns("gravity_reading")
    return "velocity_calculated" in {column["name"] for column in columns}


def test_upgrade_downgrade_upgrade_leaves_existing_rows_unmarked(tmp_path):
    """Rows stored before the revision read false; the column leaves on downgrade."""
    url = f"sqlite:///{tmp_path / 'marker.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "013")
        assert not _has_marker(engine)
        with engine.begin() as connection:
            connection.execute(text("PRAGMA foreign_keys=OFF"))
            connection.execute(text(
                "INSERT INTO gravity_reading (tenant_id, batch_id, gravity, velocity, excluded,"
                " is_aggregate, created_at) VALUES ('00000000000000000000000000000000',"
                " '00000000000000000000000000000001', 1.04, -3.0, 0, 0, '2026-01-01 00:00:00')"
            ))

        _run(url, command.upgrade, "014")
        assert _has_marker(engine)
        with engine.connect() as connection:
            stored = connection.execute(text("SELECT velocity_calculated FROM gravity_reading"))
            assert [bool(row[0]) for row in stored] == [False]

        _run(url, command.downgrade, "013")
        assert not _has_marker(engine)

        _run(url, command.upgrade, "head")
        assert _has_marker(engine)
    finally:
        engine.dispose()


def test_upgrade_tolerates_column_already_present(tmp_path):
    """A database that already has the column upgrades and downgrades cleanly."""
    url = f"sqlite:///{tmp_path / 'existing.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "013")
        with engine.begin() as connection:
            connection.execute(text(
                "ALTER TABLE gravity_reading ADD COLUMN velocity_calculated BOOLEAN"
                " NOT NULL DEFAULT 0"
            ))

        _run(url, command.upgrade, "014")
        assert _has_marker(engine)

        _run(url, command.downgrade, "013")
        assert not _has_marker(engine)
        _run(url, command.downgrade, "013")
    finally:
        engine.dispose()
