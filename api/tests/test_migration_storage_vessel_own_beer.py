# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Upgrade, idempotence and downgrade coverage for the vessel own-beer revision."""
import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

API_ROOT = Path(__file__).resolve().parents[1]
COLUMNS = {"beer_name", "beer_style", "beer_abv", "beer_ibu", "beer_ebc"}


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


def _own_beer_columns(engine) -> set[str]:
    return {c["name"] for c in inspect(engine).get_columns("storage_vessel")} & COLUMNS


def test_upgrade_downgrade_upgrade(tmp_path):
    """The columns appear on upgrade, vanish on downgrade and return on upgrade."""
    url = f"sqlite:///{tmp_path / 'own_beer.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "014")
        assert not _own_beer_columns(engine)

        _run(url, command.upgrade, "015")
        assert _own_beer_columns(engine) == COLUMNS

        _run(url, command.downgrade, "014")
        assert not _own_beer_columns(engine)

        _run(url, command.upgrade, "head")
        assert _own_beer_columns(engine) == COLUMNS
    finally:
        engine.dispose()


def test_upgrade_tolerates_columns_already_present(tmp_path):
    """A database that already has some of the columns upgrades and downgrades cleanly."""
    url = f"sqlite:///{tmp_path / 'existing.sqlite'}"
    engine = create_engine(url)
    try:
        _run(url, command.upgrade, "014")
        with engine.begin() as connection:
            connection.execute(text("ALTER TABLE storage_vessel ADD COLUMN beer_name VARCHAR(60)"))
            connection.execute(text("ALTER TABLE storage_vessel ADD COLUMN beer_ebc FLOAT"))

        _run(url, command.upgrade, "015")
        assert _own_beer_columns(engine) == COLUMNS

        _run(url, command.downgrade, "014")
        assert not _own_beer_columns(engine)
        _run(url, command.downgrade, "014")
    finally:
        engine.dispose()
