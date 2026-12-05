# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Add tenant_settings.tap_line_cleaning_interval_days (days between tap-line cleanings).

Revision ID: 013
Revises: 012
"""
from alembic import op
import sqlalchemy as sa

revision = "013"
down_revision = "012"
branch_labels = None
depends_on = None

_TABLE = "tenant_settings"
_COLUMN = "tap_line_cleaning_interval_days"


def _has_column() -> bool:
    columns = sa.inspect(op.get_bind()).get_columns(_TABLE)
    return any(column["name"] == _COLUMN for column in columns)


def upgrade() -> None:
    """Add the column with a default of 45 days, unless it already exists."""
    if not _has_column():
        with op.batch_alter_table(_TABLE) as batch:
            batch.add_column(
                sa.Column(_COLUMN, sa.Integer(), nullable=False, server_default="45")
            )


def downgrade() -> None:
    """Drop the column if it exists."""
    if _has_column():
        with op.batch_alter_table(_TABLE) as batch:
            batch.drop_column(_COLUMN)
