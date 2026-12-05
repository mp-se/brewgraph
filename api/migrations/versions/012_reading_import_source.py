# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Add the import_source marker to the gravity, pressure and temperature reading tables.

Revision ID: 012
Revises: 011
"""
from alembic import op
import sqlalchemy as sa

revision = "012"
down_revision = "011"
branch_labels = None
depends_on = None

_TABLES = ("gravity_reading", "pressure_reading", "temp_reading")
_COLUMN = "import_source"


def _has_column(table: str) -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(table)
    return any(column["name"] == _COLUMN for column in columns)


def upgrade() -> None:
    """Add the marker to each reading table that lacks it."""
    for table in _TABLES:
        if not _has_column(table):
            with op.batch_alter_table(table) as batch:
                batch.add_column(sa.Column(_COLUMN, sa.String(20), nullable=True))


def downgrade() -> None:
    """Drop the marker from each reading table that has it."""
    for table in _TABLES:
        if _has_column(table):
            with op.batch_alter_table(table) as batch:
                batch.drop_column(_COLUMN)
