# Copyright (c) 2024-2026 Magnus Persson
# SPDX-License-Identifier: GPL-3.0-only

"""Add the batch's own yeast profile: attenuation and temperature range, flocculation and type.

Revision ID: 011
Revises: 010
"""
from alembic import op
import sqlalchemy as sa

revision = "011"
down_revision = "010"
branch_labels = None
depends_on = None

_COLUMNS = (
    ("yeast_attenuation_min", sa.Float()),
    ("yeast_attenuation_max", sa.Float()),
    ("yeast_temp_min", sa.Float()),
    ("yeast_temp_max", sa.Float()),
    ("yeast_flocculation", sa.String(10)),
    ("yeast_type", sa.String(10)),
)


def _existing() -> set[str]:
    return {column["name"] for column in sa.inspect(op.get_bind()).get_columns("batch")}


def upgrade() -> None:
    """Add each profile column that is not present."""
    existing = _existing()
    with op.batch_alter_table("batch") as batch:
        for name, type_ in _COLUMNS:
            if name not in existing:
                batch.add_column(sa.Column(name, type_, nullable=True))


def downgrade() -> None:
    """Drop each profile column that is present."""
    existing = _existing()
    with op.batch_alter_table("batch") as batch:
        for name, _ in _COLUMNS:
            if name in existing:
                batch.drop_column(name)
