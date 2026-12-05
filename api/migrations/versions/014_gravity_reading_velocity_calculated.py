# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Add the velocity_calculated marker to the gravity reading table.

The marker is true only for a velocity the server calculated; rows that exist before this
revision are left false.

Revision ID: 014
Revises: 013
"""
from alembic import op
import sqlalchemy as sa

revision = "014"
down_revision = "013"
branch_labels = None
depends_on = None

_TABLE = "gravity_reading"
_COLUMN = "velocity_calculated"


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(_TABLE)
    return any(column["name"] == _COLUMN for column in columns)


def upgrade() -> None:
    """Add the marker when the table lacks it."""
    if not _has_column():
        with op.batch_alter_table(_TABLE) as batch:
            batch.add_column(
                sa.Column(_COLUMN, sa.Boolean(), nullable=False, server_default=sa.false())
            )


def downgrade() -> None:
    """Drop the marker when the table has it."""
    if _has_column():
        with op.batch_alter_table(_TABLE) as batch:
            batch.drop_column(_COLUMN)
