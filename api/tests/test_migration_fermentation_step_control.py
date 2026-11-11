# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Upgrade and downgrade coverage for the required fermentation step control revision."""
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


def _control_nullable(engine) -> bool:
    columns = inspect(engine).get_columns("fermentation_step")
    return next(c["nullable"] for c in columns if c["name"] == "control")


def _insert_step(connection, step_id: str, control) -> None:
    connection.execute(text(
        "INSERT INTO batch (id, tenant_id, name, accept_ingest, created_at, updated_at) "
        "SELECT :bid, :tid, 'b', 1, :now, :now "
        "WHERE NOT EXISTS (SELECT 1 FROM batch WHERE id = :bid)"
    ), {"bid": "b" * 32, "tid": "t" * 32, "now": "2026-01-01 00:00:00"})
    connection.execute(text(
        "INSERT INTO fermentation_step (id, tenant_id, batch_id, \"order\", temp, days, "
        "control, trigger_type, created_at, updated_at) "
        "VALUES (:id, :tid, :bid, 0, 20, 1, :control, 'day_offset', :now, :now)"
    ), {"id": step_id, "tid": "t" * 32, "bid": "b" * 32, "control": control,
        "now": "2026-01-01 00:00:00"})


def test_revision_backfills_requires_and_downgrades(tmp_path):
    """Upgrade fills missing controls with fridge; re-upgrading is harmless; downgrade relaxes."""
    database_url = f"sqlite:///{tmp_path / 'step-control.sqlite'}"
    engine = create_engine(database_url)
    try:
        _run(database_url, command.upgrade, "009")
        assert _control_nullable(engine)
        with engine.begin() as connection:
            _insert_step(connection, "1" * 32, None)
            _insert_step(connection, "2" * 32, "")
            _insert_step(connection, "3" * 32, "beer")

        _run(database_url, command.upgrade, "head")
        assert not _control_nullable(engine)
        with engine.connect() as connection:
            rows = dict(connection.execute(text("SELECT id, control FROM fermentation_step")).all())
        assert rows == {"1" * 32: "fridge", "2" * 32: "fridge", "3" * 32: "beer"}

        _run(database_url, command.upgrade, "head")
        assert not _control_nullable(engine)

        _run(database_url, command.downgrade, "009")
        assert _control_nullable(engine)
    finally:
        engine.dispose()
