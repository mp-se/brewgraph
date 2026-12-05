# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Upgrade, idempotence and downgrade coverage for the batch yeast profile revision."""
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

API_ROOT = Path(__file__).resolve().parents[1]
COLUMNS = (
    "yeast_attenuation_min",
    "yeast_attenuation_max",
    "yeast_temp_min",
    "yeast_temp_max",
    "yeast_flocculation",
    "yeast_type",
)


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


def _batch_columns(engine) -> set[str]:
    return {column["name"] for column in inspect(engine).get_columns("batch")}


def test_upgrade_downgrade_upgrade(tmp_path):
    """The profile columns appear on upgrade, vanish on downgrade and return on upgrade."""
    url = f"sqlite:///{tmp_path / 'profile.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "010")
        assert not set(COLUMNS) & _batch_columns(engine)

        _run(url, command.upgrade, "011")
        assert set(COLUMNS) <= _batch_columns(engine)

        _run(url, command.downgrade, "010")
        assert not set(COLUMNS) & _batch_columns(engine)

        _run(url, command.upgrade, "head")
        assert set(COLUMNS) <= _batch_columns(engine)
    finally:
        engine.dispose()


def test_upgrade_tolerates_columns_already_present(tmp_path):
    """A database that already has some of the columns upgrades and downgrades cleanly."""
    url = f"sqlite:///{tmp_path / 'existing.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "010")
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE batch ADD COLUMN yeast_type VARCHAR(10)"))
            connection.execute(text("ALTER TABLE batch ADD COLUMN yeast_temp_min FLOAT"))

        _run(url, command.upgrade, "011")
        assert set(COLUMNS) <= _batch_columns(engine)

        _run(url, command.downgrade, "010")
        assert not set(COLUMNS) & _batch_columns(engine)
        _run(url, command.downgrade, "010")
    finally:
        engine.dispose()
