# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Upgrade, idempotence and downgrade coverage for the reading import_source revision."""
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

API_ROOT = Path(__file__).resolve().parents[1]
TABLES = ("gravity_reading", "pressure_reading", "temp_reading")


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


def _with_marker(engine) -> set[str]:
    inspector = inspect(engine)
    return {
        table
        for table in TABLES
        if "import_source" in {column["name"] for column in inspector.get_columns(table)}
    }


def test_upgrade_downgrade_upgrade(tmp_path):
    """The marker appears on upgrade, vanishes on downgrade and returns on upgrade."""
    url = f"sqlite:///{tmp_path / 'marker.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "011")
        assert not _with_marker(engine)

        _run(url, command.upgrade, "012")
        assert _with_marker(engine) == set(TABLES)

        _run(url, command.downgrade, "011")
        assert not _with_marker(engine)

        _run(url, command.upgrade, "head")
        assert _with_marker(engine) == set(TABLES)
    finally:
        engine.dispose()


def test_upgrade_tolerates_column_already_present(tmp_path):
    """A database that already has the marker on one table upgrades and downgrades cleanly."""
    url = f"sqlite:///{tmp_path / 'existing.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "011")
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE temp_reading ADD COLUMN import_source VARCHAR(20)"))

        _run(url, command.upgrade, "012")
        assert _with_marker(engine) == set(TABLES)

        _run(url, command.downgrade, "011")
        assert not _with_marker(engine)
        _run(url, command.downgrade, "011")
    finally:
        engine.dispose()
