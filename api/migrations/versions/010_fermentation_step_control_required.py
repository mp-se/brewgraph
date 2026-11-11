# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Give every fermentation step a control: the chamber air or the beer probe.

Steps without a control become `fridge`, and the column becomes required with
`fridge` as its default.

Revision ID: 010
Revises: 009
"""
from alembic import op
import sqlalchemy as sa

revision = "010"
down_revision = "009"
branch_labels = None
depends_on = None

_TABLE = "fermentation_step"
_COLUMN = "control"


def _is_nullable() -> bool:
    inspector = sa.inspect(op.get_bind())
    return next(c["nullable"] for c in inspector.get_columns(_TABLE) if c["name"] == _COLUMN)


def upgrade() -> None:
    """Backfill missing controls and require the column; a column already required is kept."""
    steps = sa.table(_TABLE, sa.column(_COLUMN, sa.String(10)))
    op.execute(
        sa.update(steps)
        .where(sa.or_(steps.c.control.is_(None), steps.c.control.not_in(["fridge", "beer"])))
        .values(control="fridge")
    )
    if _is_nullable():
        with op.batch_alter_table(_TABLE) as batch:
            batch.alter_column(
                _COLUMN,
                existing_type=sa.String(10),
                nullable=False,
                server_default="fridge",
            )


def downgrade() -> None:
    """Allow a missing control again; the stored values are kept."""
    if not _is_nullable():
        with op.batch_alter_table(_TABLE) as batch:
            batch.alter_column(
                _COLUMN,
                existing_type=sa.String(10),
                nullable=True,
                server_default=None,
            )
