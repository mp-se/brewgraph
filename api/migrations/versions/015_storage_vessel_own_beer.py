# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Add storage_vessel beer_name/beer_style/beer_abv/beer_ibu/beer_ebc.

A vessel with no batch carries its own beer information. All five columns are nullable.

Revision ID: 015
Revises: 014
"""
from alembic import op
import sqlalchemy as sa

revision = "015"
down_revision = "014"
branch_labels = None
depends_on = None

_TABLE = "storage_vessel"
_COLUMNS = (
    ("beer_name", lambda: sa.String(60)),
    ("beer_style", lambda: sa.String(60)),
    ("beer_abv", sa.Float),
    ("beer_ibu", sa.Float),
    ("beer_ebc", sa.Float),
)


def _existing() -> set[str]:
    return {column["name"] for column in sa.inspect(op.get_bind()).get_columns(_TABLE)}


def upgrade() -> None:
    """Add each column that is not already there."""
    missing = [(name, kind) for name, kind in _COLUMNS if name not in _existing()]
    if missing:
        with op.batch_alter_table(_TABLE) as batch:
            for name, kind in missing:
                batch.add_column(sa.Column(name, kind(), nullable=True))


def downgrade() -> None:
    """Drop each of the columns that exists."""
    present = [name for name, _ in _COLUMNS if name in _existing()]
    if present:
        with op.batch_alter_table(_TABLE) as batch:
            for name in present:
                batch.drop_column(name)
